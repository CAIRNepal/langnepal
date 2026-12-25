"""Assemble the static site and data into dist/.

Inputs:  site/, data/languages.json, data/hf/{datasets,models}.json, data/submissions/*.json, data/curation.json,
         data/enrichment/links.json, data/papers/papers.json, data/relations/*.json, data/releases.json, schema/
Outputs: dist/ (site), dist/data/{catalog,languages,stats,graph,releases,sync-log}.json, knowledge-graph.jsonld,
         dist/data/records/<id>.json, dist/data/catalog.csv, dist/schema/v1/
"""

from __future__ import annotations

import copy
import gzip
import hashlib
import html
import json
import os
import re
import shutil
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

from .jsjson import UNDEF, iso_now, js_len, js_number, js_or, js_slice, nullish, stringify, truthy
from .knowledge_graph import build_knowledge_graph, project_catalog, project_graph, project_languages, project_records, validate_knowledge_graph
from .static_api import write_static_api
from .lib import ROOT, file_id, git_head, git_history, list_json, load_languages, p, read_json, repo_slug, write_json
from .validate import validate_all

DOC_KEYS = ["license", "curators", "collection", "uses", "citation"]


def dist_dir() -> Path:
    return Path(os.environ.get("LANGNEPAL_DIST", p("dist")))


def g(obj: Any, *path: Any) -> Any:
    """Optional chaining (obj?.a?.b): UNDEF where JavaScript yields undefined."""
    cur = obj
    for key in path:
        if cur is None or cur is UNDEF:
            return UNDEF
        if isinstance(cur, dict):
            cur = cur.get(key, UNDEF)
        elif isinstance(cur, list) and isinstance(key, int):
            cur = cur[key] if -len(cur) <= key < len(cur) else UNDEF
        else:
            return UNDEF
    return cur


def norm_url(u: Any) -> str:
    s = (u or "").strip()
    s = re.sub(r"^http:", "https:", s)
    return re.sub(r"/+$", "", s).lower()


def fact(value: Any, source: Any, via: Any) -> dict | None:
    if value is None or value is UNDEF or (isinstance(value, list) and not value) or value == "":
        return None
    return {"value": value, "source": source, "via": via}


def _starts(x: Any, prefix: str) -> bool:
    return isinstance(x, str) and x.startswith(prefix)


