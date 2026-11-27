import copy

from langnepal.knowledge_graph import build_knowledge_graph, project_catalog, project_graph, project_languages, validate_knowledge_graph

BUILD = {"commit": "abc123", "repo": "CAIRNepal/langnepal", "built_at": "2026-11-27T06:00:00Z"}
RECORDS = [
    {"id": "hf:a", "title": "Example dataset", "type": "dataset", "license": "cc-by-4.0", "provenance": {"source_url": "https://example.org/dataset", "history": []},
     "documentation": {"license": {"value": "cc-by-4.0", "source": "https://example.org/card", "via": "metadata"}}},
    {"id": "paper:b", "title": "Example paper", "type": "paper", "doi": "10.1234/example", "provenance": {"source_url": "https://example.org/paper"}},
]
GRAPH = {"nodes": [{"id": "lang:new", "kind": "language", "label": "Nepal Bhasa", "code": "new"}, {"id": "hf:a", "kind": "dataset", "label": "Example dataset"},
                   {"id": "paper:b", "kind": "paper", "label": "Example paper"}],
         "links": [{"source": "hf:a", "target": "lang:new", "kind": "in_language"}, {"source": "paper:b", "target": "lang:new", "kind": "in_language"},
                   {"source": "hf:a", "target": "paper:b", "kind": "described_in"}]}
LANGUAGES = [{"code": "new", "name": "Nepal Bhasa", "native": "नेपाल भाषा", "family": "Sino-Tibetan"}]


def make():
    return build_knowledge_graph(graph=GRAPH, records=RECORDS, languages=LANGUAGES, catalog=[{"id": "hf:a", "title": "Example dataset"}], build=BUILD)


def test_graph_preserves_catalog_languages_and_edges():
    kg = make()
    assert validate_knowledge_graph(kg) == []
    assert project_graph(kg)["links"] == GRAPH["links"]
    assert project_catalog(kg) == [{"id": "hf:a", "title": "Example dataset"}]
    assert project_languages(kg) == LANGUAGES


def test_paper_language_claims_are_qualified_and_documentation_keeps_evidence():
    kg = make()
    assertions = [n for n in kg["@graph"] if "rdf:Statement" in n["@type"]]
    assert any("inherited" in (n.get("lan:qualification") or "") for n in assertions)
    assert any((n.get("prov:wasDerivedFrom") or {}).get("@id") == "https://example.org/card" for n in assertions if isinstance(n.get("prov:wasDerivedFrom"), dict))
    assert any(n.get("literal:hasLiteralValue") == "10.1234/example" for n in kg["@graph"])


def test_rejects_dangling_references_and_duplicate_ids():
    kg = make()
    kg["@graph"].append(kg["@graph"][0])
    assert any("Duplicate" in x for x in validate_knowledge_graph(kg))
    clean = make()
    clean["@graph"] = [n for n in clean["@graph"] if "prov:Activity" not in n["@type"]]
    assert any("Dangling" in x for x in validate_knowledge_graph(clean))


def test_record_identity_changes_with_metadata_while_resource_identity_is_stable():
    before = make()
    changed = copy.deepcopy(RECORDS)
    changed[0]["title"] = "Revised"
    after = build_knowledge_graph(graph=GRAPH, records=changed, languages=LANGUAGES, build=BUILD)
    records_of = lambda kg: [n["@id"] for n in kg["@graph"] if "dcat:CatalogRecord" in n["@type"]]  # noqa: E731
    assert records_of(before)[0] != records_of(after)[0]
    resource = lambda kg: next(n["@id"] for n in kg["@graph"] if n.get("lan:legacyId") == "hf:a")  # noqa: E731
    assert resource(before) == resource(after)


def test_release_snapshots_without_inventing_a_doi():
    kg = build_knowledge_graph(graph=GRAPH, records=[], languages=LANGUAGES, build=BUILD, release={"version": "1.0.0", "channel": "stable", "source_commit": "abc123"})
    assert validate_knowledge_graph(kg) == []
    assert any("lan:Release" in n["@type"] for n in kg["@graph"])
    assert not any("datacite:ResourceIdentifier" in n["@type"] for n in kg["@graph"])
