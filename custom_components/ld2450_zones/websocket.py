"""Commands of the page. Only administrators can open it."""

from __future__ import annotations

from collections.abc import Awaitable, Callable
from dataclasses import asdict
from functools import wraps
from typing import Any

import voluptuous as vol

from homeassistant.components import websocket_api
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers import device_registry as dr, entity_registry as er

from .const import CONF_DEVICE_ID, CONF_USAGE, DOMAIN
from .runtime import SensorRuntime
from .zones import MAX_SLOTS, MAX_TIME, USAGES, InvalidZone

TIME = vol.All(int, vol.Range(min=0, max=MAX_TIME))

type Handler = Callable[[HomeAssistant, SensorRuntime, dict[str, Any]], Awaitable[Any]]


@callback
def async_register_commands(hass: HomeAssistant) -> None:
    """Register the commands."""
    for command in (ws_devices, ws_zones, ws_save, ws_move, ws_delete, ws_radar_zones, ws_settings):
        websocket_api.async_register_command(hass, command)


def _command(name: str, schema: dict[Any, Any]) -> Callable[[Handler], Any]:
    """Make a command that works on one sensor."""

    def decorate(handler: Handler) -> Any:
        @websocket_api.require_admin
        @websocket_api.websocket_command(
            {vol.Required("type"): f"{DOMAIN}/{name}", vol.Required("device_id"): str, **schema}
        )
        @websocket_api.async_response
        @wraps(handler)
        async def run(
            hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]
        ) -> None:
            runtime = next(
                (
                    e.runtime_data
                    for e in hass.config_entries.async_loaded_entries(DOMAIN)
                    if e.data[CONF_DEVICE_ID] == msg["device_id"]
                ),
                None,
            )
            if runtime is None:
                connection.send_error(msg["id"], websocket_api.ERR_NOT_FOUND, "This sensor is not set up")
                return
            try:
                result = await handler(hass, runtime, msg)
            except InvalidZone as err:
                connection.send_error(msg["id"], websocket_api.ERR_INVALID_FORMAT, str(err))
                return
            connection.send_result(msg["id"], result)

        return run

    return decorate


@callback
@websocket_api.require_admin
@websocket_api.websocket_command({vol.Required("type"): f"{DOMAIN}/devices"})
def ws_devices(hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]) -> None:
    """List the sensors that are set up."""
    devices = dr.async_get(hass)
    result = []
    for entry in hass.config_entries.async_loaded_entries(DOMAIN):
        device = devices.async_get(entry.data[CONF_DEVICE_ID])
        name = (device and (device.name_by_user or device.name)) or entry.title
        result.append({"id": entry.data[CONF_DEVICE_ID], "name": name})
    connection.send_result(msg["id"], sorted(result, key=lambda d: d["name"].casefold()))


@_command("zones", {})
async def ws_zones(hass: HomeAssistant, runtime: SensorRuntime, msg: dict[str, Any]) -> dict[str, Any]:
    """Return every slot, used or not, with some free ones after the last."""
    registry = er.async_get(hass)
    count = min(MAX_SLOTS, max(runtime.zones, default=0) + 20)
    clear_at, now = runtime.engine.clear_at, hass.loop.time()
    zones = []
    for slot in range(1, count + 1):
        if not (zone := runtime.zones.get(slot)):
            zones.append({"slot": slot, "name": f"Zone {slot}", "points": [], "type": "zone", "door": None})
            continue
        zones.append(
            {
                **{k: v for k, v in zone.as_dict().items() if k != "uid"},
                "occupied": zone.uid in runtime.engine.occupied,
                # Seconds until it clears if nobody is seen again, None while somebody is visible
                "clears_in": round(max(0, clear_at[zone.uid] - now)) if zone.uid in clear_at else None,
                "occupancy_entity": registry.async_get_entity_id("binary_sensor", DOMAIN, zone.uid),
            }
        )
    radar = runtime.radar_zones()
    return {
        "zones": zones,
        "settings": {"usage": runtime.entry.options.get(CONF_USAGE), **asdict(runtime.engine.timing)},
        "map_entity": registry.async_get_entity_id("binary_sensor", DOMAIN, f"{runtime.entry.entry_id}_any"),
        # Zones in the sensor itself that can be taken over
        "radar_zones": radar
        and {
            "zones": [{"name": z.name, "type": z.type, "points": z.points} for z in radar.zones],
            "limited_by": radar.limited_by,
        },
    }


@_command(
    "save",
    {vol.Required("zone"): dict, vol.Optional("doors", default=list): [dict]},
)
async def ws_save(hass: HomeAssistant, runtime: SensorRuntime, msg: dict[str, Any]) -> None:
    """Save a zone, together with the doors that move along with it."""
    await runtime.async_save_zone(msg["zone"], msg["doors"])


@_command("move", {vol.Required("zones"): [dict]})
async def ws_move(hass: HomeAssistant, runtime: SensorRuntime, msg: dict[str, Any]) -> None:
    """Change the points of several zones."""
    await runtime.async_move_zones(msg["zones"])


@_command("delete", {vol.Required("slots"): [int]})
async def ws_delete(hass: HomeAssistant, runtime: SensorRuntime, msg: dict[str, Any]) -> None:
    """Delete zones."""
    await runtime.async_delete_zones(msg["slots"])


@_command("radar_zones", {vol.Required("take_over"): bool})
async def ws_radar_zones(hass: HomeAssistant, runtime: SensorRuntime, msg: dict[str, Any]) -> None:
    """Take over the zones in the sensor itself, or stop offering it."""
    await runtime.async_finish_radar_zones(msg["take_over"])


@_command(
    "settings",
    {
        vol.Optional("usage"): vol.In(USAGES),
        vol.Optional("off_delay"): TIME,
        vol.Optional("hold"): TIME,
        vol.Optional("hold_without_doors"): TIME,
    },
)
async def ws_settings(hass: HomeAssistant, runtime: SensorRuntime, msg: dict[str, Any]) -> None:
    """Set how the place is used, or change its times."""
    times = {k: msg[k] for k in ("off_delay", "hold", "hold_without_doors") if k in msg}
    await runtime.async_change_settings(msg.get("usage"), times)
