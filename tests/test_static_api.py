import gzip
import json

from langnepal.build import gzip_copy, preview_marks
from langnepal.static_api import language_detail, write_static_api

RECORDS = [
    {"id": "hf:org/newar-asr", "type": "dataset", "languages": ["new"], "scope": "focused", "downloads": 10},
    {"id": "hfm:org/newar-tts", "type": "model", "languages": ["new"], "scope": "focused", "downloads": 5},
    {"id": "hf:big/web", "type": "dataset", "languages": ["new", "npi"], "scope": "multilingual", "downloads": 1000},
    {"id": "arxiv:2401.00001", "type": "paper", "languages": ["new"], "scope": "focused"},
]
NEW = {"code": "new", "name": "Nepal Bhasa (Newar)"}


def test_language_detail_groups_and_limits():
    d = language_detail(NEW, RECORDS)
    assert d["counts"] == {"datasets": 1, "models": 1, "papers": 1, "in_multilingual": 1}
    assert d["in_multilingual"][0]["id"] == "hf:big/web"
    assert language_detail(NEW, RECORDS, multilingual_ids=True)["in_multilingual_ids"] == ["hf:big/web"]
    assert language_detail({"code": "npi"}, RECORDS, limit=1)["counts"]["in_multilingual"] == 1


def test_write_static_api(tmp_path):
    write_static_api(tmp_path, {"built_at": "2026-12-24T00:00:00Z", "commit": "abc"}, RECORDS, [NEW, {"code": "npi", "name": "Nepali"}], kg_gz=True)
    index = json.loads((tmp_path / "api.json").read_text())
    assert index["files"]["knowledge_graph"] == "data/knowledge-graph.jsonld.gz"
    assert index["build"]["records"] == 4 and index["language_codes"] == ["new", "npi"]
    npi = json.loads((tmp_path / "languages" / "npi.json").read_text())
    assert npi["counts"]["in_multilingual"] == 1 and npi["in_multilingual_ids"] == ["hf:big/web"]


def test_gzip_copy_is_deterministic(tmp_path):
    src = tmp_path / "kg.jsonld"
    src.write_text('{"@graph": []}')
    first = gzip_copy(src).read_bytes()
    assert gzip.decompress(first) == src.read_bytes()
    assert gzip_copy(src).read_bytes() == first  # mtime 0: same bytes, no churn on gh-pages


def test_preview_marks(monkeypatch):
    page = "<html><head><title>x</title></head><body class='a'><main></main></body></html>"
    monkeypatch.delenv("LANGNEPAL_PREVIEW", raising=False)
    assert preview_marks(page) == page
    monkeypatch.setenv("LANGNEPAL_PREVIEW", "pull request #7 at abc1234")
    monkeypatch.setenv("LANGNEPAL_PREVIEW_URL", "https://github.com/o/r/pull/7")
    out = preview_marks(page)
    assert '<meta name="robots" content="noindex, nofollow">' in out
    assert "<body class='a'><div role=\"note\"" in out and "pull request #7 at abc1234" in out and "/pull/7" in out


def test_analytics_tags(monkeypatch):
    import langnepal.build as build

    page = '<html>\n<head>\n  <meta charset="utf-8" />\n  <title>x</title>\n</head><body></body></html>'
    monkeypatch.delenv("LANGNEPAL_PREVIEW", raising=False)
    monkeypatch.setattr(build, "read_json", lambda path, default=None: {"gtm_id": "GTM-ABC123"})
    out = build.analytics_tags(page)
    tag = '<script async src="https://www.googletagmanager.com/gtm.js?id=GTM-ABC123"></script>'
    assert tag in out and "gtag('js', new Date());" in out and 'src="assets/consent.js"' in out
    # Google's snippet sits at the top of <head>, right after the charset, and consent defaults come before it
    assert out.index('<meta charset="utf-8" />') < out.index("gtag('consent', 'default'") < out.index(tag) < out.index("<title>")
    monkeypatch.setenv("LANGNEPAL_PREVIEW", "pull request #7")
    assert build.analytics_tags(page) == page  # previews load no analytics
    monkeypatch.delenv("LANGNEPAL_PREVIEW")
    monkeypatch.setattr(build, "read_json", lambda path, default=None: {})
    assert build.analytics_tags(page) == page
    monkeypatch.setattr(build, "read_json", lambda path, default=None: {"gtm_id": "G-123\"><script>"})
    try:
        build.analytics_tags(page)
        raise AssertionError("bad id accepted")
    except ValueError:
        pass


def test_custom_domain_and_site_url(monkeypatch):
    import langnepal.build as build

    monkeypatch.setattr(build, "read_json", lambda path, default=None: {"repo": "CAIRNepal/langnepal", "domain": "langnepal.org"})
    assert build.custom_domain() == "langnepal.org" and build.site_url() == "https://langnepal.org/"
    monkeypatch.delenv("GITHUB_REPOSITORY", raising=False)
    monkeypatch.setattr(build, "read_json", lambda path, default=None: {"repo": "CAIRNepal/langnepal"})
    monkeypatch.setattr(build, "repo_slug", lambda: "CAIRNepal/langnepal")
    assert build.custom_domain() is None and build.site_url() == "https://cairnepal.github.io/langnepal/"
    monkeypatch.setattr(build, "read_json", lambda path, default=None: {"domain": "https://langnepal.org/"})
    try:
        build.custom_domain()
        raise AssertionError("bad domain accepted")
    except ValueError:
        pass
