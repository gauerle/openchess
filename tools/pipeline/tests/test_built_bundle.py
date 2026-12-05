"""Golden test of the committed bundle (DIRECTIVES.md §9 Checks); skipped until the bundle exists."""

from pathlib import Path

import pytest

from bundle_checks import check_bundle, evaluation_share

BUNDLE = Path(__file__).resolve().parents[3] / "data/bundles/2025-09-800-rapid.sqlite.gz"


@pytest.mark.skipif(not BUNDLE.exists(), reason="bundle not built yet: run the 'Build bundle' GitHub Actions workflow")
def test_committed_bundle():
    meta = check_bundle(BUNDLE, 5_000_000)
    assert {k: meta[k] for k in ("month", "rating_band", "time_control", "plies_past_eco", "schema_version")} == {
        "month": "2025-09", "rating_band": "800-1000", "time_control": "rapid", "plies_past_eco": "8", "schema_version": "1",
    }
    share = evaluation_share(BUNDLE)
    print(f"positions with an evaluation: {share:.1%}")
    assert share > 0
