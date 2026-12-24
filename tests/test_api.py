import json

import pytest

pytest.importorskip("fastapi", reason='local API: install with ".[local]"')
from fastapi.testclient import TestClient  # noqa: E402

from langnepal.api.app import create_app  # noqa: E402

RECORDS = [
    {"id": "hf:org/newar-asr", "f": "hf__org__newar-asr", "type": "dataset", "source": "huggingface", "title": "Newar ASR", "author": "org",
     "description": "Speech corpus", "languages": ["new"], "scope": "focused", "tasks": ["automatic-speech-recognition"], "license": "cc-by-4.0",
     "downloads": 10, "doc": 4, "media": "audio", "updated": "2026-11-01"},
    {"id": "hf:big/web", "f": "hf__big__web", "type": "dataset", "source": "huggingface", "title": "Big web corpus", "author": "big",
     "description": "Many languages", "languages": ["new", "npi"], "scope": "multilingual", "tasks": ["text-generation"], "license": None,
     "downloads": 1000, "doc": 1, "media": "text", "updated": "2025-01-01"},
]


@pytest.fixture()
def client(tmp_path):
    data = tmp_path / "data"
    (data / "records").mkdir(parents=True)
    (tmp_path / "index.html").write_text("<!doctype html><title>LangNepal</title>")
    (data / "catalog.json").write_text(json.dumps({"build": {"built_at": "2026-11-27T00:00:00.000Z", "commit": "abc"}, "records": RECORDS}))
    (data / "languages.json").write_text(json.dumps({"_provenance": {}, "languages": [{"code": "new", "name": "Nepal Bhasa (Newar)", "family": "Sino-Tibetan"},
                                                                                        {"code": "npi", "name": "Nepali", "family": "Indo-European"}]}))
    (data / "stats.json").write_text(json.dumps({"tasks": {}}))
    (data / "graph.json").write_text(json.dumps({"nodes": [], "links": []}))
    (data / "records" / "hf__org__newar-asr.json").write_text(json.dumps({**RECORDS[0], "provenance": {"source": "Hugging Face Hub API"}}))
    return TestClient(create_app(tmp_path))


def test_health_and_site(client):
    assert client.get("/api/health").json()["records"] == 2
    page = client.get("/")
    assert page.status_code == 200 and "LangNepal" in page.text
    assert client.get("/data/catalog.json").status_code == 200


def test_catalog_filters_search_and_paging(client):
    assert client.get("/api/catalog").json()["total"] == 2
    focused = client.get("/api/catalog", params={"scope": "focused"}).json()
    assert [r["id"] for r in focused["results"]] == ["hf:org/newar-asr"]
    assert client.get("/api/catalog", params={"q": "newar speech"}).json()["total"] == 1
    assert client.get("/api/catalog", params={"q": "nepali"}).json()["results"][0]["id"] == "hf:big/web"  # matches language names
    assert client.get("/api/catalog", params={"license": "unknown"}).json()["total"] == 1
    assert client.get("/api/catalog", params={"doc": "3"}).json()["total"] == 1
    page = client.get("/api/catalog", params={"limit": 1, "offset": 1, "facets": True}).json()
    assert len(page["results"]) == 1 and page["facets"]["language"][0] == {"value": "new", "count": 2}
    assert client.get("/api/catalog", params={"limit": 999}).status_code == 422


def test_records_languages_and_errors(client):
    assert client.get("/api/records/hf:org/newar-asr").json()["provenance"]["source"] == "Hugging Face Hub API"
    assert client.get("/api/records/hf:nope").status_code == 404
    lang = client.get("/api/languages/new").json()
    assert lang["counts"] == {"datasets": 1, "models": 0, "papers": 0, "in_multilingual": 1}
    assert client.get("/api/languages", params={"family": "Indo-European"}).json()["count"] == 1
    assert client.get("/api/languages/xx").status_code == 404
    assert client.get("/api/unknown").status_code == 404
    assert client.get("/api/openapi.json").json()["info"]["title"] == "LangNepal API"