# ---------- documentation: license, curators, collection, uses, tasks… with per-fact sources ----------
def attach_enrichment(records: dict[str, dict]) -> None:
    links = read_json(p("data/enrichment/links.json"), {"records": {}})["records"]
    for r in records.values():
        e = links.get(r["id"]) or {}
        card = e.get("card", UNDEF)
        link = e.get("link", UNDEF)
        s = js_or(g(card, "facts", "sections"), {})
        card_url = g(card, "url")

        def sec(k: str) -> dict | None:
            return fact(s[k]["text"], card_url, f"dataset card § {s[k]['heading']}") if truthy(s.get(k)) else None

        if r.get("source") == "community":
            sub = r
        elif truthy(g(r, "provenance", "community")):
            sub = {**r, "provenance": r["provenance"]["community"]}
        else:
            sub = None
        sub_url = g(sub, "provenance", "submission", "issue_url")
        hf = r.get("source") == "huggingface"
        hours = g(card, "facts", "hours")

        doc = {
            "license": js_or(
                fact(r.get("license", UNDEF), g(r, "provenance", "source_url"), "Hugging Face license tag" if hf else "submission form"),
                fact(js_or(g(card, "facts", "license_name"), g(card, "facts", "license")), card_url, "dataset card metadata"),
                fact(g(link, "facts", "license"), g(link, "source"), g(link, "extractor")),
            ),
            "licensing_notes": sec("licensing"),
            "curators": js_or(
                sec("curators"),
                fact(g(sub, "creators"), sub_url, "submission form: creators"),
                fact(g(link, "facts", "creators"), g(link, "source"), g(link, "extractor")),
                fact([r["author"]] if truthy(r.get("author")) else None, r.get("url", UNDEF), "Hub owner (uploader, may differ from curators)"),
            ),
            "curation_rationale": sec("curation_rationale"),
            "collection": js_or(sec("collection"), fact(g(sub, "provenance", "data_provenance"), sub_url, "submission form: data provenance")),
            "source_producers": sec("source_producers"),
            "annotation": sec("annotation"),
            "annotations_creators": fact(g(card, "facts", "annotations_creators"), card_url, "dataset card metadata"),
            "language_creators": fact(g(card, "facts", "language_creators"), card_url, "dataset card metadata"),
            "source_datasets": fact(g(card, "facts", "source_datasets"), card_url, "dataset card metadata"),
            "uses": js_or(sec("uses"), sec("tasks"), fact(sub.get("description", UNDEF) if sub else None, sub_url, "submission form: description")),
            "out_of_scope": sec("out_of_scope"),
            "tasks": fact(r.get("tasks", UNDEF), g(r, "provenance", "source_url"), "Hugging Face task tags" if hf else "submission form"),
            "limitations": sec("limitations"),
            "personal_info": sec("personal_info"),
            "citation": js_or(fact(g(card, "refs", "bibtex"), card_url, "dataset card BibTeX"), sec("citation"), fact(g(sub, "citation"), sub_url, "submission form")),
            "audio_hours": fact(hours["value"], card_url, f"dataset card text: “{hours['snippet']}”") if truthy(hours) else None,
            "card": {"url": card_url, "status": g(card, "status"), "missing": truthy(g(card, "facts", "missing")), "fetched_at": g(card, "fetched_at"), "upstream_sha": g(card, "upstream_sha")} if truthy(card) else None,
            "landing_page": {"url": g(link, "source"), "extractor": g(link, "extractor"), "status": g(link, "status"), "fetched_at": g(link, "fetched_at"), "facts": g(link, "facts")} if truthy(link) else None,
        }
        if hf and not truthy(card):
            doc["card"] = None  # not yet fetched

        def hub_owner_only(k: str) -> bool:
            return k == "curators" and _starts(g(doc[k], "via"), "Hub owner")

        doc["score"] = len([k for k in DOC_KEYS if truthy(doc[k]) and not hub_owner_only(k)])
        doc["missing"] = [k for k in DOC_KEYS if not truthy(doc[k]) or hub_owner_only(k)]
        r["documentation"] = doc
        if not truthy(r.get("license")) and truthy(doc["license"]):
            r["license"] = doc["license"]["value"]


