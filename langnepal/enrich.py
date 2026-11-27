"""Enrich records with information read from their links, and resolve referenced papers.

    python -m langnepal enrich              everything (cached; only refetches what changed)
    python -m langnepal enrich --links      landing pages of community records (GitHub, Zenodo, DOI, HTML meta)
    python -m langnepal enrich --cards      Hugging Face dataset cards (README.md pinned to upstream sha)
    python -m langnepal enrich --papers     resolve arXiv / DOI references to paper metadata
    options: --limit N  --force  --audio-only

Writes data/enrichment/links.json, data/papers/papers.json and data/relations/auto-upstream.json.
Every extracted fact records where it came from (url, http status, fetched_at, upstream sha, extractor).
"""

from __future__ import annotations

import math
import os
import re
import time
from urllib.parse import unquote, urlsplit

import httpx

from .jsjson import iso_now, js_len, js_or, js_slice, truthy
from .lib import list_json, p, read_json, run_context, write_json

UA = {"User-Agent": "lanepal-catalog-enrich/1.0 (+https://github.com)"}
TOOL = "langnepal.enrich"


def get(client: httpx.Client, url: str, *, accept: str = "*/*", as_json: bool = False) -> dict:
    for attempt in range(1, 5):
        try:
            res = client.get(url, headers={**UA, "Accept": accept})
            if res.status_code == 429 or res.status_code >= 500:
                time.sleep(1.5 * attempt)
                continue
            body = None
            if res.is_success:
                body = res.json() if as_json else res.text
            return {"status": res.status_code, "final_url": str(res.url), "body": body}
        except (httpx.HTTPError, ValueError) as e:
            if attempt == 4:
                return {"status": 0, "final_url": url, "body": None, "error": str(e)}
            time.sleep(attempt)
    return {"status": 429, "final_url": url, "body": None}


# ---------- reference extraction from free text / HTML ----------
RX = {
    "arxiv": re.compile(r"arxiv\.org/(?:abs|pdf)/(\d{4}\.\d{4,5})(?:v\d+)?", re.I),
    "arxivTag": re.compile(r"\barXiv:\s?(\d{4}\.\d{4,5})", re.I),
    "doi": re.compile(r"\b(10\.\d{4,9}/[^\s\"'<>)\]}]+[^\s\"'<>)\]}.,;])"),
    "acl": re.compile(r"aclanthology\.org/([0-9]{4}\.[a-z0-9-]+\.[0-9]+|[A-Z]\d{2}-\d{4})", re.I),
    "github": re.compile(r"github\.com/([A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+)"),
    "zenodo": re.compile(r"zenodo\.org/(?:records?|doi/10\.5281/zenodo\.)/?(\d+)"),
}


def uniq(items: list) -> list:
    return list(dict.fromkeys(items))


def extract_refs(text: str | None) -> dict:
    if not text:
        return {}
    allm = lambda rx: uniq(m.group(1) for m in rx.finditer(text))  # noqa: E731
    bib = re.search(r"```(?:bibtex|bib)?\s*\n(@\w+\{[\s\S]*?\n\})\s*```", text, re.I)
    return {
        "arxiv": uniq([*allm(RX["arxiv"]), *allm(RX["arxivTag"])]),
        "doi": [re.sub(r"\.(pdf|html)$", "", d, flags=re.I) for d in allm(RX["doi"])],
        "acl": allm(RX["acl"]),
        "github": [g for g in (re.sub(r"\.git$", "", r) for r in allm(RX["github"])) if not re.match(r"^(huggingface|features|orgs|topics)/", g, re.I)],
        "zenodo": allm(RX["zenodo"]),
        "bibtex": bib.group(1) if bib else None,
    }


