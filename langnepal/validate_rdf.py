"""Full standards validation of dist/data/knowledge-graph.jsonld: JSON Schema, RDF parsing and SHACL.

Requires the optional dependencies: pip install ".[graph]"
"""

from __future__ import annotations

import json

from .build import dist_dir
from .lib import p


def main(argv: list[str]) -> int:
    from jsonschema import Draft202012Validator, FormatChecker
    from pyshacl import validate
    from rdflib import Dataset, Graph

    document = json.loads((dist_dir() / "data/knowledge-graph.jsonld").read_text(encoding="utf-8"))
    schema = json.loads(p("schema/graph.schema.json").read_text(encoding="utf-8"))
    Draft202012Validator.check_schema(schema)
    Draft202012Validator(schema, format_checker=FormatChecker()).validate(document)
    print("JSON Schema validation passed", flush=True)
    dataset = Dataset().parse(data=json.dumps(document), format="json-ld")
    graph = Graph()
    for subject, predicate, obj, _ in dataset.quads((None, None, None, None)):
        graph.add((subject, predicate, obj))
    if len(graph) < len(document["@graph"]):
        raise SystemExit("RDF validation did not load the complete named graph")
    print(f"Parsed {len(graph)} RDF triples", flush=True)
    shapes = Graph().parse(p("schema/shapes.ttl"), format="turtle")
    conforms, _, report = validate(graph, shacl_graph=shapes, inference="none", abort_on_first=False)
    if not conforms:
        raise SystemExit(report)
    print("SHACL validation passed", flush=True)
    return 0
