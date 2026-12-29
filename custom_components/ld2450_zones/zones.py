"""Zones and the occupancy calculation. No Home Assistant code in here.

Coordinates are in mm, in the radar's coordinate system. Zone types:
- "zone": an area that reports whether somebody is inside
- "exclusion": targets inside are ignored by everything else
- "entry": where people come in and leave. Once there is one, somebody who
  disappears anywhere else is taken to be sitting still, and keeps their area
  occupied until the hold time after they were last seen.
An entry zone can be a door on a wall of an area: {zone, edge, at, width} =
slot of the area, side, distance in mm of the door's centre from the side's
first corner, and width. The page derives the points from it.
"""

from __future__ import annotations

from dataclasses import asdict, dataclass, field
from math import cos, hypot, radians, sin
from typing import Any
from uuid import uuid4

TYPE_AREA = "zone"
TYPE_EXCLUSION = "exclusion"
TYPE_ENTRY = "entry"
ZONE_TYPES = (TYPE_AREA, TYPE_EXCLUSION, TYPE_ENTRY)

MAX_SLOTS = 100
MAX_POINTS = 16
MAX_COORDINATE = 10000
MAX_NAME = 60
# The radar often loses people a little before they reach a door
DOOR_SLACK = 300  # mm

# Why an area is occupied
REASON_VISIBLE = "visible"  # somebody is seen in it
REASON_STILL = "still"  # disappeared away from the doors, so probably still there
REASON_LEFT = "left"  # left through a door; the off delay is running
REASON_MOVED = "moved"  # went somewhere else; the off delay is running
REASON_LOST = "lost"  # disappeared, and it is not known whether they left

type Point = tuple[float, float]


@dataclass(frozen=True)
class Timing:
    """How long areas stay occupied, in seconds."""

    # After somebody left through a door or went to another area
    off_delay: int = 15
    # After somebody disappeared away from the doors, so is probably sitting still
    hold: int = 30
    # After somebody disappeared and there are no doors to tell whether they left
    hold_without_doors: int = 0


MAX_TIME = 3600
NO_USAGE = Timing()  # sensors set up before 2.5
USAGES = {
    # Hallway, stairs, entrance: nobody stays, so somebody who disappears has left
    "walk_through": Timing(15, 30, 15),
    # Kitchen, bathroom, laundry: people stay a while, but rarely without moving
    "move_around": Timing(15, 300, 120),
    # Living room, bedroom, office: people do not move for a long time
    "sit_or_sleep": Timing(30, 1200, 600),
}


class InvalidZone(ValueError):
    """The zone data cannot be used."""


@dataclass
class Zone:
    """One zone of a sensor."""

    slot: int
    name: str
    points: list[list[int]]
    type: str = TYPE_AREA
    door: dict[str, int] | None = None
    # Identifies the zone's entity. Slots are reused, this is not.
    uid: str = field(default_factory=lambda: uuid4().hex)

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> Zone:
        """Build a zone from untrusted data."""
        slot = check_slot(data.get("slot"))
        zone_type = data.get("type") or TYPE_AREA
        if zone_type not in ZONE_TYPES:
            raise InvalidZone("Unknown zone type")
        name = str(data.get("name") or "").strip()[:MAX_NAME] or f"Zone {slot}"
        zone = cls(
            slot=slot,
            name=name,
            points=check_points(data.get("points")),
            type=zone_type,
            door=check_door(data.get("door"), slot) if zone_type == TYPE_ENTRY else None,
        )
        if data.get("uid"):
            zone.uid = str(data["uid"])
        return zone

    def as_dict(self) -> dict[str, Any]:
        """Return the zone as stored."""
        return asdict(self)

    def contains(self, point: Point) -> bool:
        """Is the point inside the zone?"""
        x, y = point
        inside = False
        xj, yj = self.points[-1]
        for xi, yi in self.points:
            if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / (yj - yi) + xi:
                inside = not inside
            xj, yj = xi, yi
        return inside

    def distance(self, point: Point) -> float:
        """Distance in mm from the point to the zone, 0 when inside."""
        if self.contains(point):
            return 0
        x, y = point
        nearest = float("inf")
        xj, yj = self.points[-1]
        for xi, yi in self.points:
            dx, dy = xi - xj, yi - yj
            length = dx * dx + dy * dy
            along = max(0, min(1, ((x - xj) * dx + (y - yj) * dy) / length)) if length else 0
            nearest = min(nearest, hypot(x - xj - along * dx, y - yj - along * dy))
            xj, yj = xi, yi
        return nearest

    def is_exit_for(self, point: Point) -> bool:
        """Could somebody who disappears at this point have left by this entry zone?"""
        return self.distance(point) <= (DOOR_SLACK if self.door else 0)

    @property
    def size(self) -> float:
        """Area of the shape."""
        total = 0
        xj, yj = self.points[-1]
        for xi, yi in self.points:
            total += xj * yi - xi * yj
            xj, yj = xi, yi
        return abs(total) / 2