# ---------- papers & relations ----------
def attach_papers(records: dict[str, dict]) -> None:
    papers = read_json(p("data/papers/papers.json"), {"papers": {}})["papers"]
    relations = []
    for f in list_json(p("data/relations")):
        rel_file = f.relative_to(ROOT).as_posix()
        relations += [{**rel, "file": rel_file} for rel in read_json(f).get("relations") or []]
    paper_links: dict[str, list] = {}
    for rel in relations:
        if g(rel, "review", "status") == "rejected":
            continue
        rec = records.get(rel["subject"])
        if not rec:
            continue
        same_as = g(papers.get(rel["object"]), "same_as")
        pid = same_as if truthy(same_as) and truthy(papers.get(same_as)) else rel["object"]
        paper = papers.get(pid) or {"id": pid, "status": "unresolved"}
        rec.setdefault("papers", [])
        if any(x["id"] == pid for x in rec["papers"]):
            continue
        rec["papers"].append({
            "id": pid,
            "title": js_or(paper.get("title"), pid),
            "year": js_or(paper.get("year"), None),
            "authors": (js_or(paper.get("authors"), []))[:8],
            "venue": js_or(paper.get("venue"), None),
            "url": js_or(paper.get("url"), None),
            "pdf": js_or(paper.get("pdf"), paper.get("open_access_pdf"), None),
            "citation_count": nullish(paper.get("citation_count", UNDEF), None),
            "relation": rel.get("predicate", UNDEF),
            "asserted_by": rel.get("asserted_by", UNDEF),
            "confidence": nullish(rel.get("confidence", UNDEF), None),
            "review": js_or(rel.get("review"), {"status": "unreviewed"}),
            "evidence": js_or(rel.get("evidence"), None),
            "relation_file": rel["file"],
        })
        paper_links.setdefault(pid, []).append({"record": rec, "relation": rel})

    # Each resolved paper becomes a catalog item of type "paper".
    for pid, linked in paper_links.items():
        paper = papers.get(pid)
        if not paper or paper.get("status") != "resolved":
            continue
        authors = js_or(paper.get("authors"), [])
        langs: list[str] = []
        for x in linked:
            for code in x["record"]["languages"]:
                if code not in langs:
                    langs.append(code)
        tasks: list[str] = []
        for x in linked:
            for t in js_or(x["record"].get("tasks"), []):
                if t not in tasks:
                    tasks.append(t)
        rid = f"paper:{pid}"
        records[rid] = {
            "id": rid,
            "type": "paper",
            "source": "paper-registry",
            "title": paper.get("title", UNDEF),
            "url": paper.get("url", UNDEF),
            "author": ", ".join(authors[:3]) + (" et al." if len(authors) > 3 else ""),
            "description": js_slice(js_or(paper.get("abstract"), ""), 0, 900),
            "languages": langs,
            "scope": "multilingual" if len(langs) > 10 or all(x["record"].get("scope") == "multilingual" for x in linked) else "focused",
            "tasks": tasks,
            "year": paper.get("year", UNDEF),
            "license": None,
            "paper": paper,
            "linked_records": [{"id": x["record"]["id"], "f": file_id(x["record"]["id"]), "title": x["record"].get("title", UNDEF),
                                "relation": x["relation"].get("predicate", UNDEF), "asserted_by": g(x["relation"], "asserted_by", "type")} for x in linked],
            "provenance": {
                "source": "Paper registry (data/papers/papers.json)",
                "source_url": paper.get("resolved_via", UNDEF),
                "resolved_via": paper.get("resolved_via", UNDEF),
                "fetched_at": paper.get("fetched_at", UNDEF),
                "language_note": "Languages are inherited from the linked datasets, not asserted by the paper.",
                "history": [{"at": paper.get("fetched_at", UNDEF), "action": "resolved", "agent": "langnepal.enrich",
                             "detail": f"metadata from {urlsplit(paper['resolved_via']).hostname}", "ref": paper.get("resolved_via", UNDEF)}],
            },
        }


def record_year(r: dict) -> Any:
    return js_or(r.get("year"), int(r["created_at"][:4]) if truthy(r.get("created_at")) else None)


def gzip_copy(path: Path) -> Path:
    """Write <path>.gz next to path. mtime 0 keeps the bytes identical when the content is (no churn on gh-pages)."""
    out = path.with_name(path.name + ".gz")
    with path.open("rb") as src, out.open("wb") as raw, gzip.GzipFile(filename="", mode="wb", fileobj=raw, mtime=0, compresslevel=6) as gz:
        shutil.copyfileobj(src, gz, 1 << 20)
    return out


def analytics_tags(page: str) -> str:
    """Google Tag Manager, as Google's own snippet at the top of <head>, behind Consent Mode v2 (D-024).

    The consent defaults (all denied, or the visitor's stored choice) are set first, so tags start without storage
    until the visitor accepts in the consent bar (assets/consent.js). Only when site.config.json sets gtm_id, and
    never in pull request previews."""
    gtm = read_json(p("site.config.json"), {}).get("gtm_id")
    if not gtm or os.environ.get("LANGNEPAL_PREVIEW"):
        return page
    if not re.fullmatch(r"GTM-[A-Z0-9]+", gtm):
        raise ValueError(f"site.config.json gtm_id {gtm!r} is not a Google Tag Manager id (GTM-XXXXXXX)")
    tags = (
        "  <!-- Consent Mode v2 defaults: must run before the Google tag (assets/consent.js, D-024) -->\n"
        "  <script>window.dataLayer = window.dataLayer || []; function gtag(){dataLayer.push(arguments);}\n"
        "  gtag('consent', 'default', {analytics_storage: 'denied', ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied'});\n"
        "  try { if (localStorage.getItem('langnepal-consent') === 'granted') gtag('consent', 'update', {analytics_storage: 'granted'}); } catch (e) {}</script>\n"
        "  <!-- Google tag (gtm.js), as given by Google Tag Manager -->\n"
        f'  <script async src="https://www.googletagmanager.com/gtm.js?id={gtm}"></script>\n'
        "  <script>\n    window.dataLayer = window.dataLayer || [];\n    function gtag(){dataLayer.push(arguments);}\n    gtag('js', new Date());\n  </script>\n"
        '  <script src="assets/consent.js"></script>\n'
    )
    return re.sub(r"(<head>\s*<meta charset=[^>]*>\n)", lambda m: m.group(1) + tags, page, count=1)


