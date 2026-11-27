"""The JSON helpers must reproduce JavaScript output exactly, or graph identifiers would change."""

from langnepal.jsjson import UNDEF, encode_uri_component, iso, js_len, js_or, js_slice, parse_date, stringify, truthy


def test_integer_keys_first_and_integral_floats():
    assert stringify({"b": 1, "2024": 2, "a": 3.0, "2023": 0.5}) == '{"2023":0.5,"2024":2,"b":1,"a":3}'


def test_undefined_is_dropped_from_objects_and_null_in_arrays():
    assert stringify({"a": UNDEF, "b": [UNDEF, 1]}) == '{"b":[null,1]}'


def test_utf16_length_and_slice_match_javascript():
    s = "ab😀cd"
    assert js_len(s) == 6
    assert stringify(js_slice(s, 0, 3)) == '"ab\\ud83d"'
    assert js_slice("plain", 0, 3) == "pla"


def test_truthiness_and_or():
    assert truthy([]) and truthy({}) and not truthy("") and not truthy(0) and not truthy(None) and not truthy(UNDEF)
    assert js_or([], "x") == [] and js_or("", None) is None


def test_uri_and_dates():
    assert encode_uri_component("hf:org/name (v1)!") == "hf%3Aorg%2Fname%20(v1)!"
    assert iso(parse_date("2026-11-01T00:00:00Z")) == "2026-11-01T00:00:00.000Z"
    assert parse_date("not a date") is None
