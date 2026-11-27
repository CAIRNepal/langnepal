"""Harvest Hugging Face datasets and models for the languages of Nepal.

    python -m langnepal sync              full sync -> data/hf/{datasets,models}.json + data/hf/sync-log.json
    python -m langnepal sync --dry-run    print a summary, write nothing
    python -m langnepal sync --no-models  datasets only

Provenance: every record keeps first_seen_at, the queries that matched it (matched_by), the upstream
sha/lastModified, and an append-only history of created/updated/removed events. Each run is appended to
sync-log.json with the exact API URLs queried.
"""

from __future__ import annotations

import os
import re
import time
from datetime import datetime, timezone
from urllib.parse import urlencode

import httpx

from .jsjson import iso, iso_now, js_len, js_or, js_slice, nullish, stringify
from .lib import MULTILINGUAL_THRESHOLD, load_languages, p, read_json, run_context, write_json

API = "https://huggingface.co/api/datasets"
MODELS_API = "https://huggingface.co/api/models"
SPEECH_TASKS = ["automatic-speech-recognition", "text-to-speech", "audio-classification", "audio-to-audio", "voice-activity-detection", "text-to-audio"]
MODEL_EXPAND = ["sha", "lastModified", "downloads", "likes", "tags", "pipeline_tag", "cardData", "createdAt", "author", "gated", "library_name"]
TOOL = "langnepal.fetch_hf"


def _client() -> httpx.Client:
    headers = {"User-Agent": "lanepal-catalog-sync/1.0", "Accept": "application/json"}
    if os.environ.get("HF_TOKEN"):
        headers["Authorization"] = f"Bearer {os.environ['HF_TOKEN']}"
    return httpx.Client(headers=headers, timeout=60, follow_redirects=True)


def get_json(client: httpx.Client, url: str) -> tuple[list, str | None]:
    for attempt in range(1, 7):
        res = client.get(url)
        if res.status_code == 429 or res.status_code >= 500:
            if attempt > 5:
                raise RuntimeError(f"HF API {res.status_code} for {url}")
            time.sleep(2 * attempt)
            continue
        if res.status_code >= 400:
            raise RuntimeError(f"HF API {res.status_code} for {url}")
        m = re.search(r'<([^>]+)>;\s*rel="next"', res.headers.get("link", ""))
        return res.json(), (m.group(1) if m else None)
    raise RuntimeError(f"HF API retries exhausted for {url}")


def query_all(client: httpx.Client, params: dict, endpoint: str = API) -> dict:
    pairs = [*params.items(), ("limit", "1000")]
    if endpoint == API:
        pairs.append(("full", "true"))
    else:
        pairs += [("expand[]", e) for e in MODEL_EXPAND]
    url = f"{endpoint}?{urlencode(pairs)}"
    items: list = []
    nxt: str | None = url
    pages = 0
    while nxt:
        data, nxt = get_json(client, nxt)
        items += data
        pages += 1
        time.sleep(0.25)
    return {"url": url, "items": items, "pages": pages}


def created_from_object_id(oid: str | None) -> str | None:
    """Mongo ObjectId's first 4 bytes are a unix timestamp; HF list results lack createdAt."""
    if not re.fullmatch(r"[0-9a-f]{24}", oid or ""):
        return None
    return iso(datetime.fromtimestamp(int(oid[:8], 16), tz=timezone.utc))


def tag_values(tags: list[str], prefix: str) -> list[str]:
    return [t[len(prefix):] for t in tags if t.startswith(prefix)]


def clean_text(s: str | None, max_len: int = 700) -> str:
    if not s:
        return ""
    t = re.sub(r"\s+", " ", s)
    t = re.sub(r"See the full description on the dataset page:.*$", "", t, flags=re.I).strip()
    return js_slice(t, 0, max_len - 1).rstrip() + "…" if js_len(t) > max_len else t


def _num(v) -> float:
    """Number(v) || 0."""
    try:
        n = float(v)
    except (TypeError, ValueError):
        return 0
    return n if n == n else 0


