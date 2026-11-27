# Decision log — Lanepal

## D-001: Static, zero-dependency site served from GitHub Pages   (2026-11-27, status: accepted)
**Context** – Empty repository. Goal: a Lanfrica-style catalog of language resources for Nepal, maintained through GitHub.
**Decision** – Plain HTML/CSS/vanilla JS single-page app in `site/`, assembled into `dist/` by `scripts/build.mjs` (Node ≥ 20, no npm dependencies). Hash routing (`#/datasets`, `#/language/new`, …). Deployed by `.github/workflows/deploy.yml` to GitHub Pages.
**Why** – No server and no database means nothing to host or secure; contributors only need GitHub. Rejected: Next.js/Astro (build toolchain and dependency upkeep for a site that is essentially a data browser); a hosted DB/API (cost, and loses git as the audit trail).
**Consequences** – Pages are client-rendered (weaker SEO). If SEO matters later, `build.mjs` can additionally emit static per-record HTML.

## D-002: Git is the source of truth and the provenance ledger   (2026-11-27, status: accepted)
**Context** – The user wants detailed provenance for every record.
**Decision** – All data lives as JSON in `data/`: `languages.json` (curated language registry), `hf/datasets.json` (harvested), `hf/sync-log.json` (one entry per harvest run), `submissions/*.json` (one file per community record), `curation.json` (maintainer overrides). Every record carries a `provenance` object modelled loosely on W3C PROV (entity / activity / agent), with an append-only `history`. At build time the git log of each submission file is attached as further evidence.
**Why** – Every change is a reviewed commit; provenance survives even if the site is regenerated. Rejected: storing provenance only in GitHub issues (not portable, not in the dataset export).
**Consequences** – Records removed upstream on Hugging Face are kept with `status: "removed_upstream"` rather than deleted.

## D-003: Hugging Face harvesting by ISO 639 language tags + name search   (2026-11-27, status: accepted)
**Context** – HF exposes `GET /api/datasets?filter=language:<code>&full=true` (cursor-paginated via `Link`). Many hits are massively multilingual corpora (FineWeb-2, Wikipedia) that tag hundreds of languages.
**Decision** – `scripts/fetch-hf.mjs` queries every code in `languages.json → hf_codes`, plus free-text searches (`search_terms`, e.g. "nepali", "newari"). Each record stores `matched_by` (which query found it). Records tagging more than 10 languages are classified `scope: "multilingual"`, others `scope: "focused"`; the UI and map can count either. Hindi, Urdu and English are deliberately not harvested (they would swamp the catalog) even though they are spoken in Nepal.
**Why** – Tag-based harvesting is reproducible and explainable; the scope flag keeps the honest "how much data exists *for this language*" signal from being drowned out. Rejected: keyword-only search (noisy), dropping multilingual sets (they are often the only data for small languages).
**Consequences** – Weekly sync via `.github/workflows/sync-hf.yml`. False positives are handled in `data/curation.json` (hide / re-tag, each with a reason and author).

## D-004: Submissions via GitHub issue forms → bot PR → merge records provenance   (2026-11-27, status: accepted)
**Context** – Submissions must go through GitHub, be reviewable, and leave a trail.
**Decision** – The site's Submit page builds a prefilled URL for the issue form `.github/ISSUE_TEMPLATE/submit-resource.yml`. `.github/workflows/submission.yml` parses the issue (`scripts/issue-to-record.mjs`), validates it, comments errors back, or opens/updates a PR on branch `submission/issue-<n>` that `Closes #n`. When a maintainer merges, `.github/workflows/provenance-on-merge.yml` writes `merged_by`, `merged_at`, PR and merge commit into the record and pushes to `main`; deploy is triggered by `workflow_run`.
**Why** – No backend and no tokens in the browser; maintainers review a real diff; submitters can fix a submission by editing the issue. Rejected: a serverless function creating PRs directly (needs a secret and a host).
**Consequences** – Repo settings must allow Actions to create PRs (Settings → Actions → General). Bot-created PRs do not trigger other workflows, so validation runs inside `submission.yml`. If `main` is protected, the merge-provenance push needs a bypass or a PAT.

## D-005: Automatically generated language map with Leaflet + OpenStreetMap   (2026-11-27, status: accepted)
**Context** – User asked for an automated map.
**Decision** – Each language in `languages.json` has an approximate homeland centroid (`lat`, `lng`). The build computes resource counts per language; the map (Leaflet 1.9.4 from cdnjs, OSM tiles) draws a circle per language sized by count and coloured by coverage, with zero-resource languages shown as "gaps". It regenerates on every build, so it updates whenever HF syncs or a submission merges.
**Why** – No hand-maintained map data; the gap view is the most useful signal for funders and researchers. Rejected: per-district polygons (no reliable open dataset of language areas; misleading precision).
**Consequences** – Points are indicative, not boundaries — stated on the map. Many languages are spoken nationwide (Nepali, Nepal Sign Language).

