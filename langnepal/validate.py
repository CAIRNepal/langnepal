"""Validate repository data. Used by the build and the PR check workflow."""

from __future__ import annotations

import re

from .issue_to_record import FIELDS
from .lib import MODALITIES, RESOURCE_TYPES, list_json, load_languages, p, read_json

PREDICATES = ["described_in", "uses", "derived_from", "evaluates", "same_as", "related_to"]


def validate_all() -> list[str]:
    errs: list[str] = []
    try:
        languages = load_languages()
    except Exception as e:  # noqa: BLE001 - report any load failure as a data error
        return [f"data/languages.json: {e}"]

    codes: set[str] = set()
    for lang in languages:
        code = lang.get("code")
        if code in codes:
            errs.append(f"languages.json: duplicate code {code}")
        codes.add(code)
        for k in ["code", "name", "hf_codes", "family", "lat", "lng"]:
            if lang.get(k) is None:
                errs.append(f"languages.json: {code} missing {k}")
        lat, lng = lang.get("lat"), lang.get("lng")
        if lat is not None and lng is not None and (lat < 26 or lat > 30.5 or lng < 80 or lng > 88.3):
            errs.append(f"languages.json: {code} coordinates outside Nepal")

    ids: set[str] = set()
    for file in list_json(p("data/submissions")):
        where = f"data/submissions/{file.name}"
        try:
            r = read_json(file)
        except Exception as e:  # noqa: BLE001
            errs.append(f"{where}: invalid JSON ({e})")
            continue
        rid = r.get("id") or ""
        if not re.fullmatch(r"lnp:[a-z0-9-]+", rid):
            errs.append(f"{where}: id must look like lnp:<slug>")
        if f"{rid[4:]}.json" != file.name:
            errs.append(f"{where}: filename must equal id slug")
        if rid in ids:
            errs.append(f"{where}: duplicate id {rid}")
        ids.add(rid)
        if not r.get("title"):
            errs.append(f"{where}: missing title")
        if r.get("type") not in RESOURCE_TYPES:
            errs.append(f"{where}: bad type {r.get('type')}")
        if not re.match(r"https?://", r.get("url") or ""):
            errs.append(f"{where}: bad url")
        if not isinstance(r.get("languages"), list) or not r["languages"]:
            errs.append(f"{where}: no languages")
        for code in r.get("languages") or []:
            if code not in codes:
                errs.append(f"{where}: unknown language {code}")
        for m in r.get("modalities") or []:
            if m not in MODALITIES:
                errs.append(f"{where}: bad modality {m}")
        prov = r.get("provenance") or {}
        if not prov.get("source"):
            errs.append(f"{where}: provenance.source required")
        if not prov.get("data_provenance"):
            errs.append(f"{where}: provenance.data_provenance required")
        if not isinstance(prov.get("history"), list) or not prov["history"]:
            errs.append(f"{where}: provenance.history required")

    cur = read_json(p("data/curation.json"), {"rules": []})
    for i, rule in enumerate(cur.get("rules", [])):
        for k in ["id", "action", "reason", "by", "date"]:
            if not rule.get(k):
                errs.append(f"curation.json rule {i}: missing {k}")
        if rule.get("action") in ("set_languages", "add_languages"):
            for code in rule.get("languages") or []:
                if code not in codes:
                    errs.append(f"curation.json rule {i}: unknown language {code}")

    # Relations (upstream, human, or agent-extracted).
    for file in list_json(p("data/relations")):
        where = f"data/relations/{file.name}"
        try:
            rels = read_json(file).get("relations")
        except Exception as e:  # noqa: BLE001
            errs.append(f"{where}: invalid JSON ({e})")
            continue
        if not isinstance(rels, list):
            errs.append(f'{where}: "relations" must be an array')
            continue
        for i, r in enumerate(rels):
            at = f"{where}[{i}]"
            if not r.get("subject") or not r.get("object"):
                errs.append(f"{at}: subject and object required")
            if r.get("predicate") not in PREDICATES:
                errs.append(f"{at}: predicate must be one of {', '.join(PREDICATES)}")
            asserted = r.get("asserted_by") or {}
            if asserted.get("type") not in ("upstream", "human", "agent"):
                errs.append(f"{at}: asserted_by.type must be upstream|human|agent")
            if asserted.get("type") == "agent":
                evidence = r.get("evidence") or {}
                if not asserted.get("model"):
                    errs.append(f"{at}: agent relations must name asserted_by.model")
                if not evidence.get("quote") and not evidence.get("source_urls"):
                    errs.append(f"{at}: agent relations need evidence.quote or evidence.source_urls")
                if not isinstance(r.get("confidence"), (int, float)) or isinstance(r.get("confidence"), bool):
                    errs.append(f"{at}: agent relations need numeric confidence")
            if r.get("review") and (r["review"] or {}).get("status") not in ("auto", "unreviewed", "accepted", "rejected"):
                errs.append(f"{at}: bad review.status")

    # Issue form labels must stay in sync with the parser.
    form = p(".github/ISSUE_TEMPLATE/submit-resource.yml").read_text(encoding="utf-8")
    labels = [re.sub(r"^[\"']|[\"']$", "", m.strip()) for m in re.findall(r"^\s+label:\s*(.+)$", form, flags=re.M)]
    for label in FIELDS:
        if label not in labels:
            errs.append(f'submit-resource.yml: missing field label "{label}" expected by langnepal/issue_to_record.py')
    return errs


def main(argv: list[str]) -> int:
    errors = validate_all()
    if errors:
        print("\n".join(f" - {e}" for e in errors))
        return 1
    print("Data OK")
    return 0