def volume_of(card: dict | None, code_map: dict[str, str]) -> dict | None:
    """Size from cardData.dataset_info. Multilingual datasets: only per-language configs are attributed."""
    di = (card or {}).get("dataset_info")
    if not di:
        return None
    configs = di if isinstance(di, list) else [di]
    total = {"rows": 0, "bytes": 0}
    per_lang: dict[str, dict] = {}
    has_audio = False
    for c in configs:
        if not isinstance(c, dict):
            continue
        rows = sum(_num(s.get("num_examples")) for s in (c.get("splits") or []) if isinstance(s, dict))
        bytes_ = _num(c.get("dataset_size")) or _num(c.get("download_size")) or 0
        total["rows"] += rows
        total["bytes"] += bytes_
        if '"audio"' in stringify(c.get("features") or []):
            has_audio = True
        tokens = re.split(r"[^a-z]+", str(c.get("config_name") or "").lower())
        lang = next((code_map[t] for t in tokens if t in code_map), None)
        if lang:
            v = per_lang.setdefault(lang, {"rows": 0, "bytes": 0, "configs": []})
            v["rows"] += rows
            v["bytes"] += bytes_
            v["configs"].append(c.get("config_name"))
    if not total["rows"] and not total["bytes"] and not per_lang:
        return {"hasAudio": has_audio}
    return {"total": total, "per_language": per_lang, "source": "cardData.dataset_info (Hub API)", "hasAudio": has_audio}


def normalize(raw: dict, code_map: dict[str, str]) -> dict:
    tags = raw.get("tags") or []
    card = raw.get("cardData") or {}
    lang_tags = tag_values(tags, "language:")
    nepal_langs = list(dict.fromkeys(code_map[c.lower()] for c in lang_tags if c.lower() in code_map))
    card_license = card.get("license")
    license_ = js_or((tag_values(tags, "license:") or [None])[0], (card_license[0] if card_license else None) if isinstance(card_license, list) else card_license, None)
    vol = volume_of(card, code_map)
    tasks = tag_values(tags, "task_categories:")
    modalities = tag_values(tags, "modality:")
    audio = "audio" in modalities or bool(vol and vol.get("hasAudio")) or any(t in SPEECH_TASKS for t in tasks)
    if audio and "audio" not in modalities:
        modalities.append("audio")
    if vol:
        vol.pop("hasAudio", None)
    rid = raw["id"]
    return {
        "id": f"hf:{rid}",
        "type": "dataset",
        "source": "huggingface",
        "title": js_or(card.get("pretty_name"), rid.split("/")[-1]),
        "hf_id": rid,
        "url": f"https://huggingface.co/datasets/{rid}",
        "author": js_or(raw.get("author"), rid.split("/")[0]),
        "description": clean_text(raw.get("description")),
        "languages": nepal_langs,
        "language_count": len(lang_tags),
        "scope": "multilingual" if len(lang_tags) > MULTILINGUAL_THRESHOLD else "focused",
        "tasks": tasks,
        "task_ids": tag_values(tags, "task_ids:"),
        "modalities": modalities,
        "media": "audio" if audio else "image" if "image" in modalities else "video" if "video" in modalities else "text",
        "volume": vol if vol and vol.get("total") else None,
        "size_category": js_or((tag_values(tags, "size_categories:") or [None])[0], None),
        "license": license_,
        "gated": bool(raw.get("gated")),
        "downloads": nullish(raw.get("downloads"), 0),
        "likes": nullish(raw.get("likes"), 0),
        "created_at": js_or(raw.get("createdAt"), created_from_object_id(raw.get("_id"))),
        "last_modified": js_or(raw.get("lastModified"), None),
        "upstream_sha": js_or(raw.get("sha"), None),
        "arxiv": tag_values(tags, "arxiv:"),
        "doi": js_or((tag_values(tags, "doi:") or [None])[0], None),
    }


def name_has_term(repo_id: str, term: str) -> bool:
    """HF search also matches author names ("raji" -> "rajiv"); require the term as a whole token in the dataset name."""
    name = repo_id.split("/")[-1].lower()
    t = re.sub(r"[^a-z0-9]+", "[-_. ]?", term.lower())
    return re.search(rf"(^|[^a-z]){t}(s|[^a-z]|$)", name) is not None