## D-006: Language registry is curated and flagged as approximate   (2026-11-27, status: accepted)
**Context** – Speaker counts and locations need sources.
**Decision** – `data/languages.json` includes speaker figures only where taken from the 2021 National Census language tables (rounded) and leaves others `null`. The file carries its own `_provenance` block stating sources and that figures must be verified before citation. Changes to it go through normal PRs.
**Why** – Better a gap than an invented number.
**Consequences** – Follow-up: verify each figure against NSO Census 2021 tables and add Glottolog IDs.

## D-007: Enrichment from links — dataset cards, landing pages, papers   (2026-11-27, status: accepted)
**Context** – Users need license, curators, collection method, intended use, and linked papers; HF list metadata lacks most of these.
**Decision** – `scripts/enrich.mjs` reads each HF dataset card *pinned to the upstream sha* (`/raw/<sha>/README.md`), extracts standard card sections (curators, collection, annotation, uses, limitations, PII, licensing, citation) and stated speech hours (with the quoted snippet), and reads submission landing pages (GitHub API, Zenodo API, doi.org CSL, HTML `citation_*` meta). arXiv/DOI/ACL references are resolved via the arXiv API and doi.org; Semantic Scholar only with `S2_API_KEY` (anonymous use is rate-limited). The build turns each fact into `{value, source, via}` and computes a 0–5 documentation score (license, curators, collection, uses, citation).
**Why** – Every displayed fact is traceable to a specific file/section/version. Rejected: LLM summarisation of cards at build time (non-deterministic, unverifiable).
**Consequences** – Datasets without a card are flagged "No dataset card" rather than hidden.

## D-008: Relations file format for paper ↔ data links, including agent-extracted ones   (2026-11-27, status: accepted)
**Context** – The user plans local agentic extraction of paper↔dataset links.
**Decision** – `data/relations/*.json` with `subject/predicate/object`, `evidence`, `asserted_by {type: upstream|human|agent, model, run_id}`, `confidence`, `review.status`. Agent relations must include model, evidence and confidence (validator-enforced) and arrive by PR. Documented in `docs/AGENTIC_EXTRACTION.md`. Resolved papers become catalog records of type `paper`.
**Why** – Machine claims stay distinguishable from human/upstream ones and remain auditable. Rejected: writing links straight into records.

## D-009: Models, audio and dataset volume   (2026-11-27, status: accepted)
**Context** – User asked to include audio and a "shape of the data" view; a "Models" layer needed real data.
**Decision** – Harvest HF models (`/api/models?filter=<code>`). Because bare model tags collide with English words (`new`, `the`, `sat`…), a model counts for a language only when its card's `language` field declares the code. Volume comes from `cardData.dataset_info` (rows, bytes); multilingual corpora contribute only language-specific configs (e.g. `20231101.new`). Audio = `modality:audio`, audio features, or speech tasks. Language "data gaps" mean no Nepal-focused *dataset* (`focused_data`), tracked separately from focused models.
**Why** – Avoids inflating coverage with false-positive tags or whole-corpus sizes. Rejected: estimating hours from bytes (codec-dependent).
**Consequences** – Only ~12 Nepal-focused speech datasets state hours, so the speech axis defaults to utterances.

## D-010: Data map = scientific views, not just geography   (2026-11-27, status: accepted; amends D-005)
**Context** – User clarified "map" means a data map, and wanted it on the landing page; geography moved to its own page.
**Decision** – Data map page with three auto-generated views: *Shape of the data* (log-scale volume per language grouped by family, frontier lines; fits container, no scroll), *Knowledge graph* (`dist/data/graph.json`, d3-force on canvas; Nepali as hub, other languages on a family-ordered ring, auto-fit), *Coverage matrix* (language × task). Shape chart and graph are embedded on the home page. The Leaflet map lives on **Languages of Nepal** (colour by coverage/family/vitality, provinces, sortable table).
**Why** – Shows relationships and gaps, not just locations. Landing page takes Lanfrica's layered framing but makes each layer a live, linked count.

## D-011: Story-led landing page, faceted catalog, CAIR-Nepal branding   (2026-11-27, status: accepted)
**Context** – Feedback: site didn't feel premium, lacked storytelling, catalog looked cluttered; Lanepal is part of CAIR-Nepal.
**Decision** – Landing page is a narrative in numbered chapters, each driven by live data (richness → imbalance → connections → silence → documentation gaps → explore → call to action), with a dark hero. Catalog defaults to Nepal-focused records, uses type/modality tabs, facet lists with counts, removable filter chips, and calmer cards (type tile, 2-line description, fact column). Chart units renamed for readers: "rows" (sentences/documents/pairs) and "audio clips" in place of HF's "examples"/"utterances". Footer credits CAIR-Nepal with its logo (`site/assets/cair-nepal-logo.png`, copied from the CAIR-Nepal research site).
**Why** – Visitors should understand the problem before the tooling; defaulting to focused records stops generic multilingual models drowning out Nepal-specific work.

