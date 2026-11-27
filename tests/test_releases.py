import pytest

from langnepal.release_plan import next_version, plan_releases

CURRENT = {"version": "1.2.3", "channel": "stable", "schema_version": "1.0.0", "month": "2026-11"}


def test_first_release_gets_stable_semver_and_dated_nightly():
    plan = plan_releases(now="2026-11-27T00:00:00Z")
    assert plan[0]["version"] == "1.0.0-nightly.20261127.0.1"
    assert plan[1]["version"] == "1.0.0"


def test_stable_releases_once_per_month():
    assert len(plan_releases(entries=[CURRENT], now="2026-11-29T00:00:00Z")) == 1
    assert plan_releases(entries=[CURRENT], now="2026-12-03T00:00:00Z")[1]["version"] == "1.3.0"


def test_schema_breaks_force_major_and_patch_is_allowed():
    assert plan_releases(entries=[CURRENT], schema_version="2.0.0", channel="stable")[0]["version"] == "2.0.0"
    assert plan_releases(entries=[CURRENT], channel="stable", bump="patch")[0]["version"] == "1.2.4"


def test_nightlies_are_unique_and_never_replace_stable():
    a = plan_releases(entries=[CURRENT], channel="nightly", run="123", attempt="1")
    b = plan_releases(entries=[CURRENT], channel="nightly", run="123", attempt="2")
    assert len(a) == 1
    assert a[0]["version"] != b[0]["version"]
    assert a[0]["version"].startswith("1.3.0-nightly.")


def test_rejects_invalid_bumps_and_schema_downgrade():
    with pytest.raises(ValueError):
        next_version("1.2.3", "banana")
    with pytest.raises(ValueError):
        plan_releases(entries=[{**CURRENT, "schema_version": "2.0.0"}], schema_version="1.0.0")
    with pytest.raises(ValueError):
        plan_releases(run="01")
