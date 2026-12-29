"""Follows one sensor: its zones, its targets and the resulting occupancy."""

from __future__ import annotations

from collections.abc import Callable, Iterable
from dataclasses import dataclass
from math import isfinite
import re
from typing import Any

from homeassistant.config_entries import ConfigEntry
from homeassistant.const import ATTR_UNIT_OF_MEASUREMENT, STATE_ON, UnitOfLength
from homeassistant.core import CALLBACK_TYPE, Event, HomeAssistant, State, callback
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.event import async_call_later, async_track_state_change_event
from homeassistant.helpers.storage import Store
from homeassistant.util import slugify
from homeassistant.util.unit_conversion import DistanceConverter

from .const import CONF_DEVICE_ID, CONF_OFF_DELAY, DEFAULT_OFF_DELAY, DOMAIN
from .zones import InvalidZone, OccupancyEngine, Point, Zone, check_door, check_points, import_rectangles

STORAGE_VERSION = 1
# X and Y arrive as separate changes; wait for both
SETTLE_TIME = 0.05
TARGET_RE = re.compile(r"(?:^|_)target_([123])_([xy])$")
# The rectangles in the radar itself, and what decides how they are used
RADAR_RE = re.compile(
    r"(?:^|_)(zone_[123]_(?:x1|y1|x2|y2|presence)|zone_type|installation_angle|upside_down_mounting)$"
)

type Ld2450ConfigEntry = ConfigEntry[SensorRuntime]


def zone_store(hass: HomeAssistant, entry_id: str) -> Store[dict[str, Any]]:
    """Return the storage for the zones of one sensor."""
    return Store(hass, STORAGE_VERSION, f"{DOMAIN}.{entry_id}")


def find_target_entities(registry: er.EntityRegistry, device_id: str) -> dict[tuple[int, str], str]:
    """Return {(target number, axis): entity ID} of a device."""
    found: dict[tuple[int, str], str] = {}
    for entity in er.async_entries_for_device(registry, device_id):
        if entity.domain != "sensor" or entity.platform == DOMAIN:
            continue
        # The entity ID can be renamed, the original name cannot
        for text in (slugify(entity.original_name or ""), entity.entity_id.split(".")[1]):
            if match := TARGET_RE.search(text):
                found.setdefault((int(match[1]), match[2]), entity.entity_id)
                break
    return found


def _number(state: State | None) -> float | None:
    if state is None:
        return None
    try:
        value = float(state.state)
    except ValueError:
        return None
    return value if isfinite(value) else None


def _millimetres(state: State | None) -> float | None:
    value = _number(state)
    if state is None or value is None:
        return None
    unit = state.attributes.get(ATTR_UNIT_OF_MEASUREMENT)
    if unit and unit != UnitOfLength.MILLIMETERS and unit in DistanceConverter.VALID_UNITS:
        value = DistanceConverter.convert(value, unit, UnitOfLength.MILLIMETERS)
    return value


def find_radar_entities(registry: er.EntityRegistry, device_id: str) -> dict[str, er.RegistryEntry]:
    """Return the enabled entities of the radar's own zones and of its mounting."""
    found: dict[str, er.RegistryEntry] = {}
    for entity in er.async_entries_for_device(registry, device_id):
        if entity.platform == DOMAIN:
            continue
        for text in (slugify(entity.original_name or ""), entity.entity_id.split(".")[1]):
            if match := RADAR_RE.search(text):
                found.setdefault(match[1], entity)
                break
    return found


@dataclass
class RadarZones:
    """The rectangles set in the radar, as zones of this integration."""

    zones: list[Zone]
    # Select entity that makes the radar report nobody outside its rectangles
    limited_by: str | None


