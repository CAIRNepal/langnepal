"""Release version planning: monthly stable SemVer snapshots plus unique nightly prereleases."""

from __future__ import annotations

import re

from .jsjson import iso_now, parse_date

STABLE_PATTERN = re.compile(r"^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$")


def compare_versions(a: str, b: str) -> int:
    x, y = [int(v) for v in a.split(".")], [int(v) for v in b.split(".")]
    return (x[0] - y[0]) or (x[1] - y[1]) or (x[2] - y[2])


def next_version(previous: str | None, bump: str = "minor") -> str:
    if bump not in ("major", "minor", "patch"):
        raise ValueError("Invalid version bump")
    if not previous:
        return "1.0.0"
    if not STABLE_PATTERN.match(previous):
        raise ValueError("Invalid stable version")
    a, b, c = (int(v) for v in previous.split("."))
    return f"{a + 1}.0.0" if bump == "major" else f"{a}.{b + 1}.0" if bump == "minor" else f"{a}.{b}.{c + 1}"


def plan_releases(*, entries: list[dict] | None = None, now: str | None = None, channel: str = "auto", bump: str = "minor",
                  schema_version: str = "1.0.0", run: str = "0", attempt: str = "1") -> list[dict]:
    entries = entries or []
    now = now or iso_now()
    if channel not in ("auto", "nightly", "stable"):
        raise ValueError("Invalid channel")
    if not re.match(r"^\d{4}-\d{2}-\d{2}T", now) or parse_date(now) is None:
        raise ValueError("Invalid release date")
    if not re.fullmatch(r"(0|[1-9]\d*)", str(run)) or not re.fullmatch(r"(0|[1-9]\d*)", str(attempt)):
        raise ValueError("Invalid run identifier")
    if not STABLE_PATTERN.match(schema_version):
        raise ValueError("Invalid schema version")
    stables = sorted((e for e in entries if e.get("channel") == "stable"), key=lambda e: [int(v) for v in e["version"].split(".")], reverse=True)
    stable = stables[0] if stables else None
    schema_major = int(schema_version.split(".")[0])
    if stable and schema_major < int(stable["schema_version"].split(".")[0]):
        raise ValueError("Schema version cannot decrease")
    if stable and schema_major > int(stable["schema_version"].split(".")[0]):
        bump = "major"
    nxt = next_version(stable["version"] if stable else None, bump)
    month, day = now[:7], now[:10].replace("-", "")
    result = []
    if channel != "stable":
        result.append({"version": f"{nxt}-nightly.{day}.{run}.{attempt}", "channel": "nightly", "schema_version": schema_version, "created_at": now, "month": month})
    if channel == "stable" or (channel == "auto" and not any(e.get("channel") == "stable" and e.get("month") == month for e in entries)):
        result.append({"version": nxt, "channel": "stable", "schema_version": schema_version, "created_at": now, "month": month})
    return result

