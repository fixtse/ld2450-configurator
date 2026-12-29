"""Shared parts of the entities."""

from __future__ import annotations

from homeassistant.core import callback
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers.entity import Entity

from .runtime import SensorRuntime


class Ld2450Entity(Entity):
    """An entity shown on the sensor's own device."""

    _attr_has_entity_name = True
    _attr_should_poll = False
    _update_last = False

    def __init__(self, runtime: SensorRuntime, unique_id: str) -> None:
        """Attach to the device of the sensor."""
        self.runtime = runtime
        self._attr_unique_id = unique_id
        self.device_entry = dr.async_get(runtime.hass).async_get(runtime.device_id)
        self._refresh()

    async def async_added_to_hass(self) -> None:
        """Follow the calculation."""
        self.async_on_remove(self.runtime.async_listen(self._update, last=self._update_last))
        self._refresh()

    @callback
    def _update(self) -> None:
        # Positions change several times a second; most make no difference here
        if self._refresh():
            self.async_write_ha_state()

    def _refresh(self) -> bool:
        """Take over the current result. Returns whether anything changed."""
        raise NotImplementedError
