"""Optional full standards validation; install requirements-graph.txt first."""
import json
from pathlib import Path
from jsonschema import Draft202012Validator, FormatChecker
from rdflib import Graph, Dataset
from pyshacl import validate
root=Path(__file__).resolve().parents[1]
document=json.loads((root/'dist/data/knowledge-graph.jsonld').read_text())
schema=json.loads((root/'schema/graph.schema.json').read_text())
Draft202012Validator.check_schema(schema)
Draft202012Validator(schema,format_checker=FormatChecker()).validate(document)
print('JSON Schema validation passed',flush=True)
dataset=Dataset().parse(data=json.dumps(document),format='json-ld')
graph=Graph()
for subject,predicate,obj,_ in dataset.quads((None,None,None,None)):
    graph.add((subject,predicate,obj))
if len(graph) < len(document['@graph']):
    raise SystemExit('RDF validation did not load the complete named graph')
print(f'Parsed {len(graph)} RDF triples',flush=True)
shapes=Graph().parse(root/'schema/shapes.ttl',format='turtle')
conforms,_,report=validate(graph,shacl_graph=shapes,inference='none',abort_on_first=False)
if not conforms: raise SystemExit(report)
print('SHACL validation passed',flush=True)
