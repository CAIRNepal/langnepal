"""FastAPI application: the LangNepal site plus a read-only REST API over the built catalog.

    uvicorn langnepal.api.app:app            (or: python -m langnepal serve)

Environment:
    LANGNEPAL_DIST   directory produced by `python -m langnepal build` (default: <repo>/dist)
    LANGNEPAL_CORS   comma-separated allowed origins for the API (default: *)
"""

from __future__ import annotations

import os
from enum import Enum
from pathlib import Path
from typing import Annotated, Any

from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from .. import __version__
from ..lib import p
from .store import DataStore


class Sort(str, Enum):
    relevance = "relevance"
    downloads = "downloads"
    recent = "recent"
    doc = "doc"
    title = "title"


class Scope(str, Enum):
    focused = "focused"
    multilingual = "multilingual"
    all = "all"


TAGS = [
    {"name": "catalog", "description": "Search and filter datasets, models and papers."},
    {"name": "languages", "description": "The language registry with coverage statistics."},
    {"name": "graph", "description": "Knowledge graph (JSON-LD, PROV-O/DCAT) and its interactive projection."},
    {"name": "meta", "description": "Build, health and release information."},
]


def create_app(dist: Path | str | None = None) -> FastAPI:
    dist = Path(dist or os.environ.get("LANGNEPAL_DIST") or p("dist"))
    store = DataStore(dist)
    app = FastAPI(
        title="LangNepal API",
        version=__version__,
        description="Read-only access to the LangNepal catalog of language resources for Nepal. Metadata is CC0; "
        "each linked resource keeps its own license. A CAIR-Nepal initiative.",
        docs_url="/api/docs",
        redoc_url=None,
        openapi_url="/api/openapi.json",
        openapi_tags=TAGS,
    )
    app.state.store = store
    origins = [o.strip() for o in os.environ.get("LANGNEPAL_CORS", "*").split(",") if o.strip()]
    app.add_middleware(CORSMiddleware, allow_origins=origins, allow_methods=["GET"], allow_headers=["*"])
    app.add_middleware(GZipMiddleware, minimum_size=1024)

    @app.middleware("http")
    async def headers(request: Request, call_next):
        response = await call_next(request)
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
        response.headers.setdefault("X-Frame-Options", "SAMEORIGIN")
        if request.url.path.startswith("/api/") and request.url.path != "/api/docs":
            response.headers.setdefault("Cache-Control", "public, max-age=300")
        return response

    def ready() -> DataStore:
        if not store.ready:
            raise HTTPException(503, "Catalog not built yet. Run `python -m langnepal build`.")
        store.refresh()
        return store

    @app.get("/api", tags=["meta"], summary="API index")
    def index() -> dict:
        return {
            "name": "LangNepal API",
            "version": __version__,
            "docs": "/api/docs",
            "endpoints": ["/api/health", "/api/catalog", "/api/records/{id}", "/api/languages", "/api/languages/{code}",
                          "/api/stats", "/api/graph", "/api/knowledge-graph", "/api/releases"],
        }

    @app.get("/api/health", tags=["meta"], summary="Liveness and catalog build information")
    def health() -> JSONResponse:
        if not store.ready:
            return JSONResponse({"status": "not_built"}, status_code=503)
        store.refresh()
        b = store.build
        return JSONResponse({"status": "ok", "records": len(store.records), "built_at": b.get("built_at"), "commit": b.get("commit"),
                             "last_hf_sync": (b.get("last_hf_sync") or {}).get("finished_at")})

    @app.get("/api/catalog", tags=["catalog"], summary="Search and filter catalog records")
    def catalog(
        q: Annotated[str, Query(description="Words that must all appear in title, creator, description, id, tasks or language names")] = "",
        type: Annotated[str | None, Query(description="dataset, model, paper, …")] = None,
        media: Annotated[str | None, Query(description="text, audio, image, video")] = None,
        lang: Annotated[str | None, Query(description="Language code, e.g. new, mai, npi")] = None,
        task: Annotated[str | None, Query(description="Task tag, e.g. translation, automatic-speech-recognition")] = None,
        license: Annotated[str | None, Query(description="A license id, or 'known' / 'unknown'")] = None,
        doc: Annotated[str | None, Query(pattern="^([0-5]|nocard)$", description="Minimum documentation score 0–5, or 'nocard'")] = None,
        source: Annotated[str | None, Query(description="huggingface, community, paper-registry")] = None,
        scope: Annotated[Scope, Query(description="focused = covers ≤10 languages")] = Scope.all,
        sort: Annotated[Sort | None, Query()] = None,
        limit: Annotated[int, Query(ge=1, le=200)] = 50,
        offset: Annotated[int, Query(ge=0)] = 0,
        facets: Annotated[bool, Query(description="Include facet counts for the matching set")] = False,
    ) -> dict[str, Any]:
        s = ready()
        rows = s.search(q=q, type=type, media=media, lang=lang, task=task, license=license, doc=doc, source=source,
                        scope=scope.value, sort=sort.value if sort else None)
        out: dict[str, Any] = {"total": len(rows), "offset": offset, "limit": limit, "results": rows[offset : offset + limit]}
        if facets:
            out["facets"] = s.facets(rows)
        return out

    @app.get("/api/records/{record_id:path}", tags=["catalog"], summary="Full record with documentation and provenance")
    def record(record_id: str) -> dict:
        s = ready()
        detail = s.record_detail(record_id)
        if detail is None:
            raise HTTPException(404, f"No record {record_id!r}")
        return detail

    @app.get("/api/languages", tags=["languages"], summary="Language registry with coverage statistics")
    def languages(family: str | None = None) -> dict:
        s = ready()
        langs = [lang for lang in s.languages if not family or lang.get("family") == family]
        return {"provenance": s.languages_provenance, "count": len(langs), "languages": langs}

    @app.get("/api/languages/{code}", tags=["languages"], summary="One language with its resources")
    def language(code: str, limit: Annotated[int, Query(ge=1, le=200)] = 20) -> dict:
        s = ready()
        lang = s.by_code.get(code)
        if not lang:
            raise HTTPException(404, f"No language {code!r}")
        rows = [r for r in s.records if code in r.get("languages", [])]
        by_dl = lambda r: -(r.get("downloads") or 0)  # noqa: E731
        group = lambda pred: sorted([r for r in rows if pred(r)], key=by_dl)  # noqa: E731
        datasets = group(lambda r: r.get("type") == "dataset" and r.get("scope") == "focused")
        models = group(lambda r: r.get("type") == "model" and r.get("scope") == "focused")
        papers = [r for r in rows if r.get("type") == "paper"]
        multi = group(lambda r: r.get("scope") == "multilingual" and r.get("type") != "paper")
        return {
            "language": lang,
            "counts": {"datasets": len(datasets), "models": len(models), "papers": len(papers), "in_multilingual": len(multi)},
            "datasets": datasets[:limit], "models": models[:limit], "papers": papers[:limit], "in_multilingual": multi[:limit],
        }

    @app.get("/api/stats", tags=["meta"], summary="Catalog statistics")
    def stats() -> dict:
        return ready().stats

    def file_or_404(name: str, media_type: str = "application/json") -> FileResponse:
        path = ready().json_file(name)
        if path is None:
            raise HTTPException(404, f"{name} not found")
        return FileResponse(path, media_type=media_type)

    @app.get("/api/graph", tags=["graph"], summary="Interactive graph projection (nodes and links)")
    def graph() -> FileResponse:
        return file_or_404("graph.json")

    @app.get("/api/knowledge-graph", tags=["graph"], summary="Canonical JSON-LD knowledge graph (PROV-O, DCAT)")
    def knowledge_graph() -> FileResponse:
        return file_or_404("knowledge-graph.jsonld", "application/ld+json")

    @app.get("/api/releases", tags=["meta"], summary="Published release index")
    def releases() -> FileResponse:
        return file_or_404("releases.json")

    @app.get("/api/{rest:path}", include_in_schema=False)
    def api_404(rest: str) -> JSONResponse:
        return JSONResponse({"detail": f"Unknown API path /api/{rest}"}, status_code=404)

    # The static site (and its data/*.json files) — same files GitHub Pages serves.
    if dist.exists():
        app.mount("/", StaticFiles(directory=dist, html=True), name="site")
    else:
        @app.get("/", include_in_schema=False)
        def not_built() -> JSONResponse:
            return JSONResponse({"detail": "Site not built yet. Run `python -m langnepal build`."}, status_code=503)

    return app


app = create_app()