def _integer(value: Any) -> int:
    try:
        return round(float(value))
    except (TypeError, ValueError, OverflowError) as err:
        raise InvalidZone(f"Not a number: {value!r}") from err


def check_slot(value: Any) -> int:
    """Return a valid slot number."""
    slot = _integer(value)
    if not 1 <= slot <= MAX_SLOTS:
        raise InvalidZone(f"Zone numbers go from 1 to {MAX_SLOTS}")
    return slot


def check_points(points: Any) -> list[list[int]]:
    """Return the corners of a shape as whole mm."""
    if not isinstance(points, (list, tuple)) or not 3 <= len(points) <= MAX_POINTS:
        raise InvalidZone(f"A zone needs 3 to {MAX_POINTS} corners")
    result = []
    for point in points:
        if not isinstance(point, (list, tuple)) or len(point) != 2:
            raise InvalidZone("Corners must be x, y pairs")
        corner = [_integer(v) for v in point]
        if any(abs(v) > MAX_COORDINATE for v in corner):
            raise InvalidZone("Corner out of range")
        result.append(corner)
    return result


def check_door(door: Any, slot: int) -> dict[str, int] | None:
    """Return a door's place on a wall."""
    if not door:
        return None
    if not isinstance(door, dict):
        raise InvalidZone("Invalid door")
    result = {key: _integer(door.get(key)) for key in ("zone", "edge", "at", "width")}
    if (
        not 1 <= result["zone"] <= MAX_SLOTS
        or result["zone"] == slot
        or not 0 <= result["edge"] < MAX_POINTS
        or not 0 <= result["at"] <= 30000
        or not 0 < result["width"] <= 5000
    ):
        raise InvalidZone("Invalid door")
    return result


def import_rectangles(
    rectangles: list[tuple[str, tuple[float, float, float, float]]],
    *,
    exclude: bool,
    angle: float,
    mirrored: bool,
    used: list[Zone],
) -> list[Zone]:
    """Make zones of the radar's own ones: (name, (x1, y1, x2, y2)), in free slots.

    The radar compares its zones with positions as it measures them, so they are
    turned the same way as the firmware turns the targets.
    """
    slots = iter(sorted(set(range(1, MAX_SLOTS + 1)) - {z.slot for z in used}))
    names = {z.name for z in used}
    turn = radians(angle)
    result = []
    for name, (x1, y1, x2, y2) in rectangles:
        if (slot := next(slots, None)) is None:
            raise InvalidZone(f"A sensor can have up to {MAX_SLOTS} zones")
        if exclude:
            name = next(n for i in range(1, MAX_SLOTS + 2) if (n := f"Exclusion {i}") not in names)
        names.add(name)
        points = []
        for x, y in ((x1, y1), (x2, y1), (x2, y2), (x1, y2)):
            x = -x if mirrored else x
            points.append([x * cos(turn) + y * sin(turn), y * cos(turn) - x * sin(turn)])
        result.append(
            Zone(slot, name[:MAX_NAME], check_points(points), TYPE_EXCLUSION if exclude else TYPE_AREA)
        )
    return result


@dataclass
class LastSeen:
    """Where the last person was seen."""

    name: str | None = None
    present: bool = False
    # Door the last person left through; None while present or if they
    # disappeared elsewhere
    left_by: str | None = None


