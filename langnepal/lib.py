"""Shared helpers for the LangNepal pipeline."""

from __future__ import annotations

import json
import os
import re
import subprocess
import unicodedata
from pathlib import Path
from typing import Any

from .jsjson import dumps_pretty

ROOT = Path(os.environ.get("LANGNEPAL_ROOT", Path(__file__).resolve().parents[1]))

RESOURCE_TYPES = ["dataset", "corpus", "model", "paper", "tool", "lexicon", "benchmark", "other"]
MODALITIES = ["text", "speech", "parallel-text", "image", "video", "sign", "multimodal", "other"]
MULTILINGUAL_THRESHOLD = 10

_MISSING = object()


def p(*parts: str) -> Path:
    return ROOT.joinpath(*parts)


def read_json(file: Path | str, fallback: Any = _MISSING) -> Any:
    path = Path(file)
    if not path.exists():
        if fallback is not _MISSING:
            return fallback
        raise FileNotFoundError(f"Missing file: {path}")
    return json.loads(path.read_text(encoding="utf-8"))


def write_json(file: Path | str, data: Any) -> None:
    path = Path(file)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(dumps_pretty(data) + "\n", encoding="utf-8")


def list_json(directory: Path | str) -> list[Path]:
    d = Path(directory)
    if not d.exists():
        return []
    return [d / f for f in sorted(os.listdir(d)) if f.endswith(".json")]


def load_languages() -> list[dict]:
    return read_json(p("data/languages.json"))["languages"]


def language_index(languages: list[dict] | None = None) -> dict[str, str]:
    """Every HF/ISO code and lowercase name/search term -> canonical language code."""
    languages = load_languages() if languages is None else languages
    by_alias: dict[str, str] = {}
    for lang in languages:
        for alias in [lang["code"], *lang["hf_codes"], lang["name"], *(lang.get("search_terms") or [])]:
            by_alias[str(alias).lower()] = lang["code"]
        # "Nepal Bhasa (Newar)" -> also "nepal bhasa", "newar"
        for part in re.split(r"[()]", lang["name"]):
            if part.strip():
                by_alias[part.strip().lower()] = lang["code"]
    return by_alias


def slugify(s: Any) -> str:
    t = unicodedata.normalize("NFKD", str(s))
    t = re.sub(r"[̀-ͯ]", "", t).lower()
    t = re.sub(r"[^a-z0-9]+", "-", t)
    t = re.sub(r"^-+|-+$", "", t)
    return t[:60] or "resource"


def _git(*args: str) -> str | None:
    try:
        return subprocess.run(["git", *args], cwd=ROOT, capture_output=True, text=True, check=True).stdout
    except (subprocess.CalledProcessError, FileNotFoundError):
        return None


def git_head() -> str | None:
    out = _git("rev-parse", "HEAD")
    return out.strip() if out else None


def git_history(file: str) -> list[dict]:
    """Commits that touched a file, oldest first."""
    out = _git("log", "--follow", "--reverse", "--format=%H%x1f%an%x1f%aI%x1f%s", "--", file)
    if not out:
        return []
    rows = []
    for line in out.split("\n"):
        if not line:
            continue
        sha, author, date, subject = (line.split("\x1f") + ["", "", "", ""])[:4]
        rows.append({"sha": sha, "author": author, "date": date, "subject": subject})
    return rows


def run_context() -> dict:
    env = os.environ
    run_id = env.get("GITHUB_RUN_ID")
    return {
        "workflow": env.get("GITHUB_WORKFLOW") or "local",
        "run_url": f"{env.get('GITHUB_SERVER_URL')}/{env.get('GITHUB_REPOSITORY')}/actions/runs/{run_id}" if run_id else None,
        "actor": env.get("GITHUB_ACTOR") or env.get("USER") or "unknown",
        "code_version": git_head(),
    }


def repo_slug() -> str:
    if os.environ.get("GITHUB_REPOSITORY"):
        return os.environ["GITHUB_REPOSITORY"]
    return read_json(p("site.config.json"), {}).get("repo") or "OWNER/lanepal"


def file_id(record_id: str) -> str:
    return re.sub(r"[^A-Za-z0-9._-]+", "__", record_id)