def html_meta(html: str) -> dict:
    meta: dict[str, list[str]] = {}
    for m in re.finditer(r"<meta\s+[^>]*?(?:name|property)=[\"']([^\"']+)[\"'][^>]*?content=[\"']([^\"']*)[\"'][^>]*>", html, re.I):
        meta.setdefault(m.group(1).lower(), []).append(m.group(2))
    for m in re.finditer(r"<meta\s+[^>]*?content=[\"']([^\"']*)[\"'][^>]*?(?:name|property)=[\"']([^\"']+)[\"'][^>]*>", html, re.I):
        meta.setdefault(m.group(2).lower(), []).append(m.group(1))
    one = lambda k: js_or((meta.get(k) or [None])[0], None)  # noqa: E731
    title_tag = re.search(r"<title[^>]*>([^<]*)</title>", html, re.I)
    lic = re.search(r"<link[^>]+rel=[\"']license[\"'][^>]+href=[\"']([^\"']+)", html, re.I)
    return {
        "title": js_or(one("citation_title"), one("og:title"), title_tag.group(1).strip() if title_tag else None, None),
        "description": js_or(one("description"), one("og:description"), None),
        "authors": meta.get("citation_author") or [],
        "published": js_or(one("citation_publication_date"), one("citation_date"), one("article:published_time")),
        "doi": js_or(one("citation_doi"), one("dc.identifier")),
        "pdf": one("citation_pdf_url"),
        "venue": js_or(one("citation_conference_title"), one("citation_journal_title")),
        "license": lic.group(1) if lic else None,
    }


def _drop_none(d: dict) -> dict:
    """Object literal built from optional fields: JavaScript omits undefined members."""
    return {k: v for k, v in d.items() if v is not None}


# ---------- link enrichment ----------
def enrich_link(client: httpx.Client, rec: dict) -> dict:
    u = urlsplit(rec["url"])
    out: dict = {"url": rec["url"], "fetched_at": iso_now(), "extractor": None, "facts": {}, "refs": {}}
    if u.hostname == "github.com":
        repo = "/".join([x for x in u.path.split("/") if x][:2])
        r = get(client, f"https://api.github.com/repos/{repo}", as_json=True, accept="application/vnd.github+json")
        out.update({"extractor": "github-api", "status": r["status"], "source": f"https://api.github.com/repos/{repo}"})
        b = r["body"]
        if b:
            out["facts"] = _drop_none({"title": b.get("full_name"), "description": b.get("description"), "license": (b.get("license") or {}).get("spdx_id"),
                                       "stars": b.get("stargazers_count"), "last_push": b.get("pushed_at"), "created": b.get("created_at"),
                                       "homepage": b.get("homepage"), "topics": b.get("topics"), "archived": b.get("archived")})
        readme = get(client, f"https://raw.githubusercontent.com/{repo}/HEAD/README.md")
        if readme["body"]:
            out["refs"] = extract_refs(readme["body"])
        return out
    zen = re.search(r"zenodo\.org/records?/(\d+)", rec["url"])
    if zen:
        api = f"https://zenodo.org/api/records/{zen.group(1)}"
        r = get(client, api, as_json=True)
        out.update({"extractor": "zenodo-api", "status": r["status"], "source": api})
        if r["body"]:
            m = r["body"].get("metadata") or {}
            out["facts"] = _drop_none({"title": m.get("title"), "doi": r["body"].get("doi"), "license": (m.get("license") or {}).get("id"),
                                       "published": m.get("publication_date"), "creators": [c.get("name") for c in m.get("creators") or []],
                                       "version": m.get("version"), "resource_type": (m.get("resource_type") or {}).get("type")})
            out["refs"] = extract_refs(m.get("description") or "")
        return out
    if u.hostname in ("doi.org", "dx.doi.org"):
        out["extractor"] = "doi-csl"
        out["refs"] = {"doi": [unquote(u.path[1:])]}
        return out
    r = get(client, rec["url"], accept="text/html,application/xhtml+xml")
    out.update({"extractor": "html-meta", "status": r["status"], "source": r["final_url"]})
    if isinstance(r["body"], str) and r["body"]:
        head = js_slice(r["body"], 0, 400000)
        out["facts"] = html_meta(head)
        out["refs"] = extract_refs(head)
        if out["facts"].get("doi"):
            out["refs"]["doi"] = uniq([out["facts"]["doi"], *(out["refs"].get("doi") or [])])
    return out


def list_field(fm: str, k: str) -> list[str]:
    block = re.search(rf"^{k}:\n((?:\s*-\s*.+\n?)+)", fm, re.M)
    if block:
        return [s for s in (re.sub(r"^\s*-\s*", "", x).strip() for x in block.group(1).split("\n")) if s]
    inline = re.search(rf"^{k}:\s*(.+)$", fm, re.M)
    if not inline:
        return []
    return [s.strip() for s in re.sub(r"[\[\]'\"]", "", inline.group(1)).split(",") if s.strip()]