class OccupancyEngine:
    """Works out which areas are occupied from the target positions."""

    def __init__(self, zones: list[Zone], timing: Timing) -> None:
        """Start with nobody seen."""
        self.timing = timing  # can be replaced; call update() afterwards
        self.occupied: set[str] = set()  # uids of areas
        self.last_seen = LastSeen()
        self.next_check: float | None = None  # when time alone changes the result
        self.clear_at: dict[str, float] = {}  # when areas without anybody visible will clear
        self.reasons: dict[str, str] = {}  # why each occupied area is occupied
        self._last_areas: set[str] = set()  # areas of the last people seen, away from doors
        self._last_points: list[Point] = []
        self._gone_at: float | None = None
        self._off_at: dict[str, float] = {}
        self.set_zones(zones)

    def set_zones(self, zones: list[Zone]) -> None:
        """Use other zones. Call update() afterwards."""
        self.areas = sorted((z for z in zones if z.type == TYPE_AREA), key=lambda z: z.size)
        self.entries = sorted((z for z in zones if z.type == TYPE_ENTRY), key=lambda z: z.size)
        self.exclusions = [z for z in zones if z.type == TYPE_EXCLUSION]
        uids = {z.uid for z in self.areas}
        self.occupied &= uids
        self._last_areas &= uids
        self._off_at = {uid: at for uid, at in self._off_at.items() if uid in uids}

    def update(self, targets: list[Point | None], now: float) -> None:
        """Work out the occupancy from the current targets (None = no target)."""
        visible = [
            t
            for t in targets
            # Older firmware reports an absent target as 0, 0
            if t is not None and t != (0, 0) and not any(z.contains(t) for z in self.exclusions)
        ]
        inside = {z.uid for z in self.areas if any(z.contains(t) for t in visible)}

        if visible:
            # The axes of a target are reported one after the other: with a single
            # 0 it may be on its way to 0, 0, and not really be there.
            if not any(0 in t for t in visible):
                self._see(visible)
            self._gone_at = None
        elif self._gone_at is None:
            self._gone_at = now
            self._lose()

        held: set[str] = set()
        checks = []
        if self._gone_at is not None:
            until = self._gone_at + (self.timing.hold if self.entries else self.timing.hold_without_doors)
            if now < until:
                held = self._last_areas
                if held:
                    checks.append(until)

        for uid in inside:
            self._off_at.pop(uid, None)
        # The off delay runs during the hold, so the two do not add up
        for uid in self.occupied - inside:
            self._off_at.setdefault(uid, now + self.timing.off_delay)
        expired = {uid for uid, at in self._off_at.items() if at <= now and uid not in held}
        for uid in expired:
            del self._off_at[uid]
        self.occupied = inside | held | (self.occupied - expired)
        checks.extend(at for uid, at in self._off_at.items() if uid not in held)
        self.next_check = min(checks, default=None)
        self.clear_at = {uid: max(at, until) if uid in held else at for uid, at in self._off_at.items()}
        self.reasons = {uid: self._reason(uid, uid in inside, uid in held) for uid in self.occupied}

    def _reason(self, uid: str, inside: bool, held: bool) -> str:
        if inside:
            return REASON_VISIBLE
        if held:
            return REASON_STILL if self.entries else REASON_LOST
        if self._gone_at is not None and self.last_seen.left_by:
            return REASON_LEFT
        if self._gone_at is None or uid not in self._last_areas:
            return REASON_MOVED
        return REASON_LOST

    def _see(self, visible: list[Point]) -> None:
        away = [t for t in visible if not any(z.is_exit_for(t) for z in self.entries)]
        self._last_areas = {z.uid for z in self.areas if any(z.contains(t) for t in away)}
        self._last_points = visible
        name = next(
            (z.name for zones in (self.areas, self.entries) for t in visible for z in zones if z.contains(t)),
            self.last_seen.name,
        )
        self.last_seen = LastSeen(name, present=True)

    def _lose(self) -> None:
        door = None
        if not self._last_areas:
            exits = [(z.distance(t), z.name) for t in self._last_points for z in self.entries if z.is_exit_for(t)]
            door = min(exits, key=lambda e: e[0], default=(0, None))[1]
        self.last_seen = LastSeen(door or self.last_seen.name, present=False, left_by=door)
