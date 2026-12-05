"""Lichess time-control categories: estimated seconds = base + 40 x increment."""

# Upper bounds (exclusive) of each category, in estimated seconds.
LIMITS = (("ultrabullet", 30), ("bullet", 180), ("blitz", 480), ("rapid", 1500))
CATEGORIES = ("ultrabullet", "bullet", "blitz", "rapid", "classical")


def seconds_range(category: str) -> tuple[int, int | None]:
    """[low, high) estimated seconds of a category; high is None for classical."""
    low = 0
    for name, limit in LIMITS:
        if name == category:
            return low, limit
        low = limit
    return low, None


def estimated_seconds(tc: str) -> int | None:
    base, _, increment = tc.partition("+")
    if not (base.isdigit() and increment.isdigit()):
        return None
    return int(base) + 40 * int(increment)


def time_control_category(tc: str) -> str | None:
    seconds = estimated_seconds(tc)
    if seconds is None:
        return None
    for name, limit in LIMITS:
        if seconds < limit:
            return name
    return "classical"