def _sha7(s: str | None) -> str:
    return s[:7] if s else "undefined"


def _sort_key(record: dict) -> str:
    return record["id"]


def sync_models(client: httpx.Client, languages: list[dict], code_map: dict[str, str], ctx: dict, now: str) -> dict:
    """Models: bare-code tags collide with English words ("new", "the", "sat"), so a model counts for a
    language only when its card's ``language`` field declares that code."""
    previous = {r["id"]: r for r in read_json(p("data/hf/models.json"), {"records": []})["records"]}
    found: dict[str, dict] = {}
    queries = []
    for code in dict.fromkeys(c for lang in languages for c in lang["hf_codes"]):
        q = query_all(client, {"filter": code}, MODELS_API)
        for m in q["items"]:
            e = found.setdefault(m["id"], {"raw": m, "matched_by": {}})
            e["matched_by"][f"model-tag:{code}"] = True
        queries.append({"kind": "model-language-tag", "value": code, "url": q["url"], "pages": q["pages"], "results": len(q["items"])})
        print(f"model {code.ljust(4)} {len(q['items'])}")
    records = []
    counts = {"created": 0, "updated": 0, "unchanged": 0, "removed_upstream": 0}
    for e in found.values():
        raw, matched_by = e["raw"], e["matched_by"]
        card = raw.get("cardData") or {}
        lang_field = card.get("language") or []
        declared = [str(c).lower() for c in (lang_field if isinstance(lang_field, list) else [lang_field])]
        langs = list(dict.fromkeys(code_map[c] for c in (m.split(":")[1] for m in matched_by) if c in declared and c in code_map))
        if not langs:
            continue
        lang_count = len(declared) or len(langs)
        rid = f"hfm:{raw['id']}"
        prev = previous.get(rid)
        history = list(((prev or {}).get("provenance") or {}).get("history") or [])
        if not prev:
            history.append({"at": now, "action": "created", "agent": "hf-sync", "detail": f"first harvested (upstream sha {_sha7(raw.get('sha'))})", "run_url": ctx["run_url"]})
            counts["created"] += 1
        elif prev.get("upstream_sha") != raw.get("sha"):
            history.append({"at": now, "action": "updated", "agent": "hf-sync", "detail": f"upstream sha {_sha7(prev.get('upstream_sha'))} → {_sha7(raw.get('sha'))}", "run_url": ctx["run_url"]})
            counts["updated"] += 1
        else:
            counts["unchanged"] += 1
        tags = raw.get("tags") or []
        pipeline = raw.get("pipeline_tag") or None
        listify = lambda v: v if isinstance(v, list) else ([] if v in (None, "") else [v])  # noqa: E731 - [].concat(v || [])
        records.append({
            "id": rid,
            "type": "model",
            "source": "huggingface",
            "title": raw["id"].split("/")[-1],
            "hf_id": raw["id"],
            "url": f"https://huggingface.co/{raw['id']}",
            "author": js_or(raw.get("author"), raw["id"].split("/")[0]),
            "description": "",
            "languages": langs,
            "language_count": lang_count,
            "scope": "multilingual" if lang_count > MULTILINGUAL_THRESHOLD else "focused",
            "tasks": [pipeline] if pipeline else [],
            "modalities": [],
            "media": "audio" if pipeline in SPEECH_TASKS else "text",
            "library": js_or(raw.get("library_name"), None),
            "base_model": listify(card.get("base_model")),
            "datasets_used": listify(card.get("datasets")),
            "license": js_or((tag_values(tags, "license:") or [None])[0], card.get("license"), None),
            "gated": bool(raw.get("gated")),
            "downloads": nullish(raw.get("downloads"), 0),
            "likes": nullish(raw.get("likes"), 0),
            "created_at": js_or(raw.get("createdAt"), created_from_object_id(raw.get("_id"))),
            "last_modified": js_or(raw.get("lastModified"), None),
            "upstream_sha": js_or(raw.get("sha"), None),
            "arxiv": tag_values(tags, "arxiv:"),
            "doi": js_or((tag_values(tags, "doi:") or [None])[0], None),
            "status": "active",
            "provenance": {
                "source": "Hugging Face Hub API (models)",
                "source_url": f"https://huggingface.co/{raw['id']}",
                "api_endpoint": MODELS_API,
                "matched_by": sorted(matched_by),
                "language_rule": "Matched by bare language tag, accepted only when the model card language field declares the same code.",
                "first_seen_at": js_or(((prev or {}).get("provenance") or {}).get("first_seen_at"), now),
                "last_verified_at": now,
                "upstream_sha": js_or(raw.get("sha"), None),
                "upstream_last_modified": js_or(raw.get("lastModified"), None),
                "generated_by": {"tool": TOOL, **ctx},
                "history": history[-50:],
            },
        })
    kept = {r["id"] for r in records}
    for rid, prev in previous.items():
        if rid in kept:
            continue
        history = list((prev.get("provenance") or {}).get("history") or [])
        if prev.get("status") != "removed_upstream":
            history.append({"at": now, "action": "removed_upstream", "agent": "hf-sync", "detail": "no longer returned by the Hub API", "run_url": ctx["run_url"]})
            counts["removed_upstream"] += 1
        records.append({**prev, "status": "removed_upstream", "provenance": {**(prev.get("provenance") or {}), "history": history}})
    records.sort(key=_sort_key)
    return {"records": records, "queries": queries, "counts": counts}


