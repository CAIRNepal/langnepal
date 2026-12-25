# LangNepal: discovering, connecting and advancing Nepal's languages

An open, provenance-tracked catalog of datasets, models and papers for the languages of Nepal. Records are harvested from Hugging Face, enriched from dataset cards and papers, and extended by the community through GitHub. The whole site is static and hosted on GitHub Pages. A CAIR-Nepal initiative.

![LangNepal architecture. Hugging Face metadata feeds the nightly harvester, which commits records to the git data store. Enrichment, the submission bot and local heavy jobs also commit there. The build validates the data and writes the static site and data, which GitHub Pages serves from the gh-pages branch, together with pull request previews, to the web front end and its readers. A local query API reads the same files.](docs/architecture.svg)

Source of the diagram: [docs/architecture.archify.json](docs/architecture.archify.json), rendered with [Archify](https://archify.si).

## What runs where

| Where | What | How |
|---|---|---|
| GitHub Actions | Nightly Hugging Face harvest and incremental enrichment | `sync-hf.yml`, 03:17 UTC |
| | Submissions: issue form → validated pull request → merge provenance | `submission.yml`, `provenance-on-merge.yml` |
| | Pull request checks | `validate-pr.yml` |
| | Releases: nightly, plus a stable snapshot each month | `release.yml` |
| | Deploy the site | `pages.yml`, to the `gh-pages` branch |
| | Pull request previews at `/pr-preview/pr-<N>/` | `preview.yml`, linked in a comment on the PR |
| Your machine | Agentic paper ↔ data extraction (LLM) | [docs/AGENTIC_EXTRACTION.md](docs/AGENTIC_EXTRACTION.md); open a PR with the result |
| | Full re-enrichment | `python -m langnepal enrich --force`, then commit `data/` |
| | Query API for analysis | `python -m langnepal serve` |

Local results reach the site the same way as everything else: as a commit or pull request, which CI validates, previews and deploys.

## Quick start

Python ≥ 3.11.

```bash
python -m pip install -e ".[dev]"       # extras: graph (RDF/SHACL checks), local (query API)
python -m langnepal sync                 # harvest HF datasets and models → data/hf/
python -m langnepal enrich               # dataset cards, links, papers   → data/
python -m langnepal build                # site, data, knowledge graph    → dist/
python -m pytest -q
python -m langnepal serve                # needs ".[local]": site + API on http://127.0.0.1:8000 (docs: /api/docs)
```

Optional environment: `HF_TOKEN` (higher rate limits), `S2_API_KEY` (citation counts). `python -m langnepal --help` lists every command.

## Data for programs

Every build publishes read-only JSON next to the site. Start from `data/api.json`, which lists every file:

| File | Contents |
|---|---|
| `data/catalog.json`, `data/catalog.csv` | all records |
| `data/records/<file_id>.json` | one record with documentation and provenance |
| `data/languages.json`, `data/languages/<code>.json` | the language registry; one language with its resources |
| `data/stats.json`, `data/graph.json`, `data/releases.json` | statistics, graph projection, release index |
| `data/knowledge-graph.jsonld.gz` | the PROV-O / DCAT knowledge graph, gzipped; each [release](docs/releases.md) has it uncompressed |

There is no server-side search. Filter `catalog.json` yourself, or run `serve` locally.

Visitor analytics: Google Tag Manager (`gtm_id` in `site.config.json`) with Consent Mode v2. No analytics cookies are set until a visitor accepts the consent bar, and previews carry no tag. Each hash-route view is sent as a GA4 `page_view`, plus `figure_export`, `figure_cite` and `data_download` events (D-024, D-025). The custom domain is `domain` in the same file; the build writes it to `CNAME`. Metadata is CC0, exported figures are CC BY 4.0 (please cite), and each resource keeps its own license. See the [schema and citation guide](docs/knowledge-graph.md).

## Setting up on GitHub

1. Settings → Actions → General → Workflow permissions: **Read and write**, and **Allow GitHub Actions to create and approve pull requests**.
2. Run **Deploy to GitHub Pages** once (Actions tab) so it creates the `gh-pages` branch.
3. Settings → Pages → Source: **Deploy from a branch**, `gh-pages`, `/ (root)`. Previews are served only with this setting.
4. Create the labels `submission`, `needs-changes` and `correction`.
5. If `main` is protected, let the Actions bot push to it: the nightly sync, releases and merge provenance commit there. Leave `gh-pages` unprotected, because each deploy replaces it with a single commit.

## Repository layout

```
data/          curated language registry, harvested records, enrichment, papers, relations, submissions, curation
langnepal/     Python package: sync, enrich, validate, build, static data API, knowledge graph, releases, local API
site/          static front end (vanilla JS, Leaflet, d3-force)
schema/        JSON Schema, JSON-LD context, ontology, SHACL shapes
tests/         pytest suite
docs/          architecture diagram, knowledge-graph guide, release policy, agentic extraction contract
.github/       issue forms and workflows
```

Design decisions are in [DECISIONS.md](DECISIONS.md), and the contribution flow is in [CONTRIBUTING.md](CONTRIBUTING.md).