def stated_hours(md: str) -> dict | None:
    """"59 hours of speech", "~120 hrs of audio" near audio/speech words. Keeps the snippet as evidence."""
    text = re.sub(r"^---\n[\s\S]*?\n---", "", md, count=1)
    hits = []
    rx = re.compile(r"(?:~|≈|about |approximately |over |more than )?(\d{1,3}(?:,\d{3})*(?:\.\d+)?|\d+(?:\.\d+)?)\s*\+?\s*-?\s*(hours?|hrs?)\b", re.I)
    for m in rx.finditer(text):
        v = float(m.group(1).replace(",", ""))
        if not v or v > 200000:
            continue
        ctx = re.sub(r"\s+", " ", text[max(0, m.start() - 80): m.start() + len(m.group(0)) + 80])
        if not re.search(r"audio|speech|record|transcri|spoken|utteran|corpus|dataset|data", ctx, re.I):
            continue
        if re.search(r"per (speaker|day|week)|minutes? per|training (took|time)|gpu|epoch", ctx, re.I):
            continue
        hits.append({"value": int(v) if v.is_integer() else v, "snippet": ctx.strip()})
    if not hits:
        return None
    hits.sort(key=lambda h: -h["value"])
    return {"value": hits[0]["value"], "snippet": hits[0]["snippet"], "mentions": len(hits)}


# Standard HF dataset-card sections -> the facts curators and users care about most.
SECTION_MAP = {
    "curators": [r"dataset curators?", r"curated by", r"maintainers?", r"^authors?$", r"dataset card authors?"],
    "curation_rationale": [r"curation rationale", r"motivation"],
    "collection": [r"data collection", r"initial data collection", r"source data", r"collection and processing", r"data sources?", r"methodology", r"how (was|is) .* (collected|created)"],
    "source_producers": [r"source (language|data) producers"],
    "annotation": [r"annotation process", r"^annotations?$", r"who are the annotators", r"annotation"],
    "uses": [r"direct use", r"^uses?$", r"intended uses?", r"use cases?", r"applications?"],
    "out_of_scope": [r"out-of-scope"],
    "tasks": [r"supported tasks", r"tasks? and leaderboards"],
    "limitations": [r"bias, risks", r"limitations", r"discussion of biases", r"known limitations"],
    "personal_info": [r"personal and sensitive", r"privacy"],
    "licensing": [r"licensing information", r"^licen[sc]e"],
    "citation": [r"citation"],
}
PLACEHOLDER = re.compile(r"\[more information needed\]|\[needs more information\]|^\s*$", re.I)


def card_sections(md: str) -> dict:
    body = re.sub(r"^---\n[\s\S]*?\n---\n?", "", md, count=1)
    body = re.sub(r"<!--[\s\S]*?-->", "", body)
    found: dict[str, dict] = {}
    for part in re.split(r"\n(?=#{1,4}\s)", body):
        h = re.match(r"^#{1,4}\s+(.+)", part)
        head = re.sub(r"[*_`#]", "", h.group(1)).strip() if h else ""
        if not head:
            continue
        text = re.sub(r"^#{1,4}\s+.+\n?", "", part, count=1).strip()
        if PLACEHOLDER.search(text) or js_len(text) < 15:
            continue
        text = re.sub(r"!\[[^\]]*\]\([^)]*\)", "", text)
        text = re.sub(r"<[^>]+>", "", text)
        text = re.sub(r"\n{3,}", "\n\n", text).strip()
        for key, pats in SECTION_MAP.items():
            if key in found:
                continue
            if any(re.search(pat, head, re.I) for pat in pats):
                found[key] = {"heading": head, "text": js_slice(text, 0, 1499) + "…" if js_len(text) > 1500 else text}
                break
    return {"sections": found}