def read_radar_zones(hass: HomeAssistant, device_id: str, used: Iterable[Zone] = ()) -> RadarZones | None:
    """Read the radar's own zones. None if there are none, or they are not known (yet)."""
    entities = find_radar_entities(er.async_get(hass), device_id)

    def state(key: str) -> State | None:
        return hass.states.get(entities[key].entity_id) if key in entities else None

    rectangles = []
    for number in (1, 2, 3):
        x1, y1, x2, y2 = (_millimetres(state(f"zone_{number}_{corner}")) for corner in ("x1", "y1", "x2", "y2"))
        if x1 is None or y1 is None or x2 is None or y2 is None or x1 == x2 or y1 == y2:
            continue
        presence = entities.get(f"zone_{number}_presence")
        # A name given by the user is worth keeping
        name = re.sub(r"\s+(presence|occupancy)$", "", (presence and presence.name) or "", flags=re.I).strip()
        rectangles.append((name or f"Zone {number}", (min(x1, x2), min(y1, y2), max(x1, x2), max(y1, y2))))
    if not rectangles:
        return None

    kind = state("zone_type")
    mirrored = state("upside_down_mounting")
    zones = import_rectangles(
        rectangles,
        exclude=kind is not None and kind.state.casefold() == "filter",
        angle=_number(state("installation_angle")) or 0,
        mirrored=mirrored is not None and mirrored.state == STATE_ON,
        used=list(used),
    )
    limited = kind is not None and kind.state.casefold() == "detection"
    return RadarZones(zones, kind.entity_id if kind and limited else None)


