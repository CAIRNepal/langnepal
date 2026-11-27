from langnepal.issue_to_record import build_record, parse_issue_body
from langnepal.validate import validate_all

# Body exactly as GitHub renders an issue-form submission.
BODY = """### Resource name

Nepal Bhasa Speech Corpus

### Resource type

dataset

### URL

https://example.org/nb-speech

### Languages

new, Nepali

### Description

Read speech recorded from 40 native speakers in Kathmandu Valley.

### Modality

speech

### Tasks

automatic speech recognition, TTS

### License

CC-BY-4.0

### Access

open

### Creators / authors

A. Shakya, B. Maharjan

### Year

2025

### Citation or DOI

https://doi.org/10.1234/abcd.5678

### Data provenance

Speakers recruited via community radio; written consent; recorded at 16 kHz.

### Your relationship to the resource

I am a creator / maintainer

### Declarations

- [X] The information above is accurate to the best of my knowledge.
- [X] I agree that this metadata is published in the Lanepal catalog under CC0."""

ISSUE = {"number": 42, "title": "[Submission]: Nepal Bhasa Speech Corpus", "body": BODY, "html_url": "https://github.com/o/r/issues/42",
         "created_at": "2026-11-01T00:00:00Z", "updated_at": "2026-11-01T00:00:00Z", "user": {"login": "someone"}}


def test_parses_issue_form_body():
    f = parse_issue_body(BODY)
    assert f["resource_name"] == "Nepal Bhasa Speech Corpus"
    assert f["languages"] == "new, Nepali"
    assert "[X]" in f["declarations"]


def test_builds_a_valid_record_with_provenance():
    res = build_record(ISSUE, existing=[])
    assert res["errors"] == []
    assert res["ok"]
    assert res["file"] == "data/submissions/nepal-bhasa-speech-corpus.json"
    rec = res["record"]
    assert rec["languages"] == ["new", "npi"]
    assert rec["doi"] == "10.1234/abcd.5678"
    assert rec["provenance"]["submission"]["submitted_by"] == "someone"
    assert rec["provenance"]["history"][0]["action"] == "submitted"
    assert "community radio" in rec["provenance"]["data_provenance"]


def test_reports_helpful_errors():
    bad = {**ISSUE, "body": BODY.replace("https://example.org/nb-speech", "not a url").replace("new, Nepali", "klingon").replace("- [X] I agree", "- [ ] I agree")}
    res = build_record(bad, existing=[])
    assert not res["ok"]
    assert any("URL" in e for e in res["errors"])
    assert any("klingon" in e for e in res["errors"])
    assert any("Declarations" in e for e in res["errors"])


def test_rejects_duplicate_url_from_another_issue():
    res = build_record(ISSUE, existing=[{"id": "hf:x/y", "url": "https://example.org/nb-speech/"}])
    assert not res["ok"]
    assert "hf:x/y" in res["errors"][0]


def test_repository_data_is_valid():
    assert validate_all() == []
