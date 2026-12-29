"""LD2450 Zones: draw zones for LD2450 mmWave sensors and get their occupancy."""

from __future__ import annotations

from pathlib import Path

from homeassistant.components import frontend, panel_custom
from homeassistant.components.http import StaticPathConfig
from homeassistant.const import Platform
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import ConfigEntryNotReady
from homeassistant.helpers import config_validation as cv, device_registry as dr
from homeassistant.helpers.typing import ConfigType
from homeassistant.loader import async_get_integration

from .const import CONF_DEVICE_ID, CONF_ZONES, DOMAIN, PANEL_ELEMENT, PANEL_URL
from .runtime import Ld2450ConfigEntry, SensorRuntime, zone_store
from .websocket import async_register_commands
from .zones import TYPE_ENTRY, Zone

CONFIG_SCHEMA = cv.config_entry_only_config_schema(DOMAIN)
PLATFORMS = [Platform.BINARY_SENSOR, Platform.SENSOR]


async def async_setup(hass: HomeAssistant, config: ConfigType) -> bool:
    """Serve the page and its commands."""
    integration = await async_get_integration(hass, DOMAIN)
    # The version in the path makes browsers load the new files after an update
    base = f"/{DOMAIN}_static/{integration.version}"
    hass.data[DOMAIN] = base
    await hass.http.async_register_static_paths(
        [StaticPathConfig(base, str(Path(__file__).parent / "frontend"), cache_headers=False)]
    )
    async_register_commands(hass)
    # The map card, ready to use on every dashboard
    frontend.add_extra_js_url(hass, f"{base}/card.js")
    return True


async def async_setup_entry(hass: HomeAssistant, entry: Ld2450ConfigEntry) -> bool:
    """Set up the zones of one sensor."""
    if dr.async_get(hass).async_get(entry.data[CONF_DEVICE_ID]) is None:
        raise ConfigEntryNotReady(translation_domain=DOMAIN, translation_key="device_missing")

    stored = await zone_store(hass, entry.entry_id).async_load() or {
        "zones": entry.data.get(CONF_ZONES, []),
        "radar_zones_done": CONF_ZONES in entry.data,
    }
    zones = [Zone.from_dict(z) for z in stored["zones"]]
    # Until 2.4 each entry zone had a hold time, and the longest one counted
    holds = [z["hold"] for z in stored["zones"] if z.get("type") == TYPE_ENTRY and "hold" in z]
    if holds and "hold" not in entry.options:
        hass.config_entries.async_update_entry(entry, options={**entry.options, "hold": max(holds)})

    entry.runtime_data = SensorRuntime(
        hass, entry, zones, radar_zones_done=stored.get("radar_zones_done", False)
    )
    entry.runtime_data.async_start()
    await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)
    entry.async_on_unload(entry.add_update_listener(_async_options_updated))

    if PANEL_URL not in hass.data.get(frontend.DATA_PANELS, {}):
        base = hass.data[DOMAIN]
        await panel_custom.async_register_panel(
            hass,
            frontend_url_path=PANEL_URL,
            webcomponent_name=PANEL_ELEMENT,
            sidebar_title="LD2450 Zones",
            sidebar_icon="mdi:radar",
            module_url=f"{base}/panel.js",
            config={"page": f"{base}/index.html"},
            require_admin=True,
        )
    return True


async def _async_options_updated(hass: HomeAssistant, entry: Ld2450ConfigEntry) -> None:
    entry.runtime_data.async_options_updated()


async def async_unload_entry(hass: HomeAssistant, entry: Ld2450ConfigEntry) -> bool:
    """Unload one sensor; the page goes with the last one."""
    if not await hass.config_entries.async_unload_platforms(entry, PLATFORMS):
        return False
    if not [e for e in hass.config_entries.async_loaded_entries(DOMAIN) if e is not entry]:
        frontend.async_remove_panel(hass, PANEL_URL, warn_if_unknown=False)
    return True


async def async_remove_entry(hass: HomeAssistant, entry: Ld2450ConfigEntry) -> None:
    """Delete the zones of a removed sensor."""
    await zone_store(hass, entry.entry_id).async_remove()
