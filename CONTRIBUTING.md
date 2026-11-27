# Contributing to Lanepal

## Add a resource (no code needed)
Use **Submit a resource** on the site, or open the GitHub issue form *Submit a language resource*.
1. A bot validates the issue and comments if something is missing — edit the issue to fix it.
2. The bot opens a pull request adding `data/submissions/<slug>.json` with full provenance.
3. A maintainer reviews and merges; the merge (who, when, commit) is stamped into the record and the site redeploys.

Please fill in **license**, **creators/curators**, **how the data was collected**, and **intended uses** — these are shown prominently on every record and count towards its documentation score.

## Report a problem
Use the *Correct or flag a record* issue form. Maintainers apply fixes in `data/curation.json` (every rule needs `reason`, `by`, `date`, `ref`).

## Add a language
Edit `data/languages.json` by PR (ISO 639-3 code, Hugging Face codes, coordinates, family, scripts, provinces, sources). Leave `speakers_2021` as `null` unless you cite the census table.

## Paper ↔ data links from extraction agents
See [docs/AGENTIC_EXTRACTION.md](docs/AGENTIC_EXTRACTION.md).

## Maintainer checklist for submission PRs
- URL resolves and matches the description; languages are right; license and data provenance are plausible; not a duplicate.
