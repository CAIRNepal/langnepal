"""Static data API: files written next to the site so GitHub Pages can serve what a server would.

    dist/data/api.json                index: build info, licenses and the URL of every data file
    dist/data/languages/<code>.json   one language with its resources (same view as `serve`'s /api/languages/{code})

The local API (langnepal/api) uses `language_detail` too, so both give the same answer.
"""

from __future__ import annotations

from pathlib import Path

from .lib import write_json


def language_detail(lang: dict, records: list[dict], limit: int | None = None, multilingual_ids: bool = False) -> dict:
    """One language with its Nepal-focused datasets and models, its papers, and the multilingual resources that cover it."""
    code = lang["code"]
    rows = [r for r in records if code in r.get("languages", [])]
    by_downloads = lambda r: -(r.get("downloads") or 0)  # noqa: E731
    group = lambda pred: sorted([r for r in rows if pred(r)], key=by_downloads)  # noqa: E731
    datasets = group(lambda r: r.get("type") == "dataset" and r.get("scope") == "focused")
    models = group(lambda r: r.get("type") == "model" and r.get("scope") == "focused")
    papers = [r for r in rows if r.get("type") == "paper"]
    multi = group(lambda r: r.get("scope") == "multilingual" and r.get("type") != "paper")
    cut = (lambda xs: xs[:limit]) if limit else (lambda xs: xs)  # noqa: E731
    out = {
        "language": lang,
        "counts": {"datasets": len(datasets), "models": len(models), "papers": len(papers), "in_multilingual": len(multi)},
        "datasets": cut(datasets), "models": cut(models), "papers": cut(papers),
    }
    # Multilingual resources can number in the thousands (e.g. Nepali): list their ids, look them up in catalog.json.
    if multilingual_ids:
        out["in_multilingual_ids"] = [r["id"] for r in cut(multi)]
    else:
        out["in_multilingual"] = cut(multi)
    return out


def write_static_api(data: Path, build: dict, records: list[dict], languages: list[dict], kg_gz: bool) -> None:
    for lang in languages:
        write_json(data / "languages" / f"{lang['code']}.json", language_detail(lang, records, multilingual_ids=True))
    write_json(data / "api.json", {
        "name": "LangNepal static data API",
        "description": "Read-only JSON files, rebuilt with the site. Paths are relative to the site root. "
                       "There is no server-side search: filter catalog.json or catalog.csv, or run `python -m langnepal serve` locally for a query API.",
        "build": {"built_at": build.get("built_at"), "commit": build.get("commit"), "records": len(records),
                  "last_hf_sync": (build.get("last_hf_sync") or {}).get("finished_at")},
        "licenses": {"metadata": "CC0-1.0", "figures": "CC-BY-4.0", "resources": "each resource keeps its own license"},
        "files": {
            "catalog": "data/catalog.json",
            "catalog_csv": "data/catalog.csv",
            "record": "data/records/{file_id}.json",
            "languages": "data/languages.json",
            "language": "data/languages/{code}.json",
            "stats": "data/stats.json",
            "graph": "data/graph.json",
            "knowledge_graph": "data/knowledge-graph.jsonld.gz" if kg_gz else "data/knowledge-graph.jsonld",
            "releases": "data/releases.json",
            "sync_log": "data/sync-log.json",
            "schema": "schema/v1/graph.schema.json",
        },
        "file_id": "The record id with every run of characters outside [A-Za-z0-9._-] replaced by '__' "
                   "(hf:org/name → hf__org__name). catalog.json also gives it per record as `f`.",
        "language_codes": [lang["code"] for lang in languages],
    })
