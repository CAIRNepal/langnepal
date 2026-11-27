# Lanepal — Discovering, Connecting, and Advancing Nepal's Languages

An open, provenance-tracked catalog of datasets, models and papers for the languages of Nepal: harvested from Hugging Face, enriched from dataset cards and papers, and extended by the community through GitHub.

## Quick start

```bash
npm run sync      # harvest HF datasets + models   → data/hf/
npm run enrich    # dataset cards, links, papers     → data/enrichment, data/papers, data/relations
npm test          # parser + data validation
npm run dev       # build dist/ and serve on http://127.0.0.1:4321
```
Node ≥ 20, no npm dependencies. Optional env: `HF_TOKEN` (rate limits), `S2_API_KEY` (citation counts).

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
scripts/                   fetch-hf, enrich, issue-to-record, record-merge, validate, build
site/                      static front end (vanilla JS, Leaflet, d3-force)
.github/                   issue forms + workflows (submission → PR, merge provenance, nightly sync, Pages deploy)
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