def custom_domain() -> str | None:
    """site.config.json → domain (e.g. langnepal.org), written to dist/CNAME so a gh-pages deploy keeps it (D-024)."""
    domain = read_json(p("site.config.json"), {}).get("domain")
    if domain and not re.fullmatch(r"[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+", domain):
        raise ValueError(f"site.config.json domain {domain!r} is not a host name")
    return domain or None


def site_url() -> str:
    domain = custom_domain()
    if domain:
        return f"https://{domain}/"
    owner, _, name = repo_slug().partition("/")
    return f"https://{owner.lower()}.github.io/{name}/"


def preview_marks(page: str) -> str:
    """Pull request preview builds (LANGNEPAL_PREVIEW set): keep search engines out and say so on every page (D-022)."""
    label = os.environ.get("LANGNEPAL_PREVIEW")
    if not label:
        return page
    url = os.environ.get("LANGNEPAL_PREVIEW_URL", "")
    text = f"Preview of {html.escape(label)}" + (f' · <a href="{html.escape(url)}" style="color:inherit">view the pull request</a>' if url else "") + " · not the published site"
    banner = f'<div role="note" style="position:sticky;top:0;z-index:9999;background:#e5bd7c;color:#182e3e;font:600 13px/1.4 Inter,system-ui,sans-serif;padding:6px 16px;text-align:center">{text}</div>'
    page = page.replace("</head>", '<meta name="robots" content="noindex, nofollow">\n</head>', 1)
    return re.sub(r"(<body[^>]*>)", lambda m: m.group(1) + banner, page, count=1)


