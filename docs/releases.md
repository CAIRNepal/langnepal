# Data releases

The nightly Hugging Face workflow is scheduled at **03:17 UTC daily**. It harvests, enriches, validates and commits data. On success, `Release knowledge graph` builds and validates snapshots. Failed refreshes do not trigger publication. GitHub schedules are best-effort and may start late.

`auto` publishes a nightly prerelease and, on the **first successful run of each UTC month**, a stable release. It also publishes an initial stable release when no stable history exists. Monthly releases freeze the same refreshed source revision, rather than triggering a second harvest.

## Version contract

The public compatibility contract is the versioned graph schema, identifiers, meanings of predicates and export structures; resource counts are not an API guarantee.

- Initial stable: `1.0.0`.
- Monthly snapshot: automatic MINOR bump, PATCH reset to zero (new data edition / compatible additions).
- Corrections-only stable release: manually select `patch`.
- Breaking schema contract: increase the schema major version; the planner forces a MAJOR release bump. Maintainers must classify semantic breaks; automation cannot infer all meaning changes.
- Nightly: next stable target plus `-nightly.YYYYMMDD.RUN_ID.ATTEMPT`, e.g. `1.1.0-nightly.20261202.12345.1`.

Nightly identifiers are unique per workflow run/attempt. Published assets are never overwritten by the pipeline. Draft uploads can be retried; a published release is recovered into the index instead of replaced. GitHub repository administrators can still change releases unless repository-side immutable-release protection is separately enabled.

## Files

`knowledge-graph.jsonld`, `graph.json`, `catalog.json`, `catalog.csv`, `languages.json`, `stats.json`, `release.json`, `datacite.json`, `data.tar.gz` and `SHA256SUMS`.

The archive additionally includes detailed record files, sync history, schema/context/SHACL/vocabulary and the prior release index. The current release is described by `release.json` and is present in the canonical graph. SHA-256 sums cover the published data assets and archive; they detect byte changes but are not cryptographic signatures.

## Local verification and publication

```sh
python -m pytest -q
python -m langnepal build
python -m langnepal check-graph
python -m langnepal validate-rdf            # needs: pip install ".[graph]"
python -m langnepal release --channel auto  # prepare .release/ locally; no upload/index change
```

Publishing is performed by GitHub Actions using `--publish`. It requires a clean committed checkout, contents-write permission, GitHub CLI, and the standards validators from the `graph` extra (`pip install ".[graph]"`). The workflow installs these validators and blocks publication if JSON Schema, RDF or SHACL validation fails. No tokens are stored in the repository. Only the trusted `main` branch may publish. A protected main branch must permit the bot's data/index commits, or the workflow must be adapted to use reviewed PRs.

The site deploys after the release workflow completes successfully, so the downloads section sees the published index. Workflow changes take effect only after they are committed and pushed to the default branch with Actions enabled. Local preparation does not schedule hosted runs or publish a release.
