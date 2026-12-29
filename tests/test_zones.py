"""Tests of the occupancy calculation. They need no Home Assistant: pytest tests"""

import importlib.util
from pathlib import Path
import sys

import pytest

_path = Path(__file__).parents[1] / "custom_components/ld2450_zones/zones.py"
_spec = importlib.util.spec_from_file_location("ld2450_zones_zones", _path)
zones = importlib.util.module_from_spec(_spec)
sys.modules[_spec.name] = zones
_spec.loader.exec_module(zones)


def box(x1, y1, x2, y2):
    return [[x1, y1], [x2, y1], [x2, y2], [x1, y2]]


def zone(slot, name, points, **extra):
    return zones.Zone.from_dict({"slot": slot, "name": name, "points": points, **extra})


KITCHEN = zone(1, "Kitchen", box(-1000, 1000, 1000, 2000))
HALL = zone(2, "Hall", box(-1000, 2000, 1000, 4000))
FAN = zone(3, "Fan", box(500, 1000, 1000, 1500), type="exclusion")
DOOR = zone(4, "Front door", box(-1000, 3500, 1000, 4300), type="entry", hold=60)


class Home:
    def __init__(self, *used, off_delay=15):
        self.engine = zones.OccupancyEngine(list(used), off_delay)
        self.now = 0

    def see(self, *targets, after=1):
        self.now += after
        self.engine.update(list(targets), self.now)
        by_uid = {z.uid: z.name for z in self.engine.areas}
        return {by_uid[uid] for uid in self.engine.occupied}


def test_follows_people():
    home = Home(KITCHEN, HALL)
    assert home.see(None, None, None) == set()
    assert home.see((100, 1500), None, None) == {"Kitchen"}
    assert home.see((100, 1500), (100, 3000)) == {"Kitchen", "Hall"}
    assert home.see((5000, 5000), None, after=14) == {"Kitchen", "Hall"}
    assert home.engine.next_check == home.now + 15
    assert home.see((5000, 5000), None, after=15) == set()
    assert home.engine.next_check is None


def test_returning_restarts_the_off_delay():
    home = Home(KITCHEN)
    home.see((100, 1500))
    home.see(None)
    assert home.see((100, 1500), after=10) == {"Kitchen"}
    assert home.see(None, after=10) == {"Kitchen"}
    assert home.see(None, after=14) == {"Kitchen"}
    assert home.see(None, after=1) == set()


def test_no_hold_without_entry_zone():
    home = Home(KITCHEN, off_delay=0)
    home.see((100, 1500))
    assert home.see(None) == set()


def test_exclusion_hides_targets():
    home = Home(KITCHEN, FAN, off_delay=0)
    assert home.see((700, 1200)) == set()
    assert home.see((700, 1200), (100, 1200)) == {"Kitchen"}


def test_sitting_still_is_held_for_the_hold_time():
    home = Home(KITCHEN, HALL, DOOR, FAN, off_delay=0)
    home.see((100, 3000))
    home.see((100, 1500))
    assert home.see(None) == {"Kitchen"}
    assert home.engine.next_check == home.now + 60
    # A fan does not end it
    assert home.see((700, 1200), after=30) == {"Kitchen"}
    assert home.see(None, after=29) == {"Kitchen"}
    assert home.see(None, after=1) == set()


def test_leaving_by_the_door():
    home = Home(KITCHEN, HALL, DOOR, off_delay=0)
    home.see((100, 3000))
    assert home.engine.last_seen == zones.LastSeen("Hall", True)
    assert home.see((100, 3800)) == {"Hall"}
    assert home.engine.last_seen == zones.LastSeen("Hall", True)
    assert home.see(None) == set()
    assert home.engine.last_seen == zones.LastSeen("Front door", False, "Front door")
    home.see((100, 1500))
    home.see(None)
    assert home.engine.last_seen == zones.LastSeen("Kitchen", False)


def test_beyond_the_door_counts_for_no_area():
    home = Home(KITCHEN, HALL, DOOR, off_delay=0)
    assert home.see((100, 4200)) == set()
    assert home.engine.last_seen == zones.LastSeen("Front door", True)


def test_older_firmware_reports_zeros_one_axis_at_a_time():
    home = Home(KITCHEN, HALL, DOOR, off_delay=0)
    home.see((100, 1500))
    home.see((0, 3800))  # false position on the way to 0, 0
    assert home.see((0, 0)) == {"Kitchen"}
    assert home.engine.last_seen.name == "Kitchen"


def test_changing_zones_while_occupied():
    home = Home(KITCHEN, HALL)
    home.see((100, 1500))
    home.engine.set_zones([HALL])
    assert home.see((100, 1500), after=0) == set()
    home.engine.set_zones([KITCHEN, HALL])
    assert home.see((100, 1500), after=0) == {"Kitchen"}


def test_smallest_area_names_the_place():
    desk = zone(5, "Desk", box(0, 1000, 500, 1500))
    home = Home(KITCHEN, desk)
    assert home.see((100, 1200)) == {"Kitchen", "Desk"}
    assert home.engine.last_seen.name == "Desk"


@pytest.mark.parametrize(
    "bad",
    [
        {"slot": 0},
        {"slot": 101},
        {"slot": None},
        {"type": "nope"},
        {"points": [[0, 0], [1, 1]]},
        {"points": [[0, 0]] * 17},
        {"points": [[0, 0], [1, 1], [2, "x"]]},
        {"points": [[0, 0], [1, 1], [2, float("nan")]]},
        {"points": [[0, 0], [1, 1], [2]]},
        {"points": [[0, 0], [1, 1], [2, 10001]]},
        {"points": None},
        {"type": "entry", "door": {"zone": 1, "edge": 0, "at": 100, "width": 900}},
        {"type": "entry", "door": {"zone": 2, "edge": 99, "at": 100, "width": 900}},
        {"type": "entry", "door": {"zone": 2}},
        {"type": "entry", "door": "x"},
    ],
)
def test_invalid_zones_are_refused(bad):
    with pytest.raises(zones.InvalidZone):
        zones.Zone.from_dict({"slot": 1, "name": "x", "points": box(0, 0, 1000, 1000), **bad})


def test_zone_survives_storage():
    door = {"zone": 2, "edge": 1, "at": 900, "width": 800}
    first = zone(4, "Door", box(0, 0, 100, 100), type="entry", hold=120, door=door)
    assert zones.Zone.from_dict(first.as_dict()) == first