def enrich_card(client: httpx.Client, rec: dict) -> dict:
    ref = rec.get("upstream_sha") or "main"
    url = f"https://huggingface.co/datasets/{rec['hf_id']}/raw/{ref}/README.md"
    r = get(client, url)
    out = {"url": url, "fetched_at": iso_now(), "extractor": "hf-dataset-card", "status": r["status"], "upstream_sha": rec.get("upstream_sha"),
           "facts": {"missing": r["status"] == 404}, "refs": {}}
    body = r["body"]
    if body:
        out["refs"] = extract_refs(body)
        fm_m = re.match(r"^---\n([\s\S]*?)\n---", body)
        fm = fm_m.group(1) if fm_m else ""

        def field(k: str) -> str | None:
            m = re.search(rf"^{k}:\s*(.+)$", fm, re.M)
            return m.group(1).strip() or None if m else None

        def block_list(k: str) -> list[str]:
            items: list[str] = []
            for m in re.finditer(rf"^{k}:\n((?:\s*-\s*.+\n?)+)", fm, re.M):
                items += [s for s in (re.sub(r"^\s*-\s*", "", x).strip() for x in m.group(1).split("\n")) if s]
            return items

        out["facts"] = {
            "pretty_name": field("pretty_name"),
            "source_datasets": block_list("source_datasets"),
            "annotations_creators": block_list("annotations_creators"),
            "language_creators": list_field(fm, "language_creators"),
            "multilinguality": list_field(fm, "multilinguality"),
            "license": field("license"),
            "license_name": field("license_name"),
            "license_link": field("license_link"),
            "card_length": js_len(body),
            "has_citation": bool(out["refs"].get("bibtex")) or bool(re.search(r"citation", body, re.I)),
            **card_sections(body),
            "hours": stated_hours(body),
        }
    return out


# ---------- paper resolution ----------
def parse_arxiv_atom(xml: str) -> dict:
    entries = {}
    for e in xml.split("<entry>")[1:]:
        def tag(t: str) -> str | None:
            m = re.search(rf"<{t}[^>]*>([\s\S]*?)</{t}>", e)
            return (re.sub(r"\s+", " ", m.group(1)).strip() or None) if m else None

        idm = re.search(r"arxiv\.org/abs/(\d{4}\.\d{4,5})", tag("id") or "")
        if not idm:
            continue
        aid = idm.group(1)
        published = tag("published")
        year = (published or "")[:4]
        entries[aid] = {
            "title": tag("title"),
            "abstract": tag("summary"),
            "authors": [m.group(1).strip() for m in re.finditer(r"<author>\s*<name>([^<]+)</name>", e)],
            "published": published,
            "year": int(year) if year.isdigit() and int(year) else None,
            "doi": tag("arxiv:doi"),
            "venue": tag("arxiv:journal_ref"),
            "categories": [m.group(1) for m in re.finditer(r'<category[^>]*term="([^"]+)"', e)],
            "url": f"https://arxiv.org/abs/{aid}",
            "pdf": f"https://arxiv.org/pdf/{aid}",
        }
    return entries


def resolve_arxiv(client: httpx.Client, ids: list[str]) -> dict:
    res = {}
    for i in range(0, len(ids), 50):
        batch = ids[i : i + 50]
        url = f"https://export.arxiv.org/api/query?id_list={','.join(batch)}&max_results={len(batch)}"
        r = get(client, url, accept="application/atom+xml")
        parsed = parse_arxiv_atom(r["body"]) if r["body"] else {}
        for aid in batch:
            res[aid] = {**parsed[aid], "resolved_via": url, "status": "resolved"} if aid in parsed else {"status": "not_found" if r["body"] else f"http_{r['status']}", "resolved_via": url}
        time.sleep(3.1)  # arXiv API etiquette: one request every 3 seconds
    return res


def resolve_doi(client: httpx.Client, doi: str) -> dict:
    from .jsjson import encode_uri

    url = f"https://doi.org/{encode_uri(doi)}"
    r = get(client, url, as_json=True, accept="application/vnd.citationstyles.csl+json")
    if not r["body"]:
        return {"status": f"http_{r['status']}", "resolved_via": url}
    c = r["body"]
    title = c.get("title")
    issued = ((c.get("issued") or {}).get("date-parts") or [[None]])[0] or [None]
    abstract = c.get("abstract")
    out = {"status": "resolved", "resolved_via": url}
    title = title[0] if isinstance(title, list) and title else (None if isinstance(title, list) else title)
    if title is not None:
        out["title"] = title  # JavaScript omits undefined members
    out.update({
        "authors": [" ".join(x for x in [a.get("given"), a.get("family")] if x) or a.get("literal") for a in c.get("author") or []],
        "year": js_or(issued[0], None),
        "venue": js_or(c.get("container-title"), c.get("publisher"), None),
        "abstract": js_or(re.sub(r"<[^>]+>", "", abstract) if abstract else None, None),
        "url": js_or(c.get("URL"), url),
        "doi": doi,
    })
    if c.get("type") is not None:
        out["type"] = c["type"]
    return out


