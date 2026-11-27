"""Convert a GitHub "Submit a language resource" issue into data/submissions/<slug>.json.

Input:  ISSUE_JSON env var (the github.event.issue payload) or --file issue.json
Output: writes the record file; prints a JSON result and, inside Actions, sets outputs
        ``ok``, ``file``, ``record_id``, ``title``, ``errors_md``.
Exit code is 0 even on validation errors so the workflow can comment them back.
"""

from __future__ import annotations

import json
import os
import re
import secrets
from urllib.parse import urlsplit

from .jsjson import iso_now, truthy
from .lib import MODALITIES, RESOURCE_TYPES, language_index, list_json, load_languages, p, read_json, run_context, slugify, write_json

# Must match the `label:` values in .github/ISSUE_TEMPLATE/submit-resource.yml (checked by validate).
FIELDS = {
    "Resource name": "resource_name",
    "Resource type": "resource_type",
    "URL": "url",
    "Languages": "languages",
    "Description": "description",
    "Modality": "modality",
    "Tasks": "tasks",
    "License": "license",
    "Access": "access",
    "Creators / authors": "creators",
    "Year": "year",
    "Citation or DOI": "citation",
    "Data provenance": "data_provenance",
    "Your relationship to the resource": "relationship",
    "Declarations": "declarations",
}

DOI_RE = re.compile(r"\b(10\.\d{4,9}/[^\s\"<>]+)\b")


def parse_issue_body(body: str | None) -> dict:
    out: dict[str, str] = {}
    sections = ("\n" + (body or "").replace("\r\n", "\n")).split("\n### ")[1:]
    for sec in sections:
        nl = sec.find("\n")
        label = (sec if nl == -1 else sec[:nl]).strip()
        value = "" if nl == -1 else sec[nl + 1 :].strip()
        if value in ("_No response_", "None"):
            value = ""
        key = FIELDS.get(label)
        if key:
            out[key] = value
    return out


def _list(s: str | None) -> list[str]:
    return [x.strip() for x in re.split(r"[,;\n]", s or "") if x.strip()]


def _normalize_url(raw: str) -> str | None:
    """new URL(raw).toString() for http(s) URLs; None when invalid."""
    try:
        parts = urlsplit(raw)
    except ValueError:
        return None
    if parts.scheme.lower() not in ("http", "https") or not parts.netloc:
        return None
    path = parts.path or "/"
    url = f"{parts.scheme.lower()}://{parts.netloc.lower()}{path}"
    if parts.query:
        url += f"?{parts.query}"
    if parts.fragment:
        url += f"#{parts.fragment}"
    return url


