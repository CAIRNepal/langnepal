# Lanepal research data model

The **data** is a knowledge graph. Catalog cards, search, language pages, CSV files and interactive networks are projections of shared identities and assertions; website sections are not graph entities.

The build normalizes harvested records, enrichment and reviewed submissions into `knowledge-graph.jsonld`. It then derives `catalog.json`, `catalog.csv`, detailed record JSON, `languages.json` and the smaller interactive `graph.json` from this graph. Computed statistics remain derived aggregates. Lossless source metadata is retained as RDF JSON literals alongside typed relationships, allowing a search-oriented projection without discarding upstream fields.

## Application profile 1.0.0

- [PROV-O](https://www.w3.org/TR/prov-o/): entities, activities, agents, attribution, derivation and generation.
- [DCAT 3](https://www.w3.org/TR/vocab-dcat-3/): catalogs, catalog records, datasets, distributions and versions.
- [DataCite 4.7](https://schema.datacite.org/meta/kernel-4.7/): release citation-metadata crosswalk. Existing DOI identifiers use the [SPAR DataCite ontology](https://sparontologies.github.io/datacite/current/datacite.html); that ontology is distinct from DataCite's deposit schema.
- Dublin Core: titles, descriptions, languages, references and rights.
- Schema.org: scholarly articles and software; SKOS: languages, families and task concepts.

The versioned `schema/` directory contains a JSON-LD context, JSON Schema, vocabulary and SHACL shapes. `python -m langnepal check-graph` checks identity uniqueness, graph references, assertion requirements and exact projection parity. The release pipeline also runs `python -m langnepal validate-rdf`: JSON Schema validation, RDF parsing of all named-graph contents and SHACL validation. This validates the application profile without claiming full OWL inference or DataCite DOI-deposit validation.

## Entities and relations

| Entity / assertion | Representation |
| --- | --- |
| Language | `dct:LinguisticSystem`, `skos:Concept`; ISO code, native name, family and registry metadata |
| Dataset / corpus | `dcat:Dataset` |
| Model | `schema:SoftwareSourceCode`, `lan:Model` |
| Paper | `schema:ScholarlyArticle` |
| Task | `skos:Concept`; `lan:forTask` from resource |
| Uploader | `prov:Agent`, `lan:Uploader`; `lan:uploadedBy`, deliberately not creator |
| Catalog record | `dcat:CatalogRecord`, `prov:Entity`; content-addressed record identity |
| Metadata activity | `prov:Activity`; actor, time and source evidence where known |
| Source evidence | `prov:Entity`; original source URL, pinned upstream URL when available |
| Documentation fact | `rdf:Statement`, `prov:Entity`, `lan:DocumentedFact`; extracted value, method and source |
| Resource connection | Reified `rdf:Statement`, `lan:RelationAssertion`; subject, predicate, object, review state and evidence |
| Data snapshot | `dcat:Dataset`, `prov:Collection`; membership of catalog records |
| Release metadata | `lan:Release`; versioned snapshot and downloadable graph distribution |

A model `lan:trainedOn` a dataset; a dataset `schema:subjectOf` a paper; resource derivations use `prov:wasDerivedFrom`. The UI network is a smaller projection of these relationships. It does not show all provenance nodes.

Creator names from source metadata are retained without inventing verified identities or ORCIDs. Hub uploaders are not automatically treated as authors. Paper language links inherited from linked resources are explicitly qualified. Automatically extracted paper relations remain unreviewed or auto-reviewed according to their source metadata; they are not represented as human-confirmed facts.

## Identity, evidence, and rights

The namespace is `https://cairnepal.github.io/langnepal/`; local entity IRIs live under `id/`. These are stable identifiers, not a claim that every entity has an individually served RDF endpoint. The published JSON-LD graph resolves their descriptions. Schema files are served under `schema/v1/`.

Resource IDs are stable across releases. Catalog-record IDs hash their full metadata, so a changed description or provenance history creates a new record version. Build activities identify the actual source commit and build time. A release bundles the graph with all detailed record files, preserving its evidence even when live sources change.

CC0 applies to **Lanepal metadata**, not the referenced corpora, models or papers. Figures exported from the site (SVG, PNG, PDF) are licensed [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/): reuse requires attribution. Each file carries its license and a ready-made citation in its metadata, and the site's **Cite** button copies it. Source licenses are retained separately. Release metadata does not assign CAIR-Nepal authorship to third-party resources.

## DataCite and citation

Every release includes `datacite.json` with creators, title, publisher, publication year, resource type, version, alternate URL identifier, rights and source/version relations. It is a **DataCite 4.7-aligned metadata draft**, not a deposited or XSD-validated registration: a registered DOI is absent and must not be invented. Existing resource DOIs are preserved in the graph. A DOI deposit would require a repository/registration service and a real assigned DOI.

Cite an immutable release URL and version, not the rolling `data/catalog.json` path. Release notes provide a ready-to-use citation.
