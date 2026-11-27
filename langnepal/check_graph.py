"""Verify that the UI files in dist/data are exact projections of the canonical JSON-LD graph."""

from __future__ import annotations

from .build import dist_dir
from .knowledge_graph import project_catalog, project_graph, project_languages, validate_knowledge_graph
from .lib import read_json


def main(argv: list[str]) -> int:
    data = dist_dir() / "data"
    graph = read_json(data / "knowledge-graph.jsonld")
    errors = validate_knowledge_graph(graph)
    if errors:
        raise SystemExit("\n".join(errors[:20]))
    projection = project_graph(graph)
    if projection != read_json(data / "graph.json"):
        raise SystemExit("UI graph must be an exact projection of the JSON-LD graph")
    catalog = read_json(data / "catalog.json")
    ids = {n["id"] for n in projection["nodes"]}
    if not all(r["id"] in ids for r in catalog["records"]):
        raise SystemExit("Every catalog resource must have a graph identity")
    print(f"Graph verified: {len(graph['@graph'])} entities/assertions; {len(projection['nodes'])} display nodes; {len(projection['links'])} links.")
    if project_catalog(graph) != catalog["records"]:
        raise SystemExit("Catalog must be an exact graph projection")
    if project_languages(graph) != read_json(data / "languages.json")["languages"]:
        raise SystemExit("Language registry must be an exact graph projection")
    return 0
