"""JSON helpers that reproduce JavaScript's JSON.stringify byte-for-byte.

The pipeline was first written in Node. Graph identifiers are SHA-256 digests of JSON text, and the
published files are diffed between releases, so Python must serialise exactly as JavaScript did:

* integer-like object keys ("2023") come first in ascending order, then other keys in insertion order;
* integral floats print without a fractional part (900.0 -> 900);
* values that JavaScript would leave ``undefined`` are omitted from objects and become ``null`` in arrays.
"""

from __future__ import annotations

import json
import math
import re
from datetime import datetime, timezone
from typing import Any
from urllib.parse import quote


class _Undefined:
    """JavaScript ``undefined``: falsy, dropped from objects when serialised."""

    _instance = None

    def __new__(cls):
        if cls._instance is None:
            cls._instance = super().__new__(cls)
        return cls._instance

    def __bool__(self) -> bool:
        return False

    def __repr__(self) -> str:
        return "UNDEF"


UNDEF = _Undefined()
_INDEX_KEY = re.compile(r"^(0|[1-9][0-9]*)$")


def _is_index(key: str) -> bool:
    return bool(_INDEX_KEY.match(key)) and int(key) < 4294967295


def jsify(value: Any) -> Any:
    """Return a structure that json.dumps renders exactly like JSON.stringify."""
    if isinstance(value, dict):
        items = [(str(k), v) for k, v in value.items() if v is not UNDEF]
        if any(_is_index(k) for k, _ in items):
            idx = sorted((kv for kv in items if _is_index(kv[0])), key=lambda kv: int(kv[0]))
            items = idx + [kv for kv in items if not _is_index(kv[0])]
        return {k: jsify(v) for k, v in items}
    if isinstance(value, (list, tuple)):
        return [None if v is UNDEF else jsify(v) for v in value]
    if isinstance(value, bool) or value is None:
        return value
    if isinstance(value, float):
        if math.isnan(value) or math.isinf(value):
            return None
        if value.is_integer() and abs(value) < 1e21:
            return int(value)
        return value
    if value is UNDEF:
        return None
    return value


_LONE_SURROGATE = re.compile("[\ud800-\udfff]")


def _escape_surrogates(text: str) -> str:
    # JSON.stringify escapes lone surrogates (e.g. an emoji cut in half by String.slice) as \udXXX.
    return _LONE_SURROGATE.sub(lambda m: f"\\u{ord(m.group(0)):04x}", text)


def stringify(value: Any) -> str:
    """JSON.stringify(value) — compact."""
    return _escape_surrogates(json.dumps(jsify(value), ensure_ascii=False, separators=(",", ":")))


def dumps_pretty(value: Any) -> str:
    """JSON.stringify(value, null, 2)."""
    return _escape_surrogates(json.dumps(jsify(value), ensure_ascii=False, indent=2))


def _has_astral(s: str) -> bool:
    return any(ord(c) > 0xFFFF for c in s)


def js_len(s: str) -> int:
    """String.length (UTF-16 code units)."""
    return len(s.encode("utf-16-le", "surrogatepass")) // 2 if _has_astral(s) else len(s)


def js_slice(s: str, start: int, end: int | None = None) -> str:
    """String.prototype.slice on UTF-16 code units (may leave a lone surrogate, as JavaScript does)."""
    if not _has_astral(s):
        return s[start:end]
    units = s.encode("utf-16-le", "surrogatepass")
    a = None if start is None else 2 * start
    b = None if end is None else 2 * end
    return units[a:b].decode("utf-16-le", "surrogatepass")


def js_number(value: Any) -> str:
    """String(number) as JavaScript prints it."""
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, float) and value.is_integer() and abs(value) < 1e21:
        return str(int(value))
    return str(value)


def truthy(value: Any) -> bool:
    """JavaScript truthiness ([] and {} are truthy; 0, '', null, undefined, NaN are not)."""
    if value is None or value is UNDEF or value is False:
        return False
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        return value != 0 and not (isinstance(value, float) and math.isnan(value))
    if isinstance(value, str):
        return value != ""
    return True


def js_or(*values: Any) -> Any:
    """a || b || c."""
    for v in values[:-1]:
        if truthy(v):
            return v
    return values[-1]


def nullish(value: Any, fallback: Any) -> Any:
    """value ?? fallback."""
    return fallback if value is None or value is UNDEF else value


def encode_uri_component(s: str) -> str:
    return quote(s, safe="-_.!~*'()")


def encode_uri(s: str) -> str:
    return quote(s, safe="-_.!~*'();/?:@&=+$,#")


def iso_now() -> str:
    """new Date().toISOString()."""
    return iso(datetime.now(timezone.utc))


def iso(dt: datetime) -> str:
    dt = dt.astimezone(timezone.utc)
    return dt.strftime("%Y-%m-%dT%H:%M:%S.") + f"{dt.microsecond // 1000:03d}Z"


def parse_date(value: Any) -> datetime | None:
    """Date.parse for the ISO-8601 forms the pipeline stores; None where JS would give NaN."""
    if not isinstance(value, str) or not value:
        return None
    s = value.strip()
    try:
        if re.fullmatch(r"\d{4}-\d{2}-\d{2}", s):
            return datetime.fromisoformat(s).replace(tzinfo=timezone.utc)
        dt = datetime.fromisoformat(s.replace("Z", "+00:00"))
        return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
    except ValueError:
        return None
