import { readJSON,p } from './lib.mjs';
import { validateKnowledgeGraph,projectGraph,projectCatalog,projectLanguages } from './knowledge-graph.mjs';
import assert from 'node:assert/strict';
const graph=readJSON(p('dist/data/knowledge-graph.jsonld'));
const errors=validateKnowledgeGraph(graph);assert.equal(errors.length,0,errors.slice(0,20).join('\n'));
const projection=projectGraph(graph),ui=readJSON(p('dist/data/graph.json'));
assert.deepEqual(projection,ui,'UI graph must be an exact projection of the JSON-LD graph');
const catalog=readJSON(p('dist/data/catalog.json'));
const ids=new Set(projection.nodes.map(n=>n.id));
assert(catalog.records.every(r=>ids.has(r.id)),'Every catalog resource must have a graph identity');
console.log(`Graph verified: ${graph['@graph'].length} entities/assertions; ${projection.nodes.length} display nodes; ${projection.links.length} links.`);

assert.deepEqual(projectCatalog(graph),catalog.records,'Catalog must be an exact graph projection');
assert.deepEqual(projectLanguages(graph),readJSON(p('dist/data/languages.json')).languages,'Language registry must be an exact graph projection');
