"""After a submission PR is merged, stamp review provenance into the record(s) it added or changed.

    PR_JSON=<github.event.pull_request> python -m langnepal record-merge data/submissions/x.json [...]
"""

from __future__ import annotations

import json
import os

from .jsjson import iso_now
from .lib import p, read_json, run_context, write_json


def main(argv: list[str]) -> int:
    pr = json.loads(os.environ.get("PR_JSON") or "{}")
    if not pr.get("merged"):
        print("PR not merged; nothing to do.")
        return 0
    files = [f for f in argv if f.startswith("data/submissions/") and f.endswith(".json")]
    ctx = run_context()
    for f in files:
        try:
            rec = read_json(p(f))
        except FileNotFoundError:
            print(f"skip {f} (deleted)")
            continue
        reviewers: list[str] = []
        for r in pr.get("requested_reviewers") or []:
            if r.get("login") not in reviewers:
                reviewers.append(r.get("login"))
        review = {
            "pr": pr.get("number"),
            "pr_url": pr.get("html_url"),
            "merged_by": (pr.get("merged_by") or {}).get("login") or None,
            "merged_at": pr.get("merged_at"),
            "merge_commit": pr.get("merge_commit_sha"),
            "reviewers": reviewers,
        }
        prov = rec["provenance"]
        prov["review"] = review
        prov["history"] = [h for h in prov.get("history") or [] if not (h.get("action") == "merged" and h.get("ref") == pr.get("html_url"))]
        prov["history"].append({"at": pr.get("merged_at"), "action": "merged", "agent": review["merged_by"], "detail": f"PR #{pr.get('number')} → {(pr.get('base') or {}).get('ref')}", "ref": pr.get("html_url")})
        prov["history"].append({"at": iso_now(), "action": "published", "agent": "provenance-bot", "detail": "review provenance recorded; site rebuild triggered", "ref": ctx["run_url"]})
        write_json(p(f), rec)
        print(f"stamped {f}")
    return 0
