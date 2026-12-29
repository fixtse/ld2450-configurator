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
DOOR = zone(4, "Front door", box(-1000, 3500, 1000, 4300), type="entry")


class Home:
    def __init__(self, *used, off_delay=15, hold=30, without=0):
        self.engine = zones.OccupancyEngine(list(used), zones.Timing(off_delay, hold, without))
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


def test_no_hold_without_entry_zone_by_default():
    home = Home(KITCHEN, off_delay=0)
    home.see((100, 1500))
    assert home.see(None) == set()


def test_exclusion_hides_targets():
    home = Home(KITCHEN, FAN, off_delay=0)
    assert home.see((700, 1200)) == set()
    assert home.see((700, 1200), (100, 1200)) == {"Kitchen"}


def test_sitting_still_is_held_for_the_hold_time():
    home = Home(KITCHEN, HALL, DOOR, FAN, off_delay=0, hold=60)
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


def test_lost_just_before_the_door():
    # Positions and zones of a real walk: into the bedroom, then out by its door
    bedroom = zone(1, "Bedroom", [[30, 1946], [1436, 1946], [1436, -20], [30, -20]])
    shape = [[1380, 600], [130, 600], [130, -340], [1380, -340]]
    door = zone(9, "Door 3", shape, type="entry", door={"zone": 1, "edge": 2, "at": 680, "width": 900})
    home = Home(bedroom, door)
    home.see((288, 518))
    home.see((250, 544))
    assert home.see((161, 611)) == {"Bedroom"}
    assert home.engine.clear_at == {}
    assert home.see(None) == {"Bedroom"}
    assert home.engine.last_seen == zones.LastSeen("Door 3", False, "Door 3")
    assert home.engine.clear_at == {bedroom.uid: home.now + 15}
    assert home.see(None, after=15) == set()

    # Further away it is somebody sitting still
    home.see((161, 901))
    home.see(None)
    assert home.engine.clear_at == {bedroom.uid: home.now + 30}
    assert home.see(None, after=29) == {"Bedroom"}
    assert home.engine.last_seen == zones.LastSeen("Bedroom", False)


def test_hold_and_off_delay_do_not_add_up():
    for hold, off_delay, total in ((30, 15, 30), (10, 15, 15), (30, 0, 30)):
        home = Home(KITCHEN, HALL, DOOR, off_delay=off_delay, hold=hold)
        home.see((100, 1500))
        home.see(None)
        assert home.engine.clear_at == {KITCHEN.uid: home.now + total}
        lost = home.now
        while home.engine.next_check is not None:
            assert home.engine.next_check > home.now  # never asks to be called at once, over and over
            assert home.engine.occupied == {KITCHEN.uid}
            home.see(None, after=home.engine.next_check - home.now)
        assert home.now - lost == total
        assert home.engine.occupied == set()


def test_hold_without_doors():
    home = Home(KITCHEN, HALL, off_delay=15, hold=900, without=300)
    home.see((100, 3000))
    home.see((100, 1500))
    home.see(None)
    assert home.engine.clear_at[KITCHEN.uid] == home.now + 300
    assert home.see(None, after=20) == {"Kitchen"}  # the area they came from clears as usual
    assert home.see(None, after=279) == {"Kitchen"}
    assert home.see(None) == set()


@pytest.mark.parametrize(("usage", "left", "still", "no_doors"), [
    ("walk_through", 15, 30, 15),
    ("move_around", 15, 300, 120),
    ("sit_or_sleep", 30, 1200, 600),
])
def test_usages(usage, left, still, no_doors):
    for used, spot, expected in (
        ([KITCHEN, HALL, DOOR], (100, 3800), left),
        ([KITCHEN, HALL, DOOR], (100, 1500), still),
        ([KITCHEN, HALL], (100, 1500), no_doors),
    ):
        engine = zones.OccupancyEngine(used, zones.USAGES[usage])
        engine.update([spot], 0)
        engine.update([None], 1)
        assert engine.occupied
        assert set(engine.clear_at.values()) == {1 + expected}


def test_changing_the_times_while_somebody_sits_still():
    home = Home(KITCHEN, HALL, DOOR)
    home.see((100, 1500))
    home.see(None)
    home.engine.timing = zones.USAGES["move_around"]
    assert home.see(None, after=60) == {"Kitchen"}
    home.engine.timing = zones.USAGES["walk_through"]
    assert home.see(None, after=0) == set()


def test_hold_of_older_versions_is_accepted():
    assert zone(4, "Door", DOOR.points, type="entry", hold=60).points == DOOR.points