class SensorRuntime:
    """The zones of a sensor and who is in them."""

    def __init__(
        self, hass: HomeAssistant, entry: Ld2450ConfigEntry, zones: list[Zone], *, radar_zones_done: bool
    ) -> None:
        """Prepare; async_start begins following the targets."""
        self.hass = hass
        self.entry = entry
        self.device_id: str = entry.data[CONF_DEVICE_ID]
        self.zones = {z.slot: z for z in zones}
        # Taken over or declined, so not offered again
        self.radar_zones_done = radar_zones_done
        self.engine = OccupancyEngine(zones, entry.options.get(CONF_OFF_DELAY, DEFAULT_OFF_DELAY))
        self._store = zone_store(hass, entry.entry_id)
        self._targets: dict[tuple[int, str], str] = {}
        self._listeners: list[Callable[[], None]] = []
        self._last_listeners: list[Callable[[], None]] = []
        self._unsub_states: CALLBACK_TYPE | None = None
        self._unsub_settle: CALLBACK_TYPE | None = None
        self._unsub_check: CALLBACK_TYPE | None = None

    # ---------- Following the sensor ----------
    @callback
    def async_start(self) -> None:
        """Follow the targets."""
        self._follow_targets()
        self.entry.async_on_unload(
            self.hass.bus.async_listen(er.EVENT_ENTITY_REGISTRY_UPDATED, self._registry_updated)
        )
        self.entry.async_on_unload(self._stop)
        self._evaluate()

    @callback
    def _stop(self) -> None:
        for name in ("_unsub_states", "_unsub_settle", "_unsub_check"):
            if unsub := getattr(self, name):
                unsub()
                setattr(self, name, None)

    @callback
    def _registry_updated(self, event: Event[er.EventEntityRegistryUpdatedData]) -> None:
        if event.data["entity_id"].startswith("binary_sensor."):
            # Perhaps one of the areas, whose entity IDs are offered to dashboards
            self._target_changed()
        elif event.data["entity_id"].startswith("sensor.") and (
            find_target_entities(er.async_get(self.hass), self.device_id) != self._targets
        ):
            self._follow_targets()
            self._evaluate()

    @callback
    def _follow_targets(self) -> None:
        if self._unsub_states:
            self._unsub_states()
            self._unsub_states = None
        self._targets = find_target_entities(er.async_get(self.hass), self.device_id)
        if self._targets:
            self._unsub_states = async_track_state_change_event(
                self.hass, list(self._targets.values()), self._target_changed
            )

    @callback
    def _target_changed(self, _event: Event | None = None) -> None:
        if self._unsub_settle is None:
            self._unsub_settle = async_call_later(self.hass, SETTLE_TIME, self._settled)

    @callback
    def _settled(self, _now: Any) -> None:
        self._unsub_settle = None
        self._evaluate()

    @callback
    def _check(self, _now: Any) -> None:
        self._unsub_check = None
        self._evaluate()

    def _position(self, number: int) -> Point | None:
        x, y = (
            _millimetres(self.hass.states.get(self._targets.get((number, axis), "")))
            for axis in "xy"
        )
        return None if x is None or y is None else (x, y)

    @callback
    def _evaluate(self) -> None:
        now = self.hass.loop.time()
        self.engine.update([self._position(n) for n in (1, 2, 3)], now)
        if self._unsub_check:
            self._unsub_check()
            self._unsub_check = None
        if self.engine.next_check is not None:
            # A little later, so the moment has certainly passed by then
            self._unsub_check = async_call_later(
                self.hass, max(0, self.engine.next_check - now) + 0.01, self._check
            )
        for listener in [*self._listeners, *self._last_listeners]:
            listener()

    @callback
    def async_listen(self, listener: Callable[[], None], *, last: bool = False) -> CALLBACK_TYPE:
        """Call the listener after every calculation and change of zones, or after all the others."""
        listeners = self._last_listeners if last else self._listeners
        listeners.append(listener)
        return lambda: listeners.remove(listener)

    # ---------- Changing zones ----------
    async def async_save_zone(self, data: dict[str, Any], doors: Iterable[dict[str, Any]] = ()) -> Zone:
        """Create or replace a zone, moving the doors on its walls along with it."""
        zones = dict(self.zones)
        zone = Zone.from_dict({**data, "uid": None})
        if previous := zones.get(zone.slot):
            zone.uid = previous.uid
        zones[zone.slot] = zone
        self._move(zones, doors)
        await self._async_apply(zones)
        return zone

    async def async_move_zones(self, moves: Iterable[dict[str, Any]]) -> None:
        """Change the points of several zones; nothing changes if one is invalid."""
        zones = dict(self.zones)
        self._move(zones, moves)
        await self._async_apply(zones)

    @staticmethod
    def _move(zones: dict[int, Zone], moves: Iterable[dict[str, Any]]) -> None:
        for move in moves:
            if not (zone := zones.get(move.get("slot"))):
                raise InvalidZone(f"Zone {move.get('slot')} does not exist")
            door = zone.door
            if move.get("door") and zone.type == "entry":
                door = check_door(move["door"], zone.slot)
            zones[zone.slot] = Zone(
                zone.slot, zone.name, check_points(move.get("points")), zone.type, zone.hold, door, zone.uid
            )

    async def async_delete_zones(self, slots: Iterable[int]) -> None:
        """Delete zones."""
        gone = set(slots)
        await self._async_apply({slot: z for slot, z in self.zones.items() if slot not in gone})

    def radar_zones(self) -> RadarZones | None:
        """Return the radar's own zones while they can still be taken over."""
        if self.radar_zones_done:
            return None
        return read_radar_zones(self.hass, self.device_id, self.zones.values())

    async def async_finish_radar_zones(self, take_over: bool) -> None:
        """Add the radar's own zones to these, or leave them; either way for good."""
        radar = self.radar_zones() if take_over else None
        if take_over and radar is None:
            raise InvalidZone("The zones of the sensor cannot be read now. Try again when it is online.")
        self.radar_zones_done = True
        await self._async_apply({**self.zones, **{z.slot: z for z in (radar.zones if radar else ())}})

    @property
    def target_entities(self) -> list[list[str]]:
        """Entity IDs of X and Y of each target."""
        return [
            [self._targets[number, "x"], self._targets[number, "y"]]
            for number in (1, 2, 3)
            if (number, "x") in self._targets and (number, "y") in self._targets
        ]

    async def _async_apply(self, zones: dict[int, Zone]) -> None:
        self.zones = zones
        self.engine.set_zones(list(zones.values()))
        self._evaluate()
        await self.async_store()

    async def async_store(self) -> None:
        """Write the zones to disk."""
        await self._store.async_save(
            {"zones": [z.as_dict() for z in self.zones.values()], "radar_zones_done": self.radar_zones_done}
        )
