# LD2450 Zones

A Home Assistant integration for LD2450 mmWave sensors running ESPHome (fixtse Ultimate Sensor, mmWave Sensor, and others with Target 1–3 X/Y entities). Draw areas, doors and exclusion zones on a live map of the radar, and get an occupancy sensor for each area. There is nothing else to run, and no templates or helpers to make.

## Install

[![Open in the Marketplace](https://my.home-assistant.io/badges/hacs_repository.svg)](https://my.home-assistant.io/redirect/hacs_repository/?owner=fixtse&repository=ld2450-configurator&category=integration)

1. Click the button above, or add `https://github.com/fixtse/ld2450-configurator` to the Home Assistant **Marketplace** (formerly HACS) as a custom repository of type *Integration*, and install **LD2450 Zones**. Without the Marketplace, copy `custom_components/ld2450_zones` into the `custom_components` folder of your configuration.
2. Restart Home Assistant.
3. Go to **Settings → Devices & services → Add integration → LD2450 Zones** and choose your sensor. Repeat this for each sensor.
4. Open **LD2450 Zones** in the sidebar and draw your zones. Only administrators see this page.

Needs Home Assistant 2026.12 or newer.

## Entities

They are added to the sensor's own device:

| Entity | |
|---|---|
| `<area> occupancy` | One per area: somebody is inside. |
| `Any zone occupancy` | Somebody is in any of the areas. Its attributes have what the map card needs: the shapes of all zones (`zones`) and the target entities (`targets`). |
| `Last seen in` | The area the last person is or was in, or the door they left through. Attributes: `present` (still there) and `left_by` (the door, if they left). |

Doors and exclusion zones have no entities: they only make the areas more accurate. An area stays occupied for 15 seconds after it empties; change that with **Configure** on the integration.

## Dashboard card

The integration comes with a map card; there is no resource to add. It shows the zones and people live. Occupied zones are filled, outlined and marked **Occupied**, and are named at the top and in the list below the map. Click a zone for its history.

Edit a dashboard, press **Add card** and choose **LD2450 Zones**, or choose **Manual** and paste this. **Add to a dashboard** on the LD2450 Zones page gives you the code with your sensor filled in.

```yaml
type: custom:ld2450-zones-card
entity: binary_sensor.your_sensor_any_zone_occupancy
title: Hallway     # optional
list: true         # optional: the list of zones below the map
exclusions: true   # optional: show exclusion zones
```

If the card is not found right after an update, reload the browser page.

## Zones already set in the sensor

The firmware has up to three rectangular zones of its own (`Zone-1 X1` … `Zone-3 Y2`). When you add a sensor that uses them, the integration offers to copy them, and the LD2450 Zones page offers it for sensors added before. Each becomes a zone here with the same shape and an occupancy sensor, and keeps the name if you renamed its Presence entity. With **Zone Type** set to *Filter* they become exclusion zones.

Copying changes nothing in the sensor: its `Zone-1 Presence` and other zone entities, and automations that use them, keep working. New installations have those entities disabled; enable the `X1` to `Y2` ones for the zones to be found.

## Zones

- **Draw**: press **Add zone** and click each corner; click the first corner, double-click or press Enter to close the shape.
- **Edit**: click a zone, then drag its corners, the **+** on a side, or the whole zone. Corners snap to other corners (hold Alt to turn that off), and can be typed in mm. Ctrl+Z undoes, Delete removes the selected corner, the arrow keys nudge it, Enter saves and Esc cancels.
- **Exclusion zones** hide the targets inside them from every other zone: fans, curtains, detections through a wall. They are grey and numbered automatically. (The sensor's own Presence entity is not affected.)
- **Entry/exit zones** mark where people come in and leave. Once there is one, someone who disappears anywhere else keeps their area occupied until they are seen again, or until 30 seconds after they were last seen. **Clear anyway after** in the entry/exit zone changes that time; the longest one counts. This works for the last person seen: while another target is still visible, an area clears normally. Meanwhile the zone list shows **Clears in … s** instead of **Occupied**.
- **Add door** puts a door on a wall of a detection zone: click the wall, then drag the door along it or drag its ends to set the width. A wall can have several doors. Each one is an entry/exit zone whose margins are worked out from its size and position, and it follows its wall when the zone is moved, reshaped or deleted. Someone who disappears up to 30 cm outside those margins also counts as gone, because the radar often loses people just before a door. **Attach to wall** turns an entry/exit zone drawn by hand into a door.
- **Calibrate** sets the sensor up from two short walks: stand still near the sensor and walk 2 to 3 m straight away from it, which gives the installation angle, then face it and walk to your right, which shows whether left and right are swapped (**Upside Down Mounting**). Each walk is recognised by itself when you stand still; one beep means go and two mean done. The map previews the result, and existing zones can turn with it. **Adjust by hand** instead offers a line along a wall (recorded or clicked), a slider and **Make vertical** / **Make horizontal**. Needs a firmware with the Installation Angle entity.
- There can be up to 100 zones per sensor.

## Development

```
pip install pytest && pytest tests
```

`zones.py` has the calculation, without any Home Assistant code. `runtime.py` follows the sensor and keeps the zones, `websocket.py` has the commands of the page, and `frontend/` is the page itself.
