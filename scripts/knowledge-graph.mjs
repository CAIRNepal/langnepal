import { createHash } from 'node:crypto';
export const SCHEMA_VERSION = '1.0.0';
export const BASE = 'https://cairnepal.github.io/langnepal/';
export const NS = `${BASE}schema/v1/terms/`;
export const CONTEXT = {
  prov:'http://www.w3.org/ns/prov#',dcat:'http://www.w3.org/ns/dcat#',dct:'http://purl.org/dc/terms/',
  datacite:'http://purl.org/spar/datacite/',literal:'http://www.essepuntato.it/2010/06/literalreification/',
  schema:'https://schema.org/',rdf:'http://www.w3.org/1999/02/22-rdf-syntax-ns#',
  rdfs:'http://www.w3.org/2000/01/rdf-schema#',skos:'http://www.w3.org/2004/02/skos/core#',
  xsd:'http://www.w3.org/2001/XMLSchema#',spdx:'http://spdx.org/rdf/terms#',lan:NS,
};
const digest = x => createHash('sha256').update(typeof x==='string'?x:JSON.stringify(x)).digest('hex');
const ref = id => ({'@id':id});
const literal = value => ({'@value':value,'@type':'@json'});
const iri = (kind,key) => `${BASE}id/${kind}/${encodeURIComponent(key)}`;
const url = v => typeof v==='string' && /^https?:\/\//i.test(v);
export function buildKnowledgeGraph({graph, records, languages, catalog=[], build, releases=[], release=null}) {
  const nodes = new Map();
  const put = n => { const prior=nodes.get(n['@id']); nodes.set(n['@id'],prior?{...prior,...n}:n);return n['@id']; };
  const source = u => { if(!url(u)) return null; if(!nodes.has(u))put({'@id':u,'@type':['prov:Entity','lan:Source'],'dct:title':u});return ref(u); };
  const agent = (name,software=false) => {const id=iri('agent',name);put({'@id':id,'@type':['prov:Agent',software?'prov:SoftwareAgent':'lan:UnclassifiedAgent'],'schema:name':name});return ref(id);};
  const bot=agent('Lanepal graph builder',true);
  const activity=iri('build',`${build.commit||'local'}:${build.built_at}`);
  put({'@id':activity,'@type':['prov:Activity'],'prov:endedAtTime':{'@value':build.built_at,'@type':'xsd:dateTime'},'prov:wasAssociatedWith':bot,...(build.commit?{'prov:used':source(`https://github.com/${build.repo}/tree/${build.commit}`)}:{})});
  const collection=iri('catalog','lanepal');
  put({'@id':collection,'@type':['dcat:Catalog','prov:Collection'],'dct:title':'Lanepal knowledge graph','dct:license':source('https://creativecommons.org/publicdomain/zero/1.0/'),'dct:conformsTo':source(`${BASE}schema/v1/graph.schema.json`)});
  const ids = new Map(graph.nodes.map(n=>[n.id,iri(n.kind,n.id)]));
  const types={language:['dct:LinguisticSystem','skos:Concept'],dataset:['dcat:Dataset'],model:['schema:SoftwareSourceCode','lan:Model'],paper:['schema:ScholarlyArticle'],task:['skos:Concept'],creator:['prov:Agent','lan:Uploader']};
  for(const n of graph.nodes) {
    put({'@id':ids.get(n.id),'@type':types[n.kind]||['prov:Entity'],'dct:title':n.label,'lan:legacyId':n.id,'lan:nodeKind':n.kind,'lan:visualization':literal(n)});
  }
  for(const l of languages) {
    const id=ids.get(`lang:${l.code}`);if(!id)continue;
    const family=iri('family',l.family);put({'@id':family,'@type':['skos:Concept','lan:LanguageFamily'],'skos:prefLabel':l.family});
    Object.assign(nodes.get(id),{'skos:prefLabel':l.name,'skos:altLabel':l.native,'dct:identifier':l.code,'lan:languageFamily':ref(family),'lan:registryMetadata':literal(l),'prov:wasDerivedFrom':source(`https://github.com/${build.repo}/blob/${build.commit||'main'}/data/languages.json`)});
  }
  const recordMap=new Map(records.map(r=>[r.id,r]));
  const catalogMap=new Map(catalog.map(r=>[r.id,r]));
  const snapshots=[];
  for(const r of records) {
    const rid=ids.get(r.id); if(!rid)continue;
    const entity=nodes.get(rid);
    entity['dct:description']=r.description||'';
    if(url(r.url))entity['schema:url']=ref(r.url);
    if(r.license)entity['dct:rights']=r.license;
    const snapshot=iri('record',`${r.id}:${digest(r)}`);snapshots.push(ref(snapshot));
    const provenance=r.provenance||{};
    put({'@id':snapshot,'@type':['dcat:CatalogRecord','prov:Entity'],'dct:title':`Catalog record: ${r.title}`,'dct:references':ref(rid),'prov:wasGeneratedBy':ref(activity),'lan:sourceRecord':literal(r),...(catalogMap.has(r.id)?{'lan:catalogView':literal(catalogMap.get(r.id))}:{}),...(url(provenance.source_url)?{'prov:wasDerivedFrom':source(provenance.source_url)}:{})});
    entity['lan:catalogRecord']=ref(snapshot);
    const creators = (r.creators || r.paper?.authors || []).map(value => typeof value === 'string' ? value : value?.name).filter(Boolean);
    if (creators.length) entity['dct:creator'] = creators.map((name, position) => {
      const id = iri('creator', `${r.id}:${position}:${name}`);
      put({'@id':id,'@type':['prov:Agent','lan:UnclassifiedAgent'],'schema:name':name,'lan:qualification':'Name from source metadata; no cross-resource identity resolution is asserted.'});
      return ref(id);
    });
    const doi=r.doi||r.paper?.doi;
    if(doi) {const normalized=String(doi).replace(/^https?:\/\/(?:dx\.)?doi.org\//i,'');const ident=iri('identifier',`doi:${normalized}`);put({'@id':ident,'@type':['datacite:ResourceIdentifier'],'datacite:usesIdentifierScheme':ref('datacite:doi'),'literal:hasLiteralValue':normalized});entity['datacite:hasIdentifier']=ref(ident);}
    // Documentation assertions are separate from claims about underlying resource authorship.
    for(const [key,fact] of Object.entries(r.documentation||{})) {
      if(!fact||fact.value==null)continue;
      const id=iri('assertion',digest([snapshot,key,fact]));
      put({'@id':id,'@type':['rdf:Statement','prov:Entity','lan:DocumentedFact'],'rdf:subject':ref(rid),'rdf:predicate':ref(`lan:documented_${key}`),'rdf:object':literal(fact.value),'lan:extractionMethod':fact.via||'unspecified','prov:wasGeneratedBy':ref(activity),...(url(fact.source)?{'prov:wasDerivedFrom':source(fact.source)}:{})});
    }
    const events=[];
    for(const event of provenance.history||[]) {
      const eid=iri('activity',digest([r.id,event]));events.push(ref(eid));
      put({'@id':eid,'@type':['prov:Activity'],'dct:title':event.action||'Recorded activity','lan:eventMetadata':literal(event),...(event.agent?{'prov:wasAssociatedWith':agent(String(event.agent),/scripts\/|sync|bot/i.test(String(event.agent)))}:{}),...(event.at&&!Number.isNaN(Date.parse(event.at))?{'prov:endedAtTime':{'@value':new Date(event.at).toISOString(),'@type':'xsd:dateTime'}}:{}),...(url(event.ref)?{'prov:used':source(event.ref)}:{})});
    }
    if(events.length)nodes.get(snapshot)['lan:recordedActivity']=events;
  }
  const predicates={in_language:'dct:language',for_task:'lan:forTask',created_by:'lan:uploadedBy',described_in:'schema:subjectOf',trained_on:'lan:trainedOn',derived_from:'prov:wasDerivedFrom'};
  graph.links.forEach((edge,index)=>{
    const s=ids.get(edge.source),o=ids.get(edge.target); if(!s||!o)throw new Error(`Unresolved graph edge ${edge.source} -> ${edge.target}`);
    const predicate=predicates[edge.kind];if(!predicate)throw new Error(`Unmapped edge ${edge.kind}`);
    const subject=nodes.get(s); (subject[predicate] ||= []).push(ref(o));
    const record=recordMap.get(edge.source);
    const paperRelation=edge.kind==='described_in' ? (record?.papers||[]).find(p=>`paper:${p.id}`===edge.target) : null;
    const evidence=(paperRelation?.evidence?.source_urls||[]).map(source).filter(Boolean);
    if(!evidence.length && url(record?.provenance?.source_url))evidence.push(source(record.provenance.source_url));
    const assertion={'@id':iri('edge',digest([edge,index])),'@type':['rdf:Statement','prov:Entity','lan:RelationAssertion'],'rdf:subject':ref(s),'rdf:predicate':ref(predicate),'rdf:object':ref(o),'prov:wasGeneratedBy':ref(activity),'lan:edgeKind':edge.kind,'lan:edgeMetadata':literal(edge),'lan:reviewStatus':paperRelation?.review?.status||edge.review||'unreviewed'};
    if(evidence.length)assertion['prov:wasDerivedFrom']=evidence;
    if(paperRelation?.asserted_by?.name)assertion['prov:wasAttributedTo']=agent(paperRelation.asserted_by.name,paperRelation.asserted_by.type!=='human');
    if(paperRelation?.confidence!=null)assertion['lan:confidence']=paperRelation.confidence;
    if(edge.kind==='in_language'&&record?.type==='paper')assertion['lan:qualification']='Language inherited from linked resources; not asserted by the paper.';
    put(assertion);
  });
  const snapshot=iri('snapshot',release?.version||`${build.commit||'local'}:${build.built_at}`);
  put({'@id':snapshot,'@type':['dcat:Dataset','prov:Collection','lan:GraphSnapshot'],'dct:title':release?`Lanepal ${release.version}`:'Lanepal working graph snapshot','prov:wasGeneratedBy':ref(activity),'prov:hadMember':snapshots,'dct:isVersionOf':ref(collection),'dcat:version':release?.version||`schema-${SCHEMA_VERSION}`});
  nodes.get(collection)['dcat:record']=snapshots;
  nodes.get(collection)['dcat:dataset']=[ref(snapshot)];
  for(const rel of [...releases,...(release?[release]:[])]) {
    const id=iri('release',rel.version); const distribution=iri('distribution',`${rel.version}:knowledge-graph.jsonld`);
    put({'@id':id,'@type':['dcat:Dataset','prov:Collection','lan:Release'],'dct:title':`Lanepal ${rel.version}`,'dcat:version':rel.version,'lan:channel':rel.channel,'dct:isVersionOf':ref(collection),'dcat:distribution':ref(distribution),...(rel.source_commit?{'prov:wasDerivedFrom':source(`https://github.com/${build.repo}/tree/${rel.source_commit}`)}:{}),...(release?.version===rel.version?{'prov:hadMember':[ref(snapshot)]}:{})});
    put({'@id':distribution,'@type':['dcat:Distribution','prov:Entity'],'dct:title':`Knowledge graph ${rel.version}`,'dcat:downloadURL':ref(`https://github.com/${build.repo}/releases/download/v${rel.version}/knowledge-graph.jsonld`),'dcat:mediaType':ref('https://www.iana.org/assignments/media-types/application/ld+json')});
  }
  return {'@context':CONTEXT,'@id':snapshot,'@type':'prov:Bundle','lan:schemaVersion':SCHEMA_VERSION,'@graph':[...nodes.values()]};
}
export function validateKnowledgeGraph(doc) {
  const errors=[];
  if(doc['lan:schemaVersion']!==SCHEMA_VERSION)errors.push('Unsupported schema version');
  if(!Array.isArray(doc['@graph']))return ['Missing @graph'];
  const ids=new Set();
  for(const n of doc['@graph']) {if(!/^https?:\/\//.test(n['@id']||''))errors.push(`Non-absolute node ID: ${n['@id']}`);if(ids.has(n['@id']))errors.push(`Duplicate ID: ${n['@id']}`);ids.add(n['@id']);if(!Array.isArray(n['@type'])||!n['@type'].length)errors.push(`Missing type: ${n['@id']}`);}
  const localRef=(v)=>{if(!v||typeof v!=='object'||'@value'in v)return; if(Array.isArray(v)){v.forEach(localRef);return;}if(v['@id']?.startsWith(`${BASE}id/`)&&!ids.has(v['@id']))errors.push(`Dangling ID: ${v['@id']}`);Object.values(v).forEach(localRef);};
  for(const n of doc['@graph']) {
    Object.values(n).forEach(localRef);
    if(n['@type']?.includes('rdf:Statement'))for(const k of ['rdf:subject','rdf:predicate','rdf:object','prov:wasGeneratedBy'])if(!n[k])errors.push(`Assertion missing ${k}`);
    if(n['lan:confidence']!=null&&(n['lan:confidence']<0||n['lan:confidence']>1))errors.push('Confidence outside [0,1]');
  }
  return errors;
}
export function projectGraph(doc) {
  const nodes=doc['@graph'].filter(n=>n['lan:visualization']).map(n=>n['lan:visualization']['@value']);
  const links=doc['@graph'].filter(n=>n['lan:edgeMetadata']).map(n=>n['lan:edgeMetadata']['@value']);
  return {nodes,links,schema_version:SCHEMA_VERSION,source:'knowledge-graph.jsonld',note:'Interactive projection of the canonical JSON-LD graph. Provenance, assertions, releases and identifiers remain in the full graph.'};
}

export function projectCatalog(doc) { return doc['@graph'].filter(n=>n['lan:catalogView']).map(n=>n['lan:catalogView']['@value']); }
export function projectRecords(doc) { return doc['@graph'].filter(n=>n['lan:sourceRecord']).map(n=>n['lan:sourceRecord']['@value']); }
export function projectLanguages(doc) { return doc['@graph'].filter(n=>n['lan:registryMetadata']).map(n=>n['lan:registryMetadata']['@value']); }
