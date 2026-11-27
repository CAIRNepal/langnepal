"""Canonical JSON-LD knowledge graph (PROV-O, DCAT, DataCite) and its derived projections.

Identifiers are content digests of JSON.stringify output, reproduced exactly by ``jsjson.stringify``
so graph IRIs stay stable across the Node → Python migration.
"""

from __future__ import annotations

import hashlib
import re
from typing import Any

from .jsjson import UNDEF, encode_uri_component, iso, js_or, parse_date, stringify, truthy

SCHEMA_VERSION = "1.0.0"
BASE = "https://cairnepal.github.io/langnepal/"
NS = f"{BASE}schema/v1/terms/"
CONTEXT = {
    "prov": "http://www.w3.org/ns/prov#", "dcat": "http://www.w3.org/ns/dcat#", "dct": "http://purl.org/dc/terms/",
    "datacite": "http://purl.org/spar/datacite/", "literal": "http://www.essepuntato.it/2010/06/literalreification/",
    "schema": "https://schema.org/", "rdf": "http://www.w3.org/1999/02/22-rdf-syntax-ns#",
    "rdfs": "http://www.w3.org/2000/01/rdf-schema#", "skos": "http://www.w3.org/2004/02/skos/core#",
    "xsd": "http://www.w3.org/2001/XMLSchema#", "spdx": "http://spdx.org/rdf/terms#", "lan": NS,
}
_AGENT_SOFTWARE = re.compile(r"scripts/|langnepal|sync|bot", re.I)


def digest(x: Any) -> str:
    text = x if isinstance(x, str) else stringify(x)
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def ref(i: str) -> dict:
    return {"@id": i}


def literal(value: Any) -> dict:
    return {"@value": value, "@type": "@json"}


def iri(kind: str, key: str) -> str:
    return f"{BASE}id/{kind}/{encode_uri_component(key)}"


def is_url(v: Any) -> bool:
    return isinstance(v, str) and bool(re.match(r"https?://", v, re.I))


