"""LangNepal command line.

    python -m langnepal sync [--dry-run] [--no-models]     harvest Hugging Face datasets and models
    python -m langnepal enrich [--links|--cards|--papers] [--limit N] [--force] [--audio-only]
    python -m langnepal validate                            check data files
    python -m langnepal build                               build dist/ (site, data, knowledge graph)
    python -m langnepal check-graph                         verify graph projections in dist/
    python -m langnepal validate-rdf                        JSON Schema + RDF + SHACL validation (needs [graph] extra)
    python -m langnepal release [--publish] [--channel auto|nightly|stable] [--bump minor|patch|major]
    python -m langnepal issue-to-record [--file issue.json] submission issue -> data/submissions/*.json
    python -m langnepal record-merge FILE...                stamp merge provenance (PR_JSON env)
    python -m langnepal sync-summary                        one-line summary of the last sync run
    python -m langnepal serve [--host H] [--port P] [--reload]   local preview + query API (needs the [local] extra)
"""

from __future__ import annotations

import importlib
import sys

COMMANDS = {
    "sync": "langnepal.fetch_hf",
    "enrich": "langnepal.enrich",
    "validate": "langnepal.validate",
    "build": "langnepal.build",
    "check-graph": "langnepal.check_graph",
    "validate-rdf": "langnepal.validate_rdf",
    "release": "langnepal.release",
    "issue-to-record": "langnepal.issue_to_record",
    "record-merge": "langnepal.record_merge",
    "sync-summary": "langnepal.fetch_hf:summary_main",
    "serve": "langnepal.api.serve",
}


def main(argv: list[str] | None = None) -> int:
    argv = list(sys.argv[1:] if argv is None else argv)
    if not argv or argv[0] in ("-h", "--help") or argv[0] not in COMMANDS:
        print(__doc__)
        return 0 if argv and argv[0] in ("-h", "--help") else 2
    target = COMMANDS[argv[0]]
    module_name, _, func = target.partition(":")
    module = importlib.import_module(module_name)
    result = getattr(module, func or "main")(argv[1:])
    return int(result or 0)


if __name__ == "__main__":
    sys.exit(main())
