# Lanepal — Discovering, Connecting, and Advancing Nepal's Languages

An open, provenance-tracked catalog of datasets, models and papers for the languages of Nepal: harvested from Hugging Face, enriched from dataset cards and papers, and extended by the community through GitHub.

## Architecture

![Lanepal architecture: the Hugging Face Hub feeds the nightly harvester, which commit records to the git data store; enrichment and community submissions also commit there. The build validates the data and writes the knowledge graph, which the FastAPI app serves (GitHub Pages is a static mirror) to the web front end and its readers.](docs/architecture.svg)

The main path runs top to bottom: Hugging Face Hub → harvester → git data store → validate & build → knowledge graph → FastAPI app → web front end. Enrichment (dataset cards, papers) and community submissions are branches that also commit to the data store. The production Docker host is not yet chosen (D-015). Source for the diagram: [docs/architecture.archify.json](docs/architecture.archify.json), rendered with [Archify](https://archify.si).

## Quick start

Python ≥ 3.11.

```bash
python -m pip install -e ".[dev]"          # add ,graph for JSON Schema / RDF / SHACL validation
python -m langnepal sync                    # harvest HF datasets + models   → data/hf/
python -m langnepal enrich                  # dataset cards, links, papers   → data/enrichment, data/papers, data/relations
python -m langnepal build                   # site + data + knowledge graph  → dist/
python -m pytest -q                         # tests
python -m langnepal serve --reload          # site + API on http://127.0.0.1:8000 (API docs: /api/docs)
```
Optional env: `HF_TOKEN` (rate limits), `S2_API_KEY` (citation counts). `python -m langnepal --help` lists every command.

## Backend and API

`langnepal/api` is a FastAPI app that serves the built site (the same files GitHub Pages serves) plus a read-only REST API:

| Endpoint | What it returns |
|---|---|
| `GET /api/catalog?q=&type=&media=&lang=&task=&license=&doc=&source=&scope=&sort=&limit=&offset=&facets=` | search and filter records, with optional facet counts |
| `GET /api/records/{id}` | full record with documentation and provenance, e.g. `/api/records/hf:org/name` |
| `GET /api/languages`, `GET /api/languages/{code}` | language registry; one language with its datasets, models and papers |
| `GET /api/stats`, `GET /api/graph`, `GET /api/knowledge-graph`, `GET /api/releases` | statistics, graph projection, JSON-LD graph, release index |
| `GET /api/health` | build time, commit, last Hugging Face sync |

Interactive documentation: `/api/docs` (OpenAPI at `/api/openapi.json`). The app reloads data automatically when `dist/` is rebuilt.

## Docker

```bash
docker compose up --build                   # http://localhost:8000
docker compose run --rm pipeline sync       # refresh ./data (then: pipeline enrich, and up --build to serve it)
```
The image builds `dist/` from the committed data and runs uvicorn as a non-root user with a health check. The `Docker image` workflow publishes `ghcr.io/cairnepal/langnepal` on every push to `main` and after each data sync. GitHub Pages remains a static mirror built by the same Python build.

## What's on the site
- **Home** — linked layers (languages → text → speech → models → papers → community) with live counts, the auto-generated *shape of the data* chart, the knowledge graph, computed key findings, data gaps.
- **Catalog** — search and filter by language, type, modality (text/speech), task, license, documentation score, scope.
- **Record pages** — license, curators, how data was collected, annotation, intended uses, limitations, PII, citation, speech hours, volume, papers — each fact linked to the exact source (dataset card section pinned to the upstream commit, submission issue, API) — plus a provenance timeline.
- **Data map** — *Shape of the data* (log-scale text/speech volume per language, grouped by family), *Knowledge graph* (languages · datasets · models · papers · tasks · creators; trained-on / derived-from / described-in edges), *Coverage matrix* (language × task).
- **Languages of Nepal** — map (colour by coverage / family / vitality), families, provinces, sortable table.

## Repository layout
```
data/languages.json        curated language registry (with its own _provenance)
data/hf/                   harvested datasets.json, models.json, sync-log.json
data/enrichment/links.json facts extracted from dataset cards & landing pages
data/papers/papers.json    resolved papers (arXiv / DOI)
data/relations/*.json      record ↔ paper links (upstream, human, agent)
data/submissions/*.json    community records (one file each)
data/curation.json         maintainer overrides with reasons
langnepal/                 Python package: sync, enrich, validate, build, knowledge graph, releases, submissions, API
langnepal/api/             FastAPI app (site + /api)
tests/                     pytest suite
site/                      static front end (vanilla JS, Leaflet, d3-force)
.github/                   issue forms + workflows (submission → PR, merge provenance, nightly sync, releases, Pages deploy, Docker image)
Dockerfile, docker-compose.yml
```

## Setting up on GitHub
1. Push to a repository and set `site.config.json → repo` (or rely on `GITHUB_REPOSITORY` in Actions).
2. Settings → Pages → Source: **GitHub Actions**.
3. Settings → Actions → General → Workflow permissions: **Read and write** and **Allow GitHub Actions to create and approve pull requests**.
4. Create labels `submission`, `needs-changes`, `correction`.
5. If `main` is protected, allow the Actions bot to push (merge-provenance and nightly sync commit to `main`).

See [DECISIONS.md](DECISIONS.md) for design decisions and [CONTRIBUTING.md](CONTRIBUTING.md) for the contribution flow.

## Knowledge graph and releases

Research data is represented in `dist/data/knowledge-graph.jsonld` using PROV-O, DCAT 3, DataCite identifiers and qualified relationship assertions. Catalog, record, language and interactive graph files are derived views. See [the schema guide](docs/knowledge-graph.md) and [release policy](docs/releases.md).

Nightly refreshes are scheduled for 03:17 UTC. The first successful run each UTC month also produces a stable, semantically versioned data snapshot. Published bundles include JSON-LD, JSON/CSV views, detailed records, schema, citation metadata and checksums. Workflows become active after reaching the default branch; local preparation does not publish.