def main(argv: list[str]) -> int:
    dry = "--dry-run" in argv
    skip_models = "--no-models" in argv
    languages = load_languages()
    code_map = {c.lower(): lang["code"] for lang in languages for c in lang["hf_codes"]}
    previous = {r["id"]: r for r in read_json(p("data/hf/datasets.json"), {"records": []})["records"]}
    started_at = iso_now()
    ctx = run_context()
    found: dict[str, dict] = {}
    queries: list[dict] = []

    def add(raw: dict, how: str) -> None:
        if raw.get("private") or raw.get("disabled"):
            return
        e = found.setdefault(raw["id"], {"raw": raw, "matched_by": {}})  # dict: insertion-ordered like a JS Set
        e["matched_by"][how] = True

    with _client() as client:
        for code in dict.fromkeys(c for lang in languages for c in lang["hf_codes"]):
            q = query_all(client, {"filter": f"language:{code}"})
            for r in q["items"]:
                add(r, f"tag:language:{code}")
            queries.append({"kind": "language-tag", "value": code, "url": q["url"], "pages": q["pages"], "results": len(q["items"])})
            print(f"language:{code.ljust(4)} {len(q['items'])}")

        for lang in languages:
            for term in lang.get("search_terms") or []:
                q = query_all(client, {"search": term})
                kept = 0
                for r in q["items"]:
                    if not name_has_term(r["id"], term):
                        continue
                    add(r, f"search:{term}=>{lang['code']}")
                    kept += 1
                queries.append({"kind": "search", "value": term, "language": lang["code"], "url": q["url"], "pages": q["pages"], "results": len(q["items"]), "kept": kept})
                print(f"search:{term.ljust(22)} {len(q['items'])} (kept {kept})")

        now = iso_now()
        records: list[dict] = []
        counts = {"created": 0, "updated": 0, "unchanged": 0, "removed_upstream": 0}
        for e in found.values():
            rec = normalize(e["raw"], code_map)
            # Search-only matches have no Nepal language tag: attribute via the search term.
            for m in e["matched_by"]:
                via = re.match(r"^search:.*=>(\w+)$", m)
                if via and via.group(1) not in rec["languages"]:
                    rec["languages"].append(via.group(1))
                    rec["inferred_languages"] = [*rec.get("inferred_languages", []), via.group(1)]
            if not rec["languages"]:
                continue
            prev = previous.get(rec["id"])
            history = list(((prev or {}).get("provenance") or {}).get("history") or [])
            if not prev:
                history.append({"at": now, "action": "created", "agent": "hf-sync", "detail": f"first harvested (upstream sha {_sha7(rec['upstream_sha'])})", "run_url": ctx["run_url"]})
                counts["created"] += 1
            elif prev.get("upstream_sha") != rec["upstream_sha"] or prev.get("status") == "removed_upstream":
                action = "restored_upstream" if prev.get("status") == "removed_upstream" else "updated"
                history.append({"at": now, "action": action, "agent": "hf-sync", "detail": f"upstream sha {_sha7(prev.get('upstream_sha'))} → {_sha7(rec['upstream_sha'])}", "run_url": ctx["run_url"]})
                counts["updated"] += 1
            else:
                counts["unchanged"] += 1
            rec["status"] = "active"
            rec["provenance"] = {
                "source": "Hugging Face Hub API",
                "source_url": rec["url"],
                "api_endpoint": API,
                "matched_by": sorted(e["matched_by"]),
                "first_seen_at": js_or(((prev or {}).get("provenance") or {}).get("first_seen_at"), now),
                "last_verified_at": now,
                "upstream_sha": rec["upstream_sha"],
                "upstream_last_modified": rec["last_modified"],
                "generated_by": {"tool": TOOL, **ctx},
                "metadata_license_note": "Metadata as published by the dataset authors on the Hugging Face Hub; the dataset license applies to the data itself.",
                "history": history[-50:],
            }
            records.append(rec)

        kept_ids = {r["id"] for r in records}
        for rid, prev in previous.items():
            if rid in kept_ids:
                continue
            history = list((prev.get("provenance") or {}).get("history") or [])
            if prev.get("status") != "removed_upstream":
                history.append({"at": now, "action": "removed_upstream", "agent": "hf-sync",
                                "detail": "no longer returned by the Hub API (deleted, renamed, made private, or language tag removed)", "run_url": ctx["run_url"]})
                counts["removed_upstream"] += 1
            records.append({**prev, "status": "removed_upstream", "provenance": {**(prev.get("provenance") or {}), "history": history}})
        records.sort(key=_sort_key)

        summary = {"started_at": started_at, "finished_at": iso_now(), **ctx, "queries": len(queries), "total_records": len(records),
                   "active": sum(1 for r in records if r["status"] == "active"), **counts}
        models = None if skip_models else sync_models(client, languages, code_map, ctx, now)
    if models:
        summary["models"] = {"total": len(models["records"]), **models["counts"]}
        queries += models["queries"]
    print(stringify(summary))
    if dry:
        return 0
    if models:
        write_json(p("data/hf/models.json"), {
            "_provenance": {"description": "Models harvested from the Hugging Face Hub for languages in data/languages.json.", "generated_by": TOOL,
                            "generated_at": now, "api": MODELS_API, "scope_rule": f'scope = "multilingual" when the model card declares more than {MULTILINGUAL_THRESHOLD} languages.'},
            "records": models["records"],
        })
    write_json(p("data/hf/datasets.json"), {
        "_provenance": {
            "description": "Datasets harvested from the Hugging Face Hub for languages listed in data/languages.json.",
            "generated_by": TOOL,
            "generated_at": now,
            "api": API,
            "method": "Union of language-tag filters (hf_codes) and name searches (search_terms); see data/hf/sync-log.json for exact queries.",
            "scope_rule": f'scope = "multilingual" when a dataset tags more than {MULTILINGUAL_THRESHOLD} languages, else "focused".',
        },
        "records": records,
    })
    log = read_json(p("data/hf/sync-log.json"), {"runs": []})
    log["runs"].append({**summary, "query_log": queries})
    log["runs"] = log["runs"][-100:]
    write_json(p("data/hf/sync-log.json"), log)
    return 0


def summary_main(argv: list[str]) -> int:
    """One-line summary of the last sync run (used in the sync commit message)."""
    r = read_json(p("data/hf/sync-log.json"))["runs"][-1]
    print(f"{r['active']} active, +{r['created']} new, {r['updated']} updated, {r['removed_upstream']} removed upstream")
    return 0
