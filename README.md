# LD2450 Zones

A Home Assistant integration for LD2450 mmWave sensors running ESPHome (fixtse Ultimate Sensor, mmWave Sensor, and others with Target 1–3 X/Y entities). Draw areas, doors and exclusion zones on a live map of the radar, and get an occupancy sensor for each area. There is nothing else to run, and no templates or helpers to make.

## Install

[![Open in the Marketplace](https://my.home-assistant.io/badges/hacs_repository.svg)](https://my.home-assistant.io/redirect/hacs_repository/?owner=fixtse&repository=ld2450-configurator&category=integration)

1. Click the button above, or add `https://github.com/fixtse/ld2450-configurator` to the Home Assistant **Marketplace** (formerly HACS) as a custom repository of type *Integration*, and install **LD2450 Zones**. Without the Marketplace, copy `custom_components/ld2450_zones` into the `custom_components` folder of your configuration.
2. Restart Home Assistant.
3. Go to **Settings → Devices & services → Add integration → LD2450 Zones** and choose your sensor and what people mostly do there: walk through, move around, or sit or sleep. Repeat this for each sensor.
4. Open **LD2450 Zones** in the sidebar and draw your zones. Only administrators see this page.

Needs Home Assistant 2026.12 or newer.

## Entities

They are added to the sensor's own device:

| Entity | |
|---|---|
| `<area> occupancy` | One per area: somebody is inside. Its attributes tell why it is occupied: `reason`, `left_by` (the door) and `clears_at`. |
| `Any zone occupancy` | Somebody is in any of the areas. Its attributes have what the map card needs: the shapes of all zones (`zones`) and the target entities (`targets`). |
| `Last seen in` | The area the last person is or was in, or the door they left through. Attributes: `present` (still there) and `left_by` (the door, if they left). |

Doors and exclusion zones have no entities: they only make the areas more accurate.

## What people do there

This decides how long an area stays occupied. Choose what people mostly do in the place where the sensor is:

| | Walk through | Move around | Sit or sleep |
|---|---|---|---|
| For example | Hallway, stairs, entrance | Kitchen, bathroom, laundry | Living room, bedroom, office |
| After someone leaves by a door or goes to another area | 15 s | 15 s | 30 s |
| Someone disappears away from the doors (sitting still) | 30 s | 5 min | 20 min |
| Someone disappears and no doors are drawn | 15 s | 2 min | 10 min |

Draw the doors, so that the sensor can tell leaving from sitting still and clears soon after someone leaves.

You choose this when you add the sensor. Change it, or single times, at the top of the LD2450 Zones page or with **Configure** on the integration. Another choice replaces times you changed by hand, and sets the **Timeout** of the sensor's own Presence entity to the last row of the table. Sensors added before version 2.5 keep their times until you choose.

## Dashboard card

The integration comes with a map card; there is no resource to add. It shows the zones and people live. Occupied zones are filled and outlined. Above the map, each one has a line that says why it is occupied, and when it will clear:

| Card | `reason` | |
|---|---|---|
| Someone detected / 2 people detected | `visible` | The radar sees them in the zone now. |
| Probably sitting still | `still` | They disappeared away from the doors. |
| Left by *door* | `left` | They disappeared at that door. |
| Went out of this zone | `moved` | They were seen somewhere else after it. |
| No longer detected | `lost` | They disappeared, and without doors it is not known whether they left. |

Click a zone for its history.

Edit a dashboard, press **Add card** and choose **LD2450 Zones**, or choose **Manual** and paste this. **Add to a dashboard** on the LD2450 Zones page gives you the code with your sensor filled in.

```yaml
type: custom:ld2450-zones-card
entity: binary_sensor.your_sensor_any_zone_occupancy
title: Hallway     # optional
list: true         # optional: the list of zones below the map
exclusions: true   # optional: show exclusion zones
```

If the card is not found right after an update, reload the browser page.

## Blueprint

[![Import the blueprint](https://my.home-assistant.io/badges/blueprint_import.svg)](https://my.home-assistant.io/redirect/blueprint_import/?blueprint_url=https%3A%2F%2Fraw.githubusercontent.com%2Ffixtse%2Fld2450-configurator%2Fmain%2Fblueprints%2Fautomation%2Ffixtse%2Fld2450_room.yaml)

One automation for a room, from everything the sensor measures. Choose the presence sensor (one area, or all of them) and fill in the parts you want:

- **Lights**: on when someone comes in and it is dark, with other brightness and white at night. They fade out when the area clears, and moving during the fade turns them back on. Lights switched off by hand stay off until the next visit.
- **Doors**: turn the lights on when a door opens, and off again if nobody comes in.
- **Fan**: when someone is there and it is warm.
- **Extractor**: when it is humid.
- **Alert**: your own actions when someone is detected while nobody is home.

## Zones already set in the sensor

The firmware has up to three rectangular zones of its own (`Zone-1 X1` … `Zone-3 Y2`). When you add a sensor that uses them, the integration offers to copy them, and the LD2450 Zones page offers it for sensors added before. Each becomes a zone here with the same shape and an occupancy sensor, and keeps the name if you renamed its Presence entity. With **Zone Type** set to *Filter* they become exclusion zones.

Copying changes nothing in the sensor: its `Zone-1 Presence` and other zone entities, and automations that use them, keep working. New installations have those entities disabled; enable the `X1` to `Y2` ones for the zones to be found.

## Zones

- **Draw**: press **Add zone** and click each corner; click the first corner, double-click or press Enter to close the shape.
- **Edit**: click a zone, then drag its corners, the **+** on a side, or the whole zone. Corners snap to other corners (hold Alt to turn that off), and can be typed in mm. Ctrl+Z undoes, Delete removes the selected corner, the arrow keys nudge it, Enter saves and Esc cancels.
- **Exclusion zones** hide the targets inside them from every other zone: fans, curtains, detections through a wall. They are grey and numbered automatically. (The sensor's own Presence entity is not affected.)
- **Entry/exit zones** mark where people come in and leave. Once there is one, someone who disappears anywhere else keeps their area occupied until they are seen again, or until the time for [what people do there](#what-people-do-there) has passed. This works for the last person seen: while another target is still visible, an area clears normally. Meanwhile the zone list shows **Clears in … s** instead of **Occupied**.
- **Add door** puts a door on a wall of a detection zone: click the wall, then drag the door along it or drag its ends to set the width. A wall can have several doors. Each one is an entry/exit zone whose margins are worked out from its size and position, and it follows its wall when the zone is moved, reshaped or deleted. Someone who disappears up to 30 cm outside those margins also counts as gone, because the radar often loses people just before a door. **Attach to wall** turns an entry/exit zone drawn by hand into a door.
- **Calibrate** sets the sensor up from two short walks: stand still near the sensor and walk 2 to 3 m straight away from it, which gives the installation angle, then face it and walk to your right, which shows whether left and right are swapped (**Upside Down Mounting**). Each walk is recognised by itself when you stand still; one beep means go and two mean done. The map previews the result, and existing zones can turn with it. **Adjust by hand** instead offers a line along a wall (recorded or clicked), a slider and **Make vertical** / **Make horizontal**. Needs a firmware with the Installation Angle entity.
- There can be up to 100 zones per sensor.

## Development

```
pip install pytest && pytest tests
```

`zones.py` has the calculation, without any Home Assistant code. `runtime.py` follows the sensor and keeps the zones, `websocket.py` has the commands of the page, and `frontend/` is the page itself.
