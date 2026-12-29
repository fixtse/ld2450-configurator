"""Occupancy of each area, and of all of them together."""

from __future__ import annotations

from typing import Any

from homeassistant.components.binary_sensor import BinarySensorDeviceClass, BinarySensorEntity
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback

from .const import DOMAIN
from .entity import Ld2450Entity
from .runtime import Ld2450ConfigEntry, SensorRuntime
from .zones import TYPE_AREA, Zone


async def async_setup_entry(
    hass: HomeAssistant, entry: Ld2450ConfigEntry, async_add_entities: AddConfigEntryEntitiesCallback
) -> None:
    """Add a sensor for every area, now and when one is drawn or deleted."""
    runtime = entry.runtime_data
    known: set[str] = set()

    @callback
    def sync() -> None:
        areas = {z.uid: z for z in runtime.zones.values() if z.type == TYPE_AREA}
        if areas.keys() == known:
            return
        registry = er.async_get(hass)
        for uid in known - areas.keys():
            if entity_id := registry.async_get_entity_id("binary_sensor", entry.domain, uid):
                registry.async_remove(entity_id)
        async_add_entities(AreaOccupancy(runtime, zone) for uid, zone in areas.items() if uid not in known)
        known.clear()
        known.update(areas)

    async_add_entities([AnyOccupancy(runtime)])
    sync()
    entry.async_on_unload(runtime.async_listen(sync))


class AreaOccupancy(Ld2450Entity, BinarySensorEntity):
    """Is somebody in this area?"""

    _attr_device_class = BinarySensorDeviceClass.OCCUPANCY

    def __init__(self, runtime: SensorRuntime, zone: Zone) -> None:
        """Follow the zone by its ID: its shape and name can change."""
        self._uid = zone.uid
        self._attr_name = f"{zone.name} occupancy"
        super().__init__(runtime, zone.uid)

    def _refresh(self) -> bool:
        before = (self._attr_is_on, self._attr_name)
        zone = next((z for z in self.runtime.zones.values() if z.uid == self._uid), None)
        if zone and (name := f"{zone.name} occupancy") != self._attr_name:
            self._attr_name = name
            if self.registry_entry:
                er.async_get(self.hass).async_update_entity(self.entity_id, original_name=name)
        self._attr_is_on = self._uid in self.runtime.engine.occupied
        return before != (self._attr_is_on, self._attr_name)


class AnyOccupancy(Ld2450Entity, BinarySensorEntity):
    """Is somebody in any area? Also offers the zones to dashboards."""

    _attr_device_class = BinarySensorDeviceClass.OCCUPANCY
    _attr_translation_key = "any"
    # An automation it triggers can then already read which area it was
    _update_last = True
    _unrecorded_attributes = frozenset({"zones", "targets"})

    def __init__(self, runtime: SensorRuntime) -> None:
        """One per sensor."""
        super().__init__(runtime, f"{runtime.entry.entry_id}_any")

    def _refresh(self) -> bool:
        before = (self._attr_is_on, getattr(self, "_attr_extra_state_attributes", None))
        self._attr_is_on = bool(self.runtime.engine.occupied)
        zones: list[dict[str, Any]] = [
            {
                **{k: v for k, v in z.as_dict().items() if k not in ("uid", "hold")},
                "entity_id": self._entity_id_of(z),
            }
            for _, z in sorted(self.runtime.zones.items())
        ]
        self._attr_extra_state_attributes = {"zones": zones, "targets": self.runtime.target_entities}
        return before != (self._attr_is_on, self._attr_extra_state_attributes)

    def _entity_id_of(self, zone: Zone) -> str | None:
        if zone.type != TYPE_AREA:
            return None
        registry = er.async_get(self.runtime.hass)
        return registry.async_get_entity_id("binary_sensor", DOMAIN, zone.uid)
