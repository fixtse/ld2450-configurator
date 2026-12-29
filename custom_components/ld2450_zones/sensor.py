"""Where the last person was seen."""

from __future__ import annotations

from homeassistant.components.sensor import SensorEntity
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback

from .entity import Ld2450Entity
from .runtime import Ld2450ConfigEntry, SensorRuntime


async def async_setup_entry(
    hass: HomeAssistant, entry: Ld2450ConfigEntry, async_add_entities: AddConfigEntryEntitiesCallback
) -> None:
    """Add the sensor."""
    async_add_entities([LastSeenSensor(entry.runtime_data)])


class LastSeenSensor(Ld2450Entity, SensorEntity):
    """Area the last person is or was in, or the door they left through."""

    _attr_translation_key = "last_seen"

    def __init__(self, runtime: SensorRuntime) -> None:
        """One per sensor."""
        super().__init__(runtime, f"{runtime.entry.entry_id}_last_seen")

    def _refresh(self) -> bool:
        before = (self._attr_native_value, getattr(self, "_attr_extra_state_attributes", None))
        seen = self.runtime.engine.last_seen
        self._attr_native_value = seen.name
        self._attr_extra_state_attributes = {"present": seen.present, "left_by": seen.left_by}
        return before != (self._attr_native_value, self._attr_extra_state_attributes)