## D-012: One design system across all pages; data map as a single scrolling page   (2026-11-27, status: accepted; amends D-010)
**Context** – Feedback: only the landing page felt premium; the data map's tabs hid views ("why not pull bottom"); catalog search didn't span the width.
**Decision** – Shared page chrome in `site/assets/app.js` (`pageHead`, `chapter`, `jumpNav`, `seg`, `statRow`) used by every page. Data map is one page with numbered sections (shape → connections → coverage → geography), a sticky jump menu and segmented controls that re-render in place (`#/map?view=…` scrolls to a section). Record pages get a header with type tile, section TOC, sticky "at a glance" sidebar with a documentation-score ring, documentation cards with source footers, and a provenance timeline. Language pages get a dark hero (native script, stats, map). Languages of Nepal, Submit and About use the chapter layout. Catalog search spans full width.
**Why** – Consistent hierarchy and typography; all views visible by scrolling.

## D-013: Client-side figure export   (2026-11-27, status: accepted)
**Context** – User asked for image export.
**Decision** – Data map views export in the browser, no server: shape chart → standalone SVG (CSS variables resolved, title + credit line) and 3× PNG; knowledge graph → PNG from its canvas; coverage matrix → PNG (redrawn on canvas) and CSV. Every figure carries "Lanepal · a CAIR-Nepal initiative · data as of <build date> · CC0".
**Why** – Researchers need figures for papers and slides, and the credit keeps the source attached. The Leaflet map isn't exportable (third-party tiles taint the canvas); use the languages CSV/JSON instead.

## D-014: National coverage framing, "why it matters", and publication figures   (2026-11-27, status: accepted)
**Context** – The hero didn't say how many languages Nepal has or how much of that is covered. The site didn't explain why representation matters (technological bias, frontier AI, heritage). The About page needed a methodology figure usable in papers.
**Decision** – `data/languages.json → _provenance.national_total` records 124 languages (NSO Census 2021, flagged for verification) and serves as the coverage denominator. The hero shows 124 / 40 tracked / 16 with dedicated data / 13% covered, plus a bias note. A new landing chapter, "Why it matters", has a heritage pull quote (language as identity and culture; work with communities, with consent and credit), four reasons (access, fairness, frontier AI, heritage), and an exportable data→technology figure. That figure counts, per technology family including frontier models, the languages with ≥1 Nepal-focused resource, matched by task tag. About gains a "Methodology" chapter with a five-stage pipeline figure, the provenance spine and the feedback loop; counts are live from the build; exports as SVG/PNG with a copyable caption.
**Why** – Puts the gap in national terms and makes the ethical case explicit. Figures are generated from data, so they stay current and can be reused in papers.
**Consequences** – Task-tag matching undercounts resources with missing tags; the figure caption says so ("missing records are not proof…").

## D-015: Python rewrite with a FastAPI backend, deployed with Docker   (2026-11-27, status: accepted; supersedes D-001 for the pipeline)
**Context** – The data pipeline (`scripts/*.mjs`: harvest, enrichment, validation, submissions, build, knowledge graph, releases) was Node; the site was static on GitHub Pages; RDF validation was already Python (`scripts/validate-rdf.py`).
**Decision** – Port the whole pipeline to a Python package `langnepal/` (CLI: `python -m langnepal <command>`), and add a FastAPI app (`langnepal.api`) that serves the built site plus a read-only REST API with OpenAPI docs. Deploy with Docker on any host; GitHub Pages remains a static mirror built by the same Python build. The browser front end (`site/`) is unchanged and still reads static JSON, so the mirror keeps working without the API.
**Why** – One language for pipeline, validation and API; a programmatic API for researchers. Rejected: API-only wrapper around the Node pipeline (two runtimes), dropping Pages (no fallback).
**Consequences** – Node and `package.json` are removed once the Python build reproduces the Node build byte-for-byte on the same inputs (except timestamps) and tests pass. Record ordering in harvested files changes from JS `localeCompare` to code-point order on the first Python sync (one-time diff noise; content unchanged).
**Verification (2026-11-27)** – On identical inputs the Python build reproduced the Node build byte-for-byte: all 7,040 files in `dist/`, including the 129 MB JSON-LD graph whose IRIs are content digests (`langnepal/jsjson.py` reproduces JSON.stringify: integer-key ordering, integral floats, dropped `undefined`, UTF-16 slicing). The Python harvest matched the stored Node data for every record whose upstream commit was unchanged, apart from live Hub-side tag changes (confirmed against the API). Card enrichment matched current Node logic. The 15 Node tests were ported to pytest (23 tests total, with API and JSON-compatibility tests). JSON Schema, RDF (717,349 triples) and SHACL validation pass. The Docker image builds and serves the site and API.
**Follow-ups** – After parity was proven, provenance names the Python tools (`langnepal.enrich`, …) rather than `scripts/*.mjs`, so the first Python build changes those strings. Rotate any deployment off GitHub Pages only after the Docker host is live.

