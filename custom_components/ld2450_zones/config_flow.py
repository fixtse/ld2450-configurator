"""Pick a sensor and how its place is used; the zones are drawn on the page."""

from __future__ import annotations

from dataclasses import asdict
from typing import Any

import voluptuous as vol

from homeassistant.config_entries import ConfigFlow, ConfigFlowResult, OptionsFlow
from homeassistant.core import callback
from homeassistant.helpers import device_registry as dr, entity_registry as er, selector

from .const import CONF_DEVICE_ID, CONF_USAGE, CONF_ZONES, DOMAIN
from .runtime import (
    Ld2450ConfigEntry,
    async_set_sensor_timeout,
    find_target_entities,
    options_for,
    read_radar_zones,
    timing_of,
)
from .zones import MAX_TIME, USAGES

USAGE_SELECTOR = selector.SelectSelector(
    selector.SelectSelectorConfig(
        options=list(USAGES), translation_key="usage", mode=selector.SelectSelectorMode.LIST
    )
)
TIME_SELECTOR = selector.NumberSelector(
    selector.NumberSelectorConfig(
        min=0, max=MAX_TIME, step=1, unit_of_measurement="s", mode=selector.NumberSelectorMode.BOX
    )
)


class Ld2450ConfigFlow(ConfigFlow, domain=DOMAIN):
    """One entry per sensor."""

    VERSION = 1

    def __init__(self) -> None:
        """Remember the sensor between the steps."""
        self._device_id = ""
        self._name = ""
        self._usage = ""

    async def async_step_user(self, user_input: dict[str, Any] | None = None) -> ConfigFlowResult:
        """Choose among the devices that report LD2450 targets."""
        entities = er.async_get(self.hass)
        configured = {e.data[CONF_DEVICE_ID] for e in self._async_current_entries()}
        devices = dr.async_get(self.hass)
        sensors = {
            device.id: device.name_by_user or device.name or device.id
            for device_id in {e.device_id for e in entities.entities.values() if e.device_id and e.domain == "sensor"}
            if {(1, "x"), (1, "y")} <= find_target_entities(entities, device_id).keys()
            and (device := devices.async_get(device_id))
        }
        available = {i: name for i, name in sensors.items() if i not in configured}
        if user_input is not None and (device_id := user_input[CONF_DEVICE_ID]) in available:
            await self.async_set_unique_id(device_id)
            self._abort_if_unique_id_configured()
            self._device_id, self._name = device_id, available[device_id]
            self._usage = user_input[CONF_USAGE]
            if read_radar_zones(self.hass, device_id):
                return await self.async_step_zones()
            return await self._async_create({})
        if not available:
            return self.async_abort(reason="already_configured" if sensors else "no_sensors")
        options = [
            selector.SelectOptionDict(value=i, label=name)
            for i, name in sorted(available.items(), key=lambda item: item[1].casefold())
        ]
        return self.async_show_form(
            step_id="user",
            data_schema=vol.Schema(
                {
                    vol.Required(CONF_DEVICE_ID, default=options[0]["value"]): selector.SelectSelector(
                        selector.SelectSelectorConfig(options=options)
                    ),
                    # No default: everything else depends on it
                    vol.Required(CONF_USAGE): USAGE_SELECTOR,
                }
            ),
        )

    async def async_step_zones(self, user_input: dict[str, Any] | None = None) -> ConfigFlowResult:
        """Offer to take over the zones that were set in the sensor itself."""
        radar = read_radar_zones(self.hass, self._device_id)
        if user_input is not None:
            data: dict[str, Any] = {}
            if not user_input["take_over"]:
                data[CONF_ZONES] = []
            elif radar:  # otherwise the page offers it once they can be read again
                data[CONF_ZONES] = [z.as_dict() for z in radar.zones]
            return await self._async_create(data)
        return self.async_show_form(
            step_id="zones",
            data_schema=vol.Schema({vol.Required("take_over", default=True): selector.BooleanSelector()}),
            description_placeholders={"zones": ", ".join(z.name for z in radar.zones) if radar else ""},
        )

    async def _async_create(self, data: dict[str, Any]) -> ConfigFlowResult:
        await async_set_sensor_timeout(self.hass, self._device_id, self._usage)
        return self.async_create_entry(
            title=self._name,
            data={CONF_DEVICE_ID: self._device_id, **data},
            options=options_for(self._usage),
        )

    @staticmethod
    @callback
    def async_get_options_flow(config_entry: Ld2450ConfigEntry) -> OptionsFlow:
        """Offer the usage and the times."""
        return Ld2450OptionsFlow()


class Ld2450OptionsFlow(OptionsFlow):
    """Settings of one sensor."""

    def __init__(self) -> None:
        """Remember the usage between the steps."""
        self._usage = ""

    async def async_step_init(self, user_input: dict[str, Any] | None = None) -> ConfigFlowResult:
        """Choose how the place is used."""
        if user_input is not None:
            self._usage = user_input[CONF_USAGE]
            return await self.async_step_times()
        schema = vol.Schema({vol.Required(CONF_USAGE): USAGE_SELECTOR})
        return self.async_show_form(
            step_id="init", data_schema=self.add_suggested_values_to_schema(schema, self.config_entry.options)
        )

    async def async_step_times(self, user_input: dict[str, Any] | None = None) -> ConfigFlowResult:
        """Adjust the times, starting from those of a newly chosen usage."""
        changed = self._usage != self.config_entry.options.get(CONF_USAGE)
        if user_input is not None:
            if changed:
                await async_set_sensor_timeout(self.hass, self.config_entry.data[CONF_DEVICE_ID], self._usage)
            return self.async_create_entry(
                data={CONF_USAGE: self._usage, **{key: int(value) for key, value in user_input.items()}}
            )
        times = asdict(USAGES[self._usage] if changed else timing_of(self.config_entry.options))
        return self.async_show_form(
            step_id="times",
            data_schema=vol.Schema(
                {vol.Required(key, default=value): TIME_SELECTOR for key, value in times.items()}
            ),
        )
