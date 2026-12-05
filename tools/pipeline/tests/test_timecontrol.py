import pytest

from opening_pipeline.timecontrol import time_control_category


@pytest.mark.parametrize(
    ("tc", "category"),
    [
        ("600+0", "rapid"),
        ("480+0", "rapid"),  # 480 s is the first rapid second
        ("300+3", "blitz"),  # 420 s
        ("900+10", "rapid"),  # 1300 s
        ("1500+0", "classical"),
        ("60+0", "bullet"),
        ("15+0", "ultrabullet"),
        ("-", None),  # correspondence
        ("abc", None),
    ],
)
def test_category(tc, category):
    assert time_control_category(tc) == category