def build_knowledge_graph(*, graph: dict, records: list[dict], languages: list[dict], catalog: list[dict] | None = None,
                          build: dict, releases: list[dict] | None = None, release: dict | None = None) -> dict:
    catalog = catalog or []
    releases = releases or []
    nodes: dict[str, dict] = {}

    def put(n: dict) -> str:
        prior = nodes.get(n["@id"])
        nodes[n["@id"]] = {**prior, **n} if prior is not None else n
        return n["@id"]

    def source(u: Any) -> dict | None:
        if not is_url(u):
            return None
        if u not in nodes:
            put({"@id": u, "@type": ["prov:Entity", "lan:Source"], "dct:title": u})
        return ref(u)

    def agent(name: str, software: bool = False) -> dict:
        i = iri("agent", name)
        put({"@id": i, "@type": ["prov:Agent", "prov:SoftwareAgent" if software else "lan:UnclassifiedAgent"], "schema:name": name})
        return ref(i)

    commit = build.get("commit")
    bot = agent("Lanepal graph builder", True)
    activity = iri("build", f"{commit or 'local'}:{build['built_at']}")
    act = {"@id": activity, "@type": ["prov:Activity"], "prov:endedAtTime": {"@value": build["built_at"], "@type": "xsd:dateTime"}, "prov:wasAssociatedWith": bot}
    if commit:
        act["prov:used"] = source(f"https://github.com/{build['repo']}/tree/{commit}")
    put(act)
    collection = iri("catalog", "lanepal")
    put({"@id": collection, "@type": ["dcat:Catalog", "prov:Collection"], "dct:title": "Lanepal knowledge graph",
         "dct:license": source("https://creativecommons.org/publicdomain/zero/1.0/"), "dct:conformsTo": source(f"{BASE}schema/v1/graph.schema.json")})

    ids = {n["id"]: iri(n["kind"], n["id"]) for n in graph["nodes"]}
    types = {"language": ["dct:LinguisticSystem", "skos:Concept"], "dataset": ["dcat:Dataset"], "model": ["schema:SoftwareSourceCode", "lan:Model"],
             "paper": ["schema:ScholarlyArticle"], "task": ["skos:Concept"], "creator": ["prov:Agent", "lan:Uploader"]}
    for n in graph["nodes"]:
        put({"@id": ids[n["id"]], "@type": types.get(n["kind"]) or ["prov:Entity"], "dct:title": n["label"], "lan:legacyId": n["id"], "lan:nodeKind": n["kind"], "lan:visualization": literal(n)})

    for lang in languages:
        i = ids.get(f"lang:{lang['code']}")
        if not i:
            continue
        family = iri("family", lang["family"])
        put({"@id": family, "@type": ["skos:Concept", "lan:LanguageFamily"], "skos:prefLabel": lang["family"]})
        nodes[i].update({"skos:prefLabel": lang["name"], "skos:altLabel": lang.get("native", UNDEF), "dct:identifier": lang["code"],
                         "lan:languageFamily": ref(family), "lan:registryMetadata": literal(lang),
                         "prov:wasDerivedFrom": source(f"https://github.com/{build['repo']}/blob/{commit or 'main'}/data/languages.json")})

    record_map = {r["id"]: r for r in records}
    catalog_map = {r["id"]: r for r in catalog}
    snapshots: list[dict] = []
    for r in records:
        rid = ids.get(r["id"])
        if not rid:
            continue
        entity = nodes[rid]
        entity["dct:description"] = r.get("description") or ""
        if is_url(r.get("url")):
            entity["schema:url"] = ref(r["url"])
        if truthy(r.get("license")):
            entity["dct:rights"] = r["license"]
        snapshot = iri("record", f"{r['id']}:{digest(r)}")
        snapshots.append(ref(snapshot))
        provenance = r.get("provenance") or {}
        snap = {"@id": snapshot, "@type": ["dcat:CatalogRecord", "prov:Entity"], "dct:title": f"Catalog record: {r.get('title')}",
                "dct:references": ref(rid), "prov:wasGeneratedBy": ref(activity), "lan:sourceRecord": literal(r)}
        if r["id"] in catalog_map:
            snap["lan:catalogView"] = literal(catalog_map[r["id"]])
        if is_url(provenance.get("source_url")):
            snap["prov:wasDerivedFrom"] = source(provenance["source_url"])
        put(snap)
        entity["lan:catalogRecord"] = ref(snapshot)

        raw_creators = js_or(r.get("creators"), (r.get("paper") or {}).get("authors"), [])
        creators = [v if isinstance(v, str) else (v or {}).get("name") for v in raw_creators]
        creators = [c for c in creators if truthy(c)]
        if creators:
            refs = []
            for position, name in enumerate(creators):
                cid = iri("creator", f"{r['id']}:{position}:{name}")
                put({"@id": cid, "@type": ["prov:Agent", "lan:UnclassifiedAgent"], "schema:name": name,
                     "lan:qualification": "Name from source metadata; no cross-resource identity resolution is asserted."})
                refs.append(ref(cid))
            entity["dct:creator"] = refs

        doi = js_or(r.get("doi"), (r.get("paper") or {}).get("doi"))
        if truthy(doi):
            normalized = re.sub(r"^https?://(?:dx\.)?doi.org/", "", str(doi), flags=re.I)
            ident = iri("identifier", f"doi:{normalized}")
            put({"@id": ident, "@type": ["datacite:ResourceIdentifier"], "datacite:usesIdentifierScheme": ref("datacite:doi"), "literal:hasLiteralValue": normalized})
            entity["datacite:hasIdentifier"] = ref(ident)

        # Documentation assertions are separate from claims about underlying resource authorship.
        for key, fact in (r.get("documentation") or {}).items():
            if not isinstance(fact, dict) or fact.get("value") is None or fact.get("value") is UNDEF:
                continue
            aid = iri("assertion", digest([snapshot, key, fact]))
            node = {"@id": aid, "@type": ["rdf:Statement", "prov:Entity", "lan:DocumentedFact"], "rdf:subject": ref(rid),
                    "rdf:predicate": ref(f"lan:documented_{key}"), "rdf:object": literal(fact["value"]),
                    "lan:extractionMethod": fact.get("via") or "unspecified", "prov:wasGeneratedBy": ref(activity)}
            if is_url(fact.get("source")):
                node["prov:wasDerivedFrom"] = source(fact["source"])
            put(node)

        events = []
        for event in provenance.get("history") or []:
            eid = iri("activity", digest([r["id"], event]))
            events.append(ref(eid))
            node = {"@id": eid, "@type": ["prov:Activity"], "dct:title": event.get("action") or "Recorded activity", "lan:eventMetadata": literal(event)}
            if truthy(event.get("agent")):
                node["prov:wasAssociatedWith"] = agent(str(event["agent"]), bool(_AGENT_SOFTWARE.search(str(event["agent"]))))
            when = parse_date(event.get("at")) if truthy(event.get("at")) else None
            if when is not None:
                node["prov:endedAtTime"] = {"@value": iso(when), "@type": "xsd:dateTime"}
            if is_url(event.get("ref")):
                node["prov:used"] = source(event["ref"])
            put(node)
        if events:
            nodes[snapshot]["lan:recordedActivity"] = events

    predicates = {"in_language": "dct:language", "for_task": "lan:forTask", "created_by": "lan:uploadedBy", "described_in": "schema:subjectOf",
                  "trained_on": "lan:trainedOn", "derived_from": "prov:wasDerivedFrom"}
    for index, edge in enumerate(graph["links"]):
        s, o = ids.get(edge["source"]), ids.get(edge["target"])
        if not s or not o:
            raise ValueError(f"Unresolved graph edge {edge['source']} -> {edge['target']}")
        predicate = predicates.get(edge["kind"])
        if not predicate:
            raise ValueError(f"Unmapped edge {edge['kind']}")
        nodes[s].setdefault(predicate, []).append(ref(o))
        record = record_map.get(edge["source"])
        paper_relation = None
        if edge["kind"] == "described_in":
            paper_relation = next((pp for pp in (record or {}).get("papers") or [] if f"paper:{pp['id']}" == edge["target"]), None)
        evidence = [source(u) for u in ((paper_relation or {}).get("evidence") or {}).get("source_urls") or []]
        evidence = [e for e in evidence if e]
        rec_src = ((record or {}).get("provenance") or {}).get("source_url")
        if not evidence and is_url(rec_src):
            evidence.append(source(rec_src))
        review = ((paper_relation or {}).get("review") or {}).get("status")
        assertion = {"@id": iri("edge", digest([edge, index])), "@type": ["rdf:Statement", "prov:Entity", "lan:RelationAssertion"],
                     "rdf:subject": ref(s), "rdf:predicate": ref(predicate), "rdf:object": ref(o), "prov:wasGeneratedBy": ref(activity),
                     "lan:edgeKind": edge["kind"], "lan:edgeMetadata": literal(edge),
                     "lan:reviewStatus": review if truthy(review) else (edge.get("review") if truthy(edge.get("review")) else "unreviewed")}
        if evidence:
            assertion["prov:wasDerivedFrom"] = evidence
        asserted_by = (paper_relation or {}).get("asserted_by") or {}
        if truthy(asserted_by.get("name")):
            assertion["prov:wasAttributedTo"] = agent(asserted_by["name"], asserted_by.get("type") != "human")
        if paper_relation is not None and paper_relation.get("confidence") is not None:
            assertion["lan:confidence"] = paper_relation["confidence"]
        if edge["kind"] == "in_language" and (record or {}).get("type") == "paper":
            assertion["lan:qualification"] = "Language inherited from linked resources; not asserted by the paper."
        put(assertion)

    version = (release or {}).get("version")
    snapshot = iri("snapshot", version or f"{commit or 'local'}:{build['built_at']}")
    put({"@id": snapshot, "@type": ["dcat:Dataset", "prov:Collection", "lan:GraphSnapshot"], "dct:title": f"Lanepal {version}" if release else "Lanepal working graph snapshot",
         "prov:wasGeneratedBy": ref(activity), "prov:hadMember": snapshots, "dct:isVersionOf": ref(collection), "dcat:version": version or f"schema-{SCHEMA_VERSION}"})
    nodes[collection]["dcat:record"] = snapshots
    nodes[collection]["dcat:dataset"] = [ref(snapshot)]
    for rel in [*releases, *([release] if release else [])]:
        rid = iri("release", rel["version"])
        distribution = iri("distribution", f"{rel['version']}:knowledge-graph.jsonld")
        node = {"@id": rid, "@type": ["dcat:Dataset", "prov:Collection", "lan:Release"], "dct:title": f"Lanepal {rel['version']}", "dcat:version": rel["version"],
                "lan:channel": rel.get("channel", UNDEF), "dct:isVersionOf": ref(collection), "dcat:distribution": ref(distribution)}
        if truthy(rel.get("source_commit")):
            node["prov:wasDerivedFrom"] = source(f"https://github.com/{build['repo']}/tree/{rel['source_commit']}")
        if version is not None and version == rel["version"]:
            node["prov:hadMember"] = [ref(snapshot)]
        put(node)
        put({"@id": distribution, "@type": ["dcat:Distribution", "prov:Entity"], "dct:title": f"Knowledge graph {rel['version']}",
             "dcat:downloadURL": ref(f"https://github.com/{build['repo']}/releases/download/v{rel['version']}/knowledge-graph.jsonld"),
             "dcat:mediaType": ref("https://www.iana.org/assignments/media-types/application/ld+json")})
    return {"@context": CONTEXT, "@id": snapshot, "@type": "prov:Bundle", "lan:schemaVersion": SCHEMA_VERSION, "@graph": list(nodes.values())}


