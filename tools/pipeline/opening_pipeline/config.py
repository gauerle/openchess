"""Build parameters, read from pipeline.toml."""

import tomllib
from dataclasses import dataclass
from pathlib import Path

from opening_pipeline.timecontrol import CATEGORIES


@dataclass(frozen=True)
class BuildConfig:
    month: str                      # "YYYY-MM"
    rating_band: tuple[int, int]    # [low, high): low inclusive, high exclusive
    time_control: str               # one of CATEGORIES
    sample_games: int               # 0 = every matching game in the month
    plies_past_eco: int
    max_bundle_bytes: int


def load_config(path: Path) -> BuildConfig:
    raw = tomllib.loads(path.read_text())
    if raw["time_control"] not in CATEGORIES:
        raise ValueError(f"time_control must be one of {CATEGORIES}, got {raw['time_control']!r}")
    low, high = raw["rating_band"]
    return BuildConfig(raw["month"], (low, high), raw["time_control"], raw["sample_games"],
                       raw["plies_past_eco"], raw["max_bundle_bytes"])