# ---------- data map: knowledge graph of languages, resources, papers, tasks, creators ----------
def build_graph(visible: list[dict], languages: list[dict], per_lang: dict) -> dict:
    nodes: dict[str, dict] = {}
    links: list[dict] = []

    def add_node(n: dict) -> dict:
        return nodes.setdefault(n["id"], n)

    def link(source: str, target: str, kind: str, extra: dict | None = None) -> None:
        links.append({"source": source, "target": target, "kind": kind, **(extra or {})})

    for lang in languages:
        add_node({"id": f"lang:{lang['code']}", "kind": "language", "label": lang["name"], "code": lang["code"],
                  "n": per_lang[lang["code"]]["focused_data"], "total": per_lang[lang["code"]]["total"], "family": lang["family"]})

    by_hf = {r["hf_id"].lower(): r for r in visible if truthy(r.get("hf_id")) and r.get("type") == "dataset"}
    by_model = {r["hf_id"].lower(): r for r in visible if truthy(r.get("hf_id")) and r.get("type") == "model"}
    visible_ids = {v["id"] for v in visible}
    author_count: dict[str, int] = {}
    for r in visible:
        if r.get("type") != "paper" and r.get("scope") == "focused" and truthy(r.get("author")):
            author_count[r["author"]] = author_count.get(r["author"], 0) + 1

    for r in visible:
        rid = r["id"]
        kind = "paper" if r["type"] == "paper" else "model" if r["type"] == "model" else "dataset"
        add_node({"id": rid, "kind": kind, "label": r.get("title", UNDEF), "f": file_id(rid), "scope": r.get("scope", UNDEF),
                  "doc": nullish(g(r, "documentation", "score"), None), "dl": js_or(r.get("downloads"), 0),
                  "year": record_year(r), "license": js_or(r.get("license"), None)})
        for code in r["languages"]:
            link(rid, f"lang:{code}", "in_language")
        if r["type"] == "paper":
            continue
        for t in js_or(r.get("tasks"), []):
            add_node({"id": f"task:{t}", "kind": "task", "label": re.sub(r"[-_]", " ", t)})
            link(rid, f"task:{t}", "for_task")
        if truthy(r.get("author")) and author_count.get(r["author"], 0) >= 2 and r.get("scope") == "focused":
            add_node({"id": f"org:{r['author']}", "kind": "creator", "label": r["author"]})
            link(rid, f"org:{r['author']}", "created_by")
        for pp in js_or(r.get("papers"), []):
            if f"paper:{pp['id']}" in visible_ids:
                link(rid, f"paper:{pp['id']}", "described_in", {"by": js_or(g(pp, "asserted_by", "type"), None), "review": js_or(g(pp, "review", "status"), None)})
        for ds in js_or(r.get("datasets_used"), []):
            d = by_hf.get(str(ds).lower())
            if d:
                link(rid, d["id"], "trained_on")
        for bm in js_or(r.get("base_model"), []):
            m = by_model.get(str(bm).lower())
            if m and m["id"] != rid:
                link(rid, m["id"], "derived_from")
        for src in js_or(g(r, "documentation", "source_datasets", "value"), []):
            parent = by_hf.get(re.sub(r"^extended\|", "", str(src)).lower())
            if parent and parent["id"] != rid:
                link(rid, parent["id"], "derived_from")
    return {"nodes": list(nodes.values()), "links": links, "generated_at": iso_now(),
            "note": "Generated by the LangNepal build from the catalog; edges come from language/task tags, paper relations (data/relations), dataset-card source_datasets, and Hub owners with ≥2 Nepal-focused datasets."}


def _csv_cell(v: Any) -> str:
    if isinstance(v, list):
        s = "; ".join("" if x is None else (js_number(x) if isinstance(x, (int, float)) else str(x)) for x in v)
    elif v is None or v is UNDEF:
        s = ""
    elif isinstance(v, (int, float)):
        s = js_number(v)
    else:
        s = str(v)
    return '"' + s.replace('"', '""') + '"' if re.search(r'[",\n]', s) else s