def s2_citations(client: httpx.Client, papers: dict) -> None:
    key = os.environ.get("S2_API_KEY")
    if not key:
        return
    ids = [f"arXiv:{k[6:]}" if k.startswith("arxiv:") else f"DOI:{k[4:]}" if k.startswith("doi:") else None for k in papers]
    ids = [i for i in ids if i]
    for i in range(0, len(ids), 400):
        batch = ids[i : i + 400]
        res = client.post("https://api.semanticscholar.org/graph/v1/paper/batch?fields=citationCount,openAccessPdf,venue,externalIds",
                          headers={"Content-Type": "application/json", "x-api-key": key}, json={"ids": batch})
        if not res.is_success:
            return
        for j, row in enumerate(res.json()):
            if not row:
                continue
            raw = batch[j]
            k = f"arxiv:{raw[6:]}" if raw.startswith("arXiv:") else f"doi:{raw[4:].lower()}"
            pp = papers.get(k)
            if not pp:
                continue
            pp["citation_count"] = row.get("citationCount")
            pp["open_access_pdf"] = pp.get("open_access_pdf") or (row.get("openAccessPdf") or {}).get("url") or None
            pp["semantic_scholar"] = {"paperId": row.get("paperId"), "fetched_at": iso_now()}


# ---------- main ----------
def main(argv: list[str]) -> int:
    has = lambda f: f in argv  # noqa: E731
    run_all = not has("--links") and not has("--cards") and not has("--papers")
    limit = int(argv[argv.index("--limit") + 1]) if has("--limit") else math.inf
    force = has("--force")
    ctx = run_context()

    hf = [r for r in read_json(p("data/hf/datasets.json"), {"records": []})["records"] if r.get("status") == "active"]
    subs = [read_json(f) for f in list_json(p("data/submissions"))]
    links_file = read_json(p("data/enrichment/links.json"), {"records": {}})
    papers_file = read_json(p("data/papers/papers.json"), {"papers": {}})
    links = links_file["records"]
    papers = papers_file["papers"]
    cap = lambda items: items if limit == math.inf else items[: int(limit)]  # noqa: E731

    with httpx.Client(timeout=20, follow_redirects=True) as client:
        if run_all or has("--links"):
            todo = cap([r for r in subs if force or not (links.get(r["id"]) or {}).get("link") or links[r["id"]]["link"].get("url") != r["url"]])
            for r in todo:
                links.setdefault(r["id"], {})["link"] = enrich_link(client, r)
                link = links[r["id"]]["link"]
                print(f"link  {r['id']} {link['extractor']} {link.get('status', '')}")
                time.sleep(0.4)

        if run_all or has("--cards"):
            # Focused datasets first: their cards are the most informative per request.
            todo = [r for r in hf if not has("--audio-only") or r.get("media") == "audio"]
            todo = [r for r in todo if force or ((links.get(r["id"]) or {}).get("card") or {}).get("upstream_sha") != r.get("upstream_sha")]
            todo.sort(key=lambda r: (0 if r.get("scope") == "focused" else 1, -(r.get("downloads") or 0)))
            todo = cap(todo)
            for n, r in enumerate(todo, 1):
                links.setdefault(r["id"], {})["card"] = enrich_card(client, r)
                if n % 50 == 0:
                    print(f"cards {n}/{len(todo)}")
                    write_json(p("data/enrichment/links.json"), {**links_file, "records": links})  # checkpoint
                time.sleep(0.15)

        # Collect paper references: HF arxiv/doi tags + anything extracted above.
        refs_by_record: dict[str, dict[str, dict]] = {}

        def add_ref(rec_id: str, key: str, how: str, evidence_url: str | None) -> None:
            m = refs_by_record.setdefault(rec_id, {})
            entry = m.setdefault(key, {"how": {}, "evidence": {}})
            entry["how"][how] = True
            if evidence_url:
                entry["evidence"][evidence_url] = True

        models = [r for r in read_json(p("data/hf/models.json"), {"records": []})["records"] if r.get("status") == "active"]
        for r in [*hf, *models]:
            for a in r.get("arxiv") or []:
                add_ref(r["id"], f"arxiv:{a}", "hf-tag:arxiv", r["url"])
            if r.get("doi"):
                add_ref(r["id"], f"doi:{r['doi'].lower()}", "hf-tag:doi", r["url"])
        for r in subs:
            if r.get("doi"):
                add_ref(r["id"], f"doi:{r['doi'].lower()}", "submission:citation", ((r.get("provenance") or {}).get("submission") or {}).get("issue_url"))
        for rid, e in links.items():
            for kind in ["card", "link"]:
                x = e.get(kind)
                if not x or not truthy(x.get("refs")):
                    continue
                refs = x["refs"]
                for a in refs.get("arxiv") or []:
                    add_ref(rid, f"arxiv:{a}", f"{x['extractor']}:arxiv-link", x["url"])
                for d in refs.get("doi") or []:
                    if not d.startswith("10.57967/hf"):
                        add_ref(rid, f"doi:{d.lower()}", f"{x['extractor']}:doi", x["url"])
                for a in refs.get("acl") or []:
                    add_ref(rid, f"acl:{a}", f"{x['extractor']}:acl-anthology-link", x["url"])

        if run_all or has("--papers"):
            all_keys = uniq(k for m in refs_by_record.values() for k in m)
            arx = [k[6:] for k in all_keys if k.startswith("arxiv:") and (force or k not in papers or papers[k].get("status") != "resolved")]
            print(f"resolving {len(arx)} arXiv ids")
            for aid, meta in resolve_arxiv(client, cap(arx)).items():
                papers[f"arxiv:{aid}"] = {"id": f"arxiv:{aid}", "arxiv": aid, **meta, "fetched_at": iso_now()}
            dois = cap([k for k in all_keys if k.startswith("doi:") and (force or k not in papers or papers[k].get("status") != "resolved")])
            print(f"resolving {len(dois)} DOIs")
            for k in dois:
                papers[k] = {"id": k, **resolve_doi(client, k[4:]), "fetched_at": iso_now()}
                time.sleep(0.3)
            for k in all_keys:
                if k.startswith("acl:") and k not in papers:
                    papers[k] = {"id": k, "acl": k[4:], "status": "link_only", "url": f"https://aclanthology.org/{k[4:]}", "fetched_at": iso_now()}
            # Merge an arXiv entry with its published DOI when both exist.
            for pp in list(papers.values()):
                if pp.get("arxiv") and pp.get("doi") and f"doi:{pp['doi'].lower()}" in papers:
                    papers[f"doi:{pp['doi'].lower()}"]["same_as"] = pp["id"]
            s2_citations(client, papers)

    relations = []
    for rec_id, m in refs_by_record.items():
        for key, entry in m.items():
            how = sorted(entry["how"])
            relations.append({
                "subject": rec_id,
                "predicate": "described_in",
                "object": key,
                "evidence": {"source_urls": list(entry["evidence"]), "method": how},
                "asserted_by": {"type": "upstream", "name": "langnepal.enrich", "at": iso_now(), "run_url": ctx["run_url"], "code_version": ctx["code_version"]},
                "confidence": 0.95 if any(h.startswith("hf-tag") or h.startswith("submission") for h in how) else 0.7,
                "review": {"status": "auto"},
            })
    relations.sort(key=lambda r: r["subject"] + r["object"])

    write_json(p("data/enrichment/links.json"), {
        "_provenance": {"description": "Facts extracted from record URLs and Hugging Face dataset cards. Each entry records the exact URL fetched (cards pinned to the upstream commit sha), HTTP status, time, and extractor.",
                        "generated_by": TOOL, "updated_at": iso_now(), **ctx},
        "records": links,
    })
    write_json(p("data/papers/papers.json"), {
        "_provenance": {"description": "Papers referenced by catalog records, resolved via the arXiv API, doi.org (CSL-JSON content negotiation) and optionally Semantic Scholar. resolved_via holds the exact request URL.",
                        "generated_by": TOOL, "updated_at": iso_now(), **ctx},
        "papers": papers,
    })
    write_json(p("data/relations/auto-upstream.json"), {
        "_provenance": {"description": "Record → paper relations found in upstream metadata (HF tags, dataset cards, landing pages). Regenerated by `python -m langnepal enrich`; do not edit by hand — add reviewed or agent-extracted relations in a separate file.",
                        "generated_by": TOOL, "updated_at": iso_now()},
        "relations": relations,
    })
    print(f"links: {len(links)} records, papers: {len(papers)}, relations: {len(relations)}")
    return 0
