"""In-memory view of the built catalog (dist/data), reloaded automatically when a rebuild changes it."""

from __future__ import annotations

import json
import threading
from pathlib import Path
from typing import Any

from ..lib import file_id


class DataStore:
    def __init__(self, dist: Path):
        self.dist = Path(dist)
        self.data = self.dist / "data"
        self._lock = threading.Lock()
        self._mtime: float | None = None
        self.catalog: dict = {"build": {}, "records": []}
        self.languages: list[dict] = []
        self.languages_provenance: dict = {}
        self.stats: dict = {}
        self.by_id: dict[str, dict] = {}
        self.by_code: dict[str, dict] = {}

    # ---- loading ----
    def _read(self, name: str, fallback: Any) -> Any:
        path = self.data / name
        return json.loads(path.read_text(encoding="utf-8")) if path.exists() else fallback

    def refresh(self) -> None:
        marker = self.data / "catalog.json"
        mtime = marker.stat().st_mtime if marker.exists() else None
        if mtime == self._mtime and self._mtime is not None:
            return
        with self._lock:
            if mtime == self._mtime and self._mtime is not None:
                return
            self.catalog = self._read("catalog.json", {"build": {}, "records": []})
            langs = self._read("languages.json", {"_provenance": {}, "languages": []})
            self.languages = langs.get("languages", [])
            self.languages_provenance = langs.get("_provenance", {})
            self.stats = self._read("stats.json", {})
            self.by_id = {r["id"]: r for r in self.catalog["records"]}
            self.by_code = {lang["code"]: lang for lang in self.languages}
            self._mtime = mtime

    @property
    def ready(self) -> bool:
        return (self.data / "catalog.json").exists()

    @property
    def build(self) -> dict:
        return self.catalog.get("build", {})

    @property
    def records(self) -> list[dict]:
        return self.catalog["records"]

    def record_detail(self, record_id: str) -> dict | None:
        path = self.data / "records" / f"{file_id(record_id)}.json"
        if not path.exists():
            return None
        return json.loads(path.read_text(encoding="utf-8"))

    def json_file(self, name: str) -> Path | None:
        path = self.data / name
        return path if path.exists() else None

    # ---- search (mirrors the catalog page in site/assets/app.js) ----
    def search(self, *, q: str = "", type: str | None = None, media: str | None = None, lang: str | None = None, task: str | None = None,
               license: str | None = None, doc: str | None = None, source: str | None = None, scope: str | None = None, sort: str | None = None) -> list[dict]:
        terms = [t for t in q.lower().split() if t]
        rows = []
        for r in self.records:
            if type and r.get("type") != type:
                continue
            if media and r.get("media") != media:
                continue
            if lang and lang not in r.get("languages", []):
                continue
            if task and task not in (r.get("tasks") or []):
                continue
            if license:
                lic = r.get("license")
                if license == "known" and not lic or license == "unknown" and lic or license not in ("known", "unknown") and lic != license:
                    continue
            if doc:
                if doc == "nocard" and not r.get("undocumented"):
                    continue
                if doc != "nocard" and (r.get("doc") or 0) < int(doc):
                    continue
            if source and r.get("source") != source:
                continue
            if scope and scope != "all" and r.get("scope") != scope:
                continue
            score = 0.0
            if terms:
                names = [self.by_code.get(code, {}).get("name", code) for code in r.get("languages", [])]
                hay = " ".join(str(x) for x in [r.get("title"), r.get("author"), r.get("description"), r.get("id"), *(r.get("tasks") or []), *names] if x).lower()
                title = f"{r.get('title')} {r.get('id')}".lower()
                if not all(t in hay for t in terms):
                    continue
                score = sum(3 if t in title else 1 for t in terms) + (2 if r.get("scope") == "focused" else 0) + (r.get("doc") or 0) * 0.2
            rows.append((score, r))
        sort = sort or ("relevance" if terms else "downloads")
        keys = {
            "relevance": lambda x: (-x[0], -(x[1].get("downloads") or 0)),
            "downloads": lambda x: -(x[1].get("downloads") or 0),
            "recent": lambda x: x[1].get("updated") or "",
            "doc": lambda x: (-(x[1].get("doc") or 0), -(x[1].get("downloads") or 0)),
            "title": lambda x: str(x[1].get("title") or ""),
        }
        rows.sort(key=keys.get(sort, keys["downloads"]), reverse=sort == "recent")
        return [r for _, r in rows]

    @staticmethod
    def facets(rows: list[dict], limit: int = 30) -> dict:
        def count(fn) -> list[dict]:
            m: dict[str, int] = {}
            for r in rows:
                for v in fn(r):
                    if v not in (None, ""):
                        m[v] = m.get(v, 0) + 1
            return [{"value": k, "count": n} for k, n in sorted(m.items(), key=lambda kv: -kv[1])[:limit]]

        return {
            "type": count(lambda r: [r.get("type")]),
            "media": count(lambda r: [r.get("media")]),
            "scope": count(lambda r: [r.get("scope")]),
            "language": count(lambda r: r.get("languages", [])),
            "task": count(lambda r: r.get("tasks") or []),
            "license": count(lambda r: [r.get("license") or "unknown"]),
            "source": count(lambda r: [r.get("source")]),
        }