def main(argv: list[str] | None = None) -> int:
    problems = validate_all()
    if problems:
        print("Validation failed:\n" + "\n".join(f" - {x}" for x in problems))
        return 1

    dist = dist_dir()
    languages = load_languages()
    lang_codes = {lang["code"] for lang in languages}
    hf = read_json(p("data/hf/datasets.json"), {"records": [], "_provenance": {}})
    sync_log = read_json(p("data/hf/sync-log.json"), {"runs": []})
    curation = read_json(p("data/curation.json"), {"rules": []})["rules"]

    records: dict[str, dict] = {}
    for r in hf["records"]:
        if r.get("status") != "removed_upstream":
            records[r["id"]] = copy.deepcopy(r)
    for r in read_json(p("data/hf/models.json"), {"records": []})["records"]:
        if r.get("status") != "removed_upstream":
            records[r["id"]] = copy.deepcopy(r)
    by_url = {norm_url(r.get("url")): r for r in records.values()}

    # Community submissions (with git history as extra provenance evidence).
    for f in list_json(p("data/submissions")):
        sub = read_json(f)
        rel = f.relative_to(ROOT).as_posix()
        sub["provenance"]["git"] = [{**c, "file": rel} for c in git_history(rel)]
        sub["provenance"]["record_file"] = rel
        twin = by_url.get(norm_url(sub.get("url")))
        if twin:
            # Same resource already harvested: enrich instead of duplicating.
            merged = list(twin["languages"])
            for code in sub["languages"]:
                if code not in merged:
                    merged.append(code)
            twin["languages"] = merged
            for k in ["creators", "citation", "doi", "year", "access"]:
                tk = twin.get(k)
                if truthy(sub.get(k)) and not truthy(g(tk, "length") if not isinstance(tk, (list, str)) else len(tk)):
                    twin[k] = sub[k]
            if truthy(sub.get("description")) and js_len(sub["description"]) > js_len(js_or(twin.get("description"), "")):
                twin["community_description"] = sub["description"]
            twin["provenance"]["community"] = sub["provenance"]
            twin["provenance"]["history"] = sorted([*js_or(twin["provenance"].get("history"), []), *sub["provenance"]["history"]], key=lambda h: js_or(h.get("at"), ""))
            twin["also_known_as"] = sub["id"]
            continue
        records[sub["id"]] = sub

    attach_enrichment(records)
    attach_papers(records)

    # Curation rules.
    for rule in curation:
        r = records.get(rule["id"])
        if not r:
            print(f"curation: no record {rule['id']}")
            continue
        entry = {"action": rule["action"], "reason": rule["reason"], "by": rule["by"], "date": rule["date"], "ref": js_or(rule.get("ref"), None)}
        r["provenance"]["curation"] = [*js_or(r["provenance"].get("curation"), []), entry]
        r["provenance"]["history"] = [*js_or(r["provenance"].get("history"), []), {"at": rule["date"], "action": f"curated:{rule['action']}", "agent": rule["by"], "detail": rule["reason"], "ref": rule.get("ref", UNDEF)}]
        if rule["action"] == "hide":
            r["hidden"] = True
        if rule["action"] == "set_languages":
            r["languages"] = rule["languages"]
        if rule["action"] == "add_languages":
            r["languages"] = list(dict.fromkeys([*r["languages"], *rule["languages"]]))
        if rule["action"] == "note":
            r["curator_note"] = rule.get("note", UNDEF)
        if rule["action"] == "feature":
            r["featured"] = True

    visible = [r for r in records.values() if not truthy(r.get("hidden")) and any(code in lang_codes for code in r["languages"])]

    # Statistics
    per_lang = {lang["code"]: {"total": 0, "focused": 0, "focused_data": 0, "focused_models": 0, "community": 0, "papers": 0, "licensed": 0,
                               "documented": 0, "audio": 0, "audio_hours": 0, "types": {}, "tasks": {}, "downloads": 0} for lang in languages}
    tasks: dict[str, int] = {}
    licenses: dict[str, int] = {}
    years: dict[str, int] = {}
    types: dict[str, int] = {}
    for r in visible:
        if not truthy(r.get("scope")):
            r["scope"] = "multilingual" if len(r["languages"]) > 10 else "focused"
        for code in r["languages"]:
            s = per_lang.get(code)
            if not s:
                continue
            s["total"] += 1
            if r["scope"] == "focused" and r["type"] != "paper":
                s["focused"] += 1
                if r["type"] == "model":
                    s["focused_models"] += 1
                else:
                    s["focused_data"] += 1
            if r.get("source") == "community":
                s["community"] += 1
            if r["type"] == "paper":
                s["papers"] += 1
            if r.get("media") == "audio" and r["scope"] == "focused":
                s["audio"] += 1
                s["audio_hours"] += js_or(g(r, "documentation", "audio_hours", "value"), 0)
            else:
                if truthy(r.get("license")):
                    s["licensed"] += 1
                if js_or(g(r, "documentation", "score"), 0) >= 3:
                    s["documented"] += 1
            s["types"][r["type"]] = s["types"].get(r["type"], 0) + 1
            for t in js_or(r.get("tasks"), []):
                s["tasks"][t] = s["tasks"].get(t, 0) + 1
            s["downloads"] += js_or(r.get("downloads"), 0)
        for t in js_or(r.get("tasks"), []):
            tasks[t] = tasks.get(t, 0) + 1
        lic = str(js_or(r.get("license"), "unspecified")).lower()
        licenses[lic] = licenses.get(lic, 0) + 1
        y = record_year(r)
        if truthy(y):
            years[js_number(y)] = years.get(js_number(y), 0) + 1
        types[r["type"]] = types.get(r["type"], 0) + 1

    last_run = sync_log["runs"][-1] if sync_log["runs"] else None
    commit = git_head() or os.environ.get("GITHUB_SHA") or os.environ.get("LANGNEPAL_COMMIT") or UNDEF
    build = {
        "built_at": os.environ.get("LANGNEPAL_BUILT_AT") or iso_now(),
        "commit": commit,
        "repo": repo_slug(),
        "last_hf_sync": {k: last_run.get(k, UNDEF) for k in ["finished_at", "run_url", "active", "created", "updated", "removed_upstream", "queries"]} if last_run else None,
        "counts": {
            "records": len(visible),
            "focused": sum(1 for r in visible if r["scope"] == "focused"),
            "community": sum(1 for r in visible if r.get("source") == "community" or truthy(r["provenance"].get("community"))),
            "languages": len(languages),
            "languages_with_focused_data": sum(1 for s in per_lang.values() if s["focused_data"] > 0),
            "languages_with_focused_models": sum(1 for s in per_lang.values() if s["focused_models"] > 0),
            "papers": sum(1 for r in visible if r["type"] == "paper"),
            "audio": sum(1 for r in visible if r.get("media") == "audio"),
            "with_size": sum(1 for r in visible if truthy(g(r, "volume", "total"))),
            "with_license": sum(1 for r in visible if r["type"] != "paper" and truthy(r.get("license"))),
            "well_documented": sum(1 for r in visible if js_or(g(r, "documentation", "score"), 0) >= 3),
            "no_dataset_card": sum(1 for r in visible if truthy(g(r, "documentation", "card", "missing"))),
            "hidden_by_curation": sum(1 for r in records.values() if truthy(r.get("hidden"))),
        },
    }

    # Write dist
    shutil.rmtree(dist, ignore_errors=True)
    shutil.copytree(p("site"), dist)
    # Content versions keep a cached script from being paired with new styles.
    html_path = dist / "index.html"

    def version(m: re.Match) -> str:
        asset = m.group(1)
        return f"{asset}?v={hashlib.sha256((dist / asset).read_bytes()).hexdigest()[:12]}"

    html_path.write_text(preview_marks(re.sub(r'(assets/[^"?]+\.(?:css|js))(?=")', version, analytics_tags(html_path.read_text(encoding="utf-8")))), encoding="utf-8")
    (dist / "data/records").mkdir(parents=True, exist_ok=True)
    (dist / ".nojekyll").write_text("")
    (dist / "config.js").write_text(f"window.LANEPAL = {stringify({'repo': build['repo'], 'built_at': build['built_at'], 'commit': build['commit'], 'site_url': site_url()})};\n", encoding="utf-8")
    if custom_domain() and not os.environ.get("LANGNEPAL_PREVIEW"):
        (dist / "CNAME").write_text(custom_domain() + "\n")  # without it a gh-pages deploy drops the custom domain

    compact = []
    for r in visible:
        prov = r.get("provenance") or {}
        vol = r.get("volume")
        if truthy(vol):
            if r["scope"] == "multilingual":
                vol_view = {k: {"rows": v.get("rows", UNDEF), "bytes": v.get("bytes", UNDEF)} for k, v in js_or(vol.get("per_language"), {}).items()}
            else:
                vol_view = {code: {"rows": g(vol, "total", "rows"), "bytes": g(vol, "total", "bytes")} for code in r["languages"]}
        else:
            vol_view = None
        compact.append({
            "id": r["id"],
            "f": file_id(r["id"]),
            "type": r["type"],
            "source": r.get("source", UNDEF),
            "title": r.get("title", UNDEF),
            "url": r.get("url", UNDEF),
            "author": js_or(r.get("author"), ", ".join(js_or(r.get("creators"), [])), None),
            "description": js_slice(js_or(r.get("community_description"), r.get("description"), ""), 0, 280),
            "languages": r["languages"],
            "language_count": nullish(r.get("language_count", UNDEF), len(r["languages"])),
            "scope": r["scope"],
            "tasks": js_or(r.get("tasks"), []),
            "modalities": js_or(r.get("modalities"), []),
            "license": js_or(r.get("license"), None),
            "downloads": nullish(r.get("downloads", UNDEF), None),
            "likes": nullish(r.get("likes", UNDEF), None),
            "year": record_year(r),
            "updated": js_or(r.get("last_modified"), g(prov, "review", "merged_at"), g(prov, "submission", "submitted_at"), None),
            "added": js_or(prov.get("first_seen_at"), g(prov, "review", "merged_at"), g(prov, "submission", "submitted_at"), None),
            "featured": truthy(r.get("featured")),
            "community": r.get("source") == "community" or truthy(prov.get("community")),
            "doc": nullish(g(r, "documentation", "score"), None),
            "dm": js_or(g(r, "documentation", "missing"), []),
            "undocumented": truthy(g(r, "documentation", "card", "missing")),
            "papers": len(js_or(r.get("papers"), [])),
            "media": js_or(r.get("media"), "audio" if any(m in ("speech", "audio") for m in js_or(r.get("modalities"), [])) else "text"),
            "rows": js_or(g(r, "volume", "total", "rows"), None),
            "bytes": js_or(g(r, "volume", "total", "bytes"), None),
            # Per-language size: multilingual corpora only via language-specific configs; focused sets use the total.
            "vol": vol_view,
            "hours": nullish(g(r, "documentation", "audio_hours", "value"), None),
        })

    graph_languages = [{**lang, "stats": per_lang[lang["code"]]} for lang in languages]
    data = dist / "data"
    write_json(data / "stats.json", {"build": build, "tasks": tasks, "licenses": licenses, "years": years, "types": types, "per_language": per_lang, "hf_provenance": hf.get("_provenance", UNDEF)})
    release_index = read_json(p("data/releases.json"), {"schema_version": 1, "releases": []})
    release = json.loads(os.environ["LANEPAL_RELEASE"]) if os.environ.get("LANEPAL_RELEASE") else None
    kg = build_knowledge_graph(graph=build_graph(visible, languages, per_lang), records=visible, languages=graph_languages, catalog=compact,
                               build=build, releases=release_index["releases"], release=release)
    graph_errors = validate_knowledge_graph(kg)
    if graph_errors:
        raise RuntimeError("\n".join(graph_errors[:20]))
    write_json(data / "knowledge-graph.jsonld", kg)
    gzip_copy(data / "knowledge-graph.jsonld")  # what GitHub Pages serves: a git branch cannot hold the 129 MB original (D-021)
    for r in project_records(kg):
        write_json(data / "records" / f"{file_id(r['id'])}.json", r)
    catalog_view = project_catalog(kg)
    write_json(data / "catalog.json", {"build": build, "records": catalog_view})
    write_json(data / "languages.json", {"_provenance": read_json(p("data/languages.json"))["_provenance"], "languages": project_languages(kg)})
    write_json(data / "graph.json", project_graph(kg))
    write_static_api(data, build, catalog_view, project_languages(kg), kg_gz=True)
    write_json(data / "releases.json", release_index)
    shutil.copytree(p("schema"), dist / "schema/v1", dirs_exist_ok=True)
    write_json(data / "sync-log.json", {"runs": [{**{k: v for k, v in run.items() if k != "query_log"}, "query_log": run.get("query_log", UNDEF)} for run in sync_log["runs"]]})

    cols = ["id", "type", "source", "title", "url", "languages", "scope", "tasks", "license", "downloads", "likes", "year", "added"]
    lines = [",".join(cols)] + [",".join(_csv_cell(r.get(c)) for c in cols) for r in catalog_view]
    (data / "catalog.csv").write_text("\n".join(lines) + "\n", encoding="utf-8")

    print(f"Built {len(visible)} records for {len(languages)} languages → {dist}", stringify(build["counts"]))
    return 0