def build_record(issue: dict, *, languages: list[dict] | None = None, existing: list[dict] | None = None) -> dict:
    languages = load_languages() if languages is None else languages
    existing = existing or []
    f = parse_issue_body(issue.get("body"))
    errors: list[str] = []
    idx = language_index(languages)

    name = (f.get("resource_name") or re.sub(r"^\[Submission\]:\s*", "", issue.get("title") or "", flags=re.I)).strip()
    if not name:
        errors.append("**Resource name** is required.")

    rtype = (f.get("resource_type") or "").strip().lower()
    if rtype not in RESOURCE_TYPES:
        errors.append(f"**Resource type** must be one of: {', '.join(RESOURCE_TYPES)}.")

    url = (f.get("url") or "").strip()
    normalized = _normalize_url(url)
    if normalized is None:
        errors.append("**URL** must be a full http(s) link.")
    else:
        url = normalized

    lang_inputs = _list(f.get("languages"))
    langs: list[str] = []
    unknown: list[str] = []
    for raw in lang_inputs:
        code = idx.get(raw.lower())
        if code:
            if code not in langs:
                langs.append(code)
        else:
            unknown.append(raw)
    if not lang_inputs:
        errors.append("**Languages** is required.")
    if unknown:
        errors.append(
            f"Unknown language(s): {', '.join(f'`{u}`' for u in unknown)}. Use an ISO 639-3 code from the Languages page, "
            "or open a PR adding the language to `data/languages.json`."
        )

    description = (f.get("description") or "").strip()
    if len(description) < 20:
        errors.append("**Description** should be at least 20 characters.")

    modality = (f.get("modality") or "").strip().lower()
    if modality not in MODALITIES:
        errors.append(f"**Modality** must be one of: {', '.join(MODALITIES)}.")

    data_prov = (f.get("data_provenance") or "").strip()
    if len(data_prov) < 10:
        errors.append("**Data provenance** is required — tell us where the data came from.")

    year = (f.get("year") or "").strip()
    if year and not re.fullmatch(r"(19|20)\d{2}", year):
        errors.append("**Year** must be a 4-digit year.")

    checked = len(re.findall(r"- \[[xX]\]", f.get("declarations") or ""))
    if checked < 2:
        errors.append("Both **Declarations** must be ticked.")

    slug = slugify(name)
    rid = f"lnp:{slug}"
    file = f"data/submissions/{slug}.json"

    # Duplicate checks: same URL or same id from a *different* issue.
    for r in existing:
        same_issue = ((r.get("provenance") or {}).get("submission") or {}).get("issue") == issue.get("number")
        if same_issue:
            continue
        if r.get("url") and url and r["url"].rstrip("/") == url.rstrip("/"):
            errors.append(f"This URL is already in the catalog as `{r['id']}`. Use the Correction form to update it.")
        elif r.get("id") == rid:
            errors.append(f"A record named `{rid}` already exists. Please choose a more specific resource name.")

    ctx = run_context()
    now = iso_now()
    prev_file = read_json(p(file)) if p(file).exists() else None
    prev_history = ((prev_file or {}).get("provenance") or {}).get("history")
    user = (issue.get("user") or {}).get("login")
    if prev_history:
        history = [h for h in prev_history if h.get("action") != "validated"]
    else:
        history = [{"at": issue.get("created_at"), "action": "submitted", "agent": user, "detail": f"issue #{issue.get('number')}", "ref": issue.get("html_url")}]
    updated = issue.get("updated_at")
    if updated and updated != issue.get("created_at") and not any(h.get("at") == updated for h in history):
        history.append({"at": updated, "action": "revised", "agent": user, "detail": "issue edited", "ref": issue.get("html_url")})
    history.append({"at": now, "action": "validated", "agent": "submission-bot", "detail": f"{len(errors)} error(s)" if errors else "passed", "ref": ctx["run_url"]})

    citation = (f.get("citation") or "").strip()
    doi = DOI_RE.search(citation)
    record = {
        "id": rid,
        "type": rtype,
        "source": "community",
        "title": name,
        "url": url,
        "description": description,
        "languages": langs,
        "modalities": [modality] if modality else [],
        "tasks": _list(f.get("tasks")),
        "license": (f.get("license") or "").strip() or None,
        "access": (f.get("access") or "").strip() or "unknown",
        "creators": _list(f.get("creators")),
        "year": int(year) if year else None,
        "citation": citation or None,
        "doi": doi.group(1) if doi else None,
        "status": "active",
        "provenance": {
            "source": "Community submission via GitHub issue form",
            "source_url": url,
            "data_provenance": data_prov,
            "submission": {
                "issue": issue.get("number"),
                "issue_url": issue.get("html_url"),
                "submitted_by": user or None,
                "submitter_relationship": f.get("relationship") or None,
                "submitted_at": issue.get("created_at"),
                "last_edited_at": issue.get("updated_at"),
                "form": ".github/ISSUE_TEMPLATE/submit-resource.yml",
                "declarations_accepted": checked >= 2,
            },
            "review": ((prev_file or {}).get("provenance") or {}).get("review") if truthy(((prev_file or {}).get("provenance") or {}).get("review")) else None,
            "generated_by": {"tool": "langnepal.issue_to_record", **ctx},
            "history": history,
        },
    }
    return {"ok": not errors, "errors": errors, "record": record, "file": file}


def _set_output(name: str, value: str) -> None:
    out = os.environ.get("GITHUB_OUTPUT")
    if not out:
        return
    delim = f"EOF_{secrets.token_hex(8)}"
    with open(out, "a", encoding="utf-8") as fh:
        fh.write(f"{name}<<{delim}\n{value}\n{delim}\n")


def main(argv: list[str]) -> int:
    if "--file" in argv:
        raw = open(argv[argv.index("--file") + 1], encoding="utf-8").read()
    else:
        raw = os.environ.get("ISSUE_JSON")
    if not raw:
        raise SystemExit("Provide ISSUE_JSON env or --file <issue.json>")
    issue = json.loads(raw)
    existing = [read_json(f) for f in list_json(p("data/submissions"))] + read_json(p("data/hf/datasets.json"), {"records": []})["records"]
    res = build_record(issue, existing=existing)
    if res["ok"]:
        write_json(p(res["file"]), res["record"])
    errors_md = "\n".join(f"- {e}" for e in res["errors"])
    _set_output("ok", "true" if res["ok"] else "false")
    _set_output("file", res["file"])
    _set_output("record_id", res["record"]["id"])
    _set_output("title", res["record"]["title"])
    _set_output("errors_md", errors_md)
    print(json.dumps({"ok": res["ok"], "file": res["file"], "id": res["record"]["id"], "errors": res["errors"]}, indent=2, ensure_ascii=False))
    return 0
