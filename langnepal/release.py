"""Prepare immutable graph snapshots; publish to GitHub Releases only with --publish.

    python -m langnepal release --channel auto              prepare .release/<tag>/ locally (no upload, no index change)
    python -m langnepal release --publish --channel auto    used by the release workflow (needs gh CLI and a clean checkout)
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import subprocess
import sys

from .knowledge_graph import SCHEMA_VERSION
from .lib import git_head, p, read_json, write_json
from .release_plan import plan_releases

FILES = ["catalog.json", "catalog.csv", "languages.json", "graph.json", "knowledge-graph.jsonld", "stats.json", "datacite.json", "release.json", "data.tar.gz", "SHA256SUMS"]


def _run(cmd: list[str], *, env: dict | None = None, capture: bool = True) -> str:
    res = subprocess.run(cmd, cwd=p(), env=env, check=True, text=True, capture_output=capture)
    return res.stdout if capture else ""


def main(argv: list[str]) -> int:
    publish = "--publish" in argv
    option = lambda key, fallback: argv[argv.index(key) + 1] if key in argv else fallback  # noqa: E731
    index = read_json(p("data/releases.json"), {"schema_version": 1, "releases": []})
    repo = os.environ.get("GITHUB_REPOSITORY") or read_json(p("site.config.json"))["repo"]
    if not re.fullmatch(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+", repo):
        raise SystemExit("Invalid GitHub repository")
    plans = plan_releases(entries=index["releases"], channel=option("--channel", "auto"), bump=option("--bump", "minor"), schema_version=SCHEMA_VERSION,
                          run=os.environ.get("GITHUB_RUN_ID") or "0", attempt=os.environ.get("GITHUB_RUN_ATTEMPT") or "1")
    sha = git_head()
    if not sha:
        raise SystemExit("A committed source revision is required")
    dirty = bool(_run(["git", "status", "--porcelain", "--untracked-files=normal"]).strip())
    if publish and dirty:
        raise SystemExit("Publishing requires a clean committed checkout")
    remote = []
    if publish:
        pages = json.loads(_run(["gh", "api", f"repos/{repo}/releases", "--paginate", "--slurp"]))
        remote = [r for page in pages for r in page]

    for plan in plans:
        tag = f"v{plan['version']}"
        folder = p(".release", tag)
        folder.mkdir(parents=True, exist_ok=True)
        existing = next((r for r in remote if r.get("tag_name") == tag and not r.get("draft")), None)
        if existing:
            # Recover a release that was published before its index commit failed. Never replace its bytes.
            _run(["gh", "release", "download", tag, "--repo", repo, "--pattern", "release.json", "--output", str(folder / "published-release.json"), "--clobber"])
            published = read_json(folder / "published-release.json")
            if published["version"] != plan["version"] or published["channel"] != plan["channel"]:
                raise SystemExit("Published manifest does not match requested release")
            index["releases"] = [r for r in index["releases"] if r["version"] != published["version"]] + [published]
            continue

        release = {**plan, "source_commit": sha, "source_dirty": dirty, "url": f"https://github.com/{repo}/releases/tag/{tag}", "metadata_license": "CC0-1.0"}
        env = {**os.environ, "LANEPAL_RELEASE": json.dumps(release, ensure_ascii=False)}
        _run([sys.executable, "-m", "langnepal", "build"], env=env, capture=False)
        _run([sys.executable, "-m", "langnepal", "check-graph"], capture=False)
        if publish:
            _run([sys.executable, "-m", "langnepal", "validate-rdf"], capture=False)
        release["counts"] = read_json(p("dist/data/catalog.json"))["build"]["counts"]
        release["files"] = FILES
        write_json(folder / "release.json", release)
        write_json(p("dist/data/release.json"), release)
        datacite = {
            "schemaVersion": "http://datacite.org/schema/kernel-4",
            "creators": [{"name": "CAIR-Nepal", "nameType": "Organizational"}],
            "titles": [{"title": f"Lanepal language research knowledge graph — {plan['version']}"}],
            "publisher": "CAIR-Nepal",
            "publicationYear": int(plan["created_at"][:4]),
            "types": {"resourceTypeGeneral": "Dataset", "resourceType": "Knowledge graph snapshot"},
            "version": plan["version"],
            "alternateIdentifiers": [{"alternateIdentifier": release["url"], "alternateIdentifierType": "URL"}],
            "relatedIdentifiers": [
                {"relatedIdentifier": f"https://github.com/{repo}/tree/{sha}", "relatedIdentifierType": "URL", "relationType": "IsDerivedFrom"},
                {"relatedIdentifier": f"https://github.com/{repo}", "relatedIdentifierType": "URL", "relationType": "IsVersionOf"},
            ],
            "rightsList": [{"rights": "Creative Commons Zero v1.0 Universal", "rightsUri": "https://creativecommons.org/publicdomain/zero/1.0/",
                            "rightsIdentifier": "cc0-1.0", "rightsIdentifierScheme": "SPDX", "schemeUri": "https://spdx.org/licenses/"}],
            "descriptions": [{"description": "Catalog metadata only. Source datasets and papers retain their own licenses. DataCite 4.7 metadata draft; no DOI has been registered for this release.",
                              "descriptionType": "Abstract"}],
        }
        write_json(folder / "datacite.json", datacite)
        write_json(p("dist/data/datacite.json"), datacite)
        for f in ["catalog.json", "catalog.csv", "languages.json", "graph.json", "knowledge-graph.jsonld", "stats.json"]:
            shutil.copyfile(p("dist/data", f), folder / f)
        shutil.copytree(p("dist/schema"), p("dist/data/schema"), dirs_exist_ok=True)
        _run(["tar", "-czf", str(folder / "data.tar.gz"), "-C", str(p("dist")), "data"])
        assets = [f for f in FILES if f != "SHA256SUMS"]
        sums = "\n".join(f"{hashlib.sha256((folder / f).read_bytes()).hexdigest()}  {f}" for f in assets) + "\n"
        (folder / "SHA256SUMS").write_text(sums)
        stables = [r for r in index["releases"] if r.get("channel") == "stable"]
        previous = stables[-1] if stables else None
        delta = release["counts"]["records"] - previous["counts"]["records"] if previous and previous.get("counts") else None
        delta_line = "" if delta is None else f"- Record-count change since {previous['version']}: {'+' if delta >= 0 else ''}{delta}\n"
        kind = "Monthly stable graph snapshot." if plan["channel"] == "stable" else "Nightly prerelease; may contain unreviewed upstream changes."
        c = release["counts"]
        notes = (f"# Lanepal {plan['version']}\n\n{kind}\n\n- Schema: {SCHEMA_VERSION}\n- Source commit: {sha}\n"
                 f"- Records: {c['records']}; languages: {c['languages']}; papers: {c['papers']}\n{delta_line}\n"
                 "Downloads include the canonical PROV-O/DCAT JSON-LD graph, interactive graph projection, catalog JSON/CSV, language registry, statistics, "
                 "detailed records in data.tar.gz, schema and SHA-256 checksums.\n\n"
                 f"Cite: CAIR-Nepal. ({plan['created_at'][:4]}). Lanepal language research knowledge graph ({plan['version']}). {release['url']}\n\n"
                 "Metadata: CC0. Each linked resource retains its own license. datacite.json is a DataCite 4.7 metadata draft, not a registered DOI.\n")
        (folder / "notes.md").write_text(notes)
        if publish:
            draft = next((r for r in remote if r.get("tag_name") == tag and r.get("draft")), None)
            if not draft:
                _run(["gh", "release", "create", tag, "--repo", repo, "--target", sha, "--draft", "--title", f"Lanepal {plan['version']}", "--notes-file", str(folder / "notes.md")])
            _run(["gh", "release", "upload", tag, *[str(folder / f) for f in FILES], "--repo", repo, "--clobber"])
            _run(["gh", "release", "edit", tag, "--repo", repo, "--draft=false", f"--prerelease={'true' if plan['channel'] == 'nightly' else 'false'}",
                  f"--latest={'true' if plan['channel'] == 'stable' else 'false'}", "--notes-file", str(folder / "notes.md")])
            index["releases"].append(release)
        print(f"{'Published' if publish else 'Prepared locally'} {tag}: {folder}")

    if publish:
        index["releases"].sort(key=lambda r: r["created_at"])
        write_json(p("data/releases.json"), index)
        summary = os.environ.get("GITHUB_STEP_SUMMARY")
        if summary:
            with open(summary, "a", encoding="utf-8") as fh:
                fh.write("\n".join(f"- [{r['version']}](https://github.com/{repo}/releases/tag/v{r['version']})" for r in plans) + "\n")
    return 0