def validate_knowledge_graph(doc: dict) -> list[str]:
    errors: list[str] = []
    if doc.get("lan:schemaVersion") != SCHEMA_VERSION:
        errors.append("Unsupported schema version")
    graph = doc.get("@graph")
    if not isinstance(graph, list):
        return ["Missing @graph"]
    ids: set[str] = set()
    for n in graph:
        nid = n.get("@id") or ""
        if not re.match(r"https?://", nid):
            errors.append(f"Non-absolute node ID: {n.get('@id')}")
        if nid in ids:
            errors.append(f"Duplicate ID: {n.get('@id')}")
        ids.add(nid)
        if not isinstance(n.get("@type"), list) or not n["@type"]:
            errors.append(f"Missing type: {n.get('@id')}")
    local = f"{BASE}id/"

    def local_ref(v: Any) -> None:
        if not v or not isinstance(v, (dict, list)) or (isinstance(v, dict) and "@value" in v):
            return
        if isinstance(v, list):
            for x in v:
                local_ref(x)
            return
        vid = v.get("@id")
        if isinstance(vid, str) and vid.startswith(local) and vid not in ids:
            errors.append(f"Dangling ID: {vid}")
        for x in v.values():
            local_ref(x)

    for n in graph:
        for x in n.values():
            local_ref(x)
        if "rdf:Statement" in (n.get("@type") or []):
            for k in ["rdf:subject", "rdf:predicate", "rdf:object", "prov:wasGeneratedBy"]:
                if not n.get(k):
                    errors.append(f"Assertion missing {k}")
        conf = n.get("lan:confidence")
        if conf is not None and (conf < 0 or conf > 1):
            errors.append("Confidence outside [0,1]")
    return errors


def project_graph(doc: dict) -> dict:
    nodes = [n["lan:visualization"]["@value"] for n in doc["@graph"] if n.get("lan:visualization")]
    links = [n["lan:edgeMetadata"]["@value"] for n in doc["@graph"] if n.get("lan:edgeMetadata")]
    return {"nodes": nodes, "links": links, "schema_version": SCHEMA_VERSION, "source": "knowledge-graph.jsonld",
            "note": "Interactive projection of the canonical JSON-LD graph. Provenance, assertions, releases and identifiers remain in the full graph."}


def project_catalog(doc: dict) -> list[dict]:
    return [n["lan:catalogView"]["@value"] for n in doc["@graph"] if n.get("lan:catalogView")]


def project_records(doc: dict) -> list[dict]:
    return [n["lan:sourceRecord"]["@value"] for n in doc["@graph"] if n.get("lan:sourceRecord")]


def project_languages(doc: dict) -> list[dict]:
    return [n["lan:registryMetadata"]["@value"] for n in doc["@graph"] if n.get("lan:registryMetadata")]