def test_no_slack_around_entry_zones_drawn_by_hand():
    home = Home(KITCHEN, HALL, DOOR, off_delay=0)
    home.see((100, 3490))
    assert home.see(None) == {"Hall"}


def test_the_nearest_door_is_the_one_used():
    doors = [
        zone(5, "Left", box(-500, 0, -100, 500), type="entry", door={"zone": 1, "edge": 0, "at": 1, "width": 400}),
        zone(6, "Right", box(100, 0, 900, 500), type="entry", door={"zone": 1, "edge": 0, "at": 2, "width": 800}),
    ]
    home = Home(zone(1, "Room", box(-1000, 0, 1000, 3000)), *doors)
    home.see((50, 400))
    home.see(None)
    assert home.engine.last_seen.left_by == "Right"


def test_distance():
    square = zone(1, "Square", box(0, 0, 100, 100))
    assert square.distance((50, 50)) == 0
    assert square.distance((150, 50)) == 50
    assert square.distance((130, 140)) == 50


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
    first = zone(4, "Door", box(0, 0, 100, 100), type="entry", door=door)
    assert zones.Zone.from_dict(first.as_dict()) == first


def imported(*rectangles, exclude=False, angle=0, mirrored=False, used=()):
    return zones.import_rectangles(
        list(rectangles), exclude=exclude, angle=angle, mirrored=mirrored, used=list(used)
    )


def test_radar_zones_become_areas_in_free_slots():
    made = imported(("Sofa", (-500, 1000, 500, 2000)), ("Zone 2", (0, 0, 100, 100)), used=[HALL])
    assert [(z.slot, z.name, z.type) for z in made] == [(1, "Sofa", "zone"), (3, "Zone 2", "zone")]
    assert made[0].points == box(-500, 1000, 500, 2000)


def test_radar_filter_zones_become_exclusions_with_free_numbers():
    used = [zone(1, "Exclusion 1", box(0, 0, 1, 1), type="exclusion")]
    made = imported(("a", (0, 0, 9, 9)), ("b", (0, 0, 9, 9)), exclude=True, used=used)
    assert [(z.name, z.type) for z in made] == [("Exclusion 2", "exclusion"), ("Exclusion 3", "exclusion")]


@pytest.mark.parametrize("mirrored", [False, True])
@pytest.mark.parametrize("angle", [0, 30, -90])
def test_radar_zones_turn_like_the_targets(angle, mirrored):
    from math import cos, radians, sin

    [made] = imported(("Sofa", (200, 1000, 900, 2000)), angle=angle, mirrored=mirrored)
    for x, y in ((500, 1500), (250, 1050), (100, 1500), (500, 2100), (-500, 1500)):
        # The firmware's publish_target_position
        x1, a = -x if mirrored else x, radians(angle)
        shown = (x1 * cos(a) + y * sin(a), y * cos(a) - x1 * sin(a))
        assert made.contains(shown) == (200 < x < 900 and 1000 < y < 2000)


def test_radar_zones_need_free_slots():
    full = [zone(i, f"z{i}", box(0, 0, 9, 9)) for i in range(1, zones.MAX_SLOTS + 1)]
    with pytest.raises(zones.InvalidZone):
        imported(("Sofa", (0, 0, 9, 9)), used=full)


def test_reasons():
    home = Home(KITCHEN, HALL, DOOR, off_delay=15, hold=60)

    def why():
        names = {z.uid: z.name for z in (KITCHEN, HALL)}
        assert home.engine.reasons.keys() == home.engine.occupied
        return {names[uid]: reason for uid, reason in home.engine.reasons.items()}

    home.see((100, 3000))
    assert why() == {"Hall": "visible"}
    home.see((100, 1500))
    assert why() == {"Hall": "moved", "Kitchen": "visible"}
    home.see(None)
    assert why() == {"Hall": "moved", "Kitchen": "still"}
    home.see(None, after=20)
    assert why() == {"Kitchen": "still"}
    home.see((100, 1500))
    home.see((100, 3800))
    assert why() == {"Kitchen": "moved", "Hall": "visible"}
    home.see((100, 4200))  # beyond the door
    assert why() == {"Kitchen": "moved", "Hall": "moved"}
    home.see(None)
    assert why() == {"Kitchen": "left", "Hall": "left"}
    home.see(None, after=15)
    assert why() == {}


@pytest.mark.parametrize("without", [0, 120])
def test_reason_without_doors(without):
    home = Home(KITCHEN, without=without)
    home.see((100, 1500))
    home.see(None)
    assert list(home.engine.reasons.values()) == ["lost"]
