// Prepare immutable graph snapshots; publish only when explicitly invoked with --publish.
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { p, readJSON, writeJSON, gitHead } from './lib.mjs';
import { SCHEMA_VERSION } from './knowledge-graph.mjs';
import { planReleases } from './release-plan.mjs';
const publish=process.argv.includes('--publish');
const args=process.argv.slice(2);
const option=(key,fallback)=>args.includes(key)?args[args.indexOf(key)+1]:fallback;
const index=readJSON(p('data/releases.json'),{schema_version:1,releases:[]});
const repo=process.env.GITHUB_REPOSITORY||readJSON(p('site.config.json')).repo;
if(!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo))throw new Error('Invalid GitHub repository');
const plans=planReleases({entries:index.releases,channel:option('--channel','auto'),bump:option('--bump','minor'),schemaVersion:SCHEMA_VERSION,run:process.env.GITHUB_RUN_ID||'0',attempt:process.env.GITHUB_RUN_ATTEMPT||'1'});
const sha=gitHead();if(!sha)throw new Error('A committed source revision is required');
const run=(cmd,argv,opts={})=>execFileSync(cmd,argv,{cwd:p(),encoding:'utf8',stdio:'pipe',...opts});
const dirty=Boolean(run('git',['status','--porcelain','--untracked-files=normal']).trim());
if(publish&&dirty)throw new Error('Publishing requires a clean committed checkout');
const remote=publish?JSON.parse(run('gh',['api',`repos/${repo}/releases`,'--paginate','--slurp'])).flat():[];
for(const plan of plans) {
  const tag=`v${plan.version}`,folder=p('.release',tag);mkdirSync(folder,{recursive:true});
  const existing=remote.find(r=>r.tag_name===tag&&!r.draft);
  if(existing) {
    // Recover a release that was published before its index commit failed. Never replace its bytes.
    run('gh',['release','download',tag,'--repo',repo,'--pattern','release.json','--output',`${folder}/published-release.json`,'--clobber']);
    const published=readJSON(`${folder}/published-release.json`);
    if(published.version!==plan.version||published.channel!==plan.channel)throw new Error('Published manifest does not match requested release');
    index.releases=index.releases.filter(r=>r.version!==published.version).concat(published);
    continue;
  }
  const release={...plan,source_commit:sha,source_dirty:dirty,url:`https://github.com/${repo}/releases/tag/${tag}`,metadata_license:'CC0-1.0'};
  const env={...process.env,LANEPAL_RELEASE:JSON.stringify(release)};
  run(process.execPath,['scripts/build.mjs'],{env,stdio:'inherit'});
  run(process.execPath,['scripts/check-graph.mjs'],{stdio:'inherit'});
  if(publish)run('python3',['scripts/validate-rdf.py'],{stdio:'inherit'});
  release.counts=readJSON(p('dist/data/catalog.json')).build.counts;
  release.files=['catalog.json','catalog.csv','languages.json','graph.json','knowledge-graph.jsonld','stats.json','datacite.json','release.json','data.tar.gz','SHA256SUMS'];
  writeJSON(`${folder}/release.json`,release);
  writeJSON(p('dist/data/release.json'),release);
  const datacite={schemaVersion:'http://datacite.org/schema/kernel-4',creators:[{name:'CAIR-Nepal',nameType:'Organizational'}],titles:[{title:`Lanepal language research knowledge graph — ${plan.version}`}],publisher:'CAIR-Nepal',publicationYear:Number(plan.created_at.slice(0,4)),types:{resourceTypeGeneral:'Dataset',resourceType:'Knowledge graph snapshot'},version:plan.version,alternateIdentifiers:[{alternateIdentifier:release.url,alternateIdentifierType:'URL'}],relatedIdentifiers:[{relatedIdentifier:`https://github.com/${repo}/tree/${sha}`,relatedIdentifierType:'URL',relationType:'IsDerivedFrom'},{relatedIdentifier:`https://github.com/${repo}`,relatedIdentifierType:'URL',relationType:'IsVersionOf'}],rightsList:[{rights:'Creative Commons Zero v1.0 Universal',rightsUri:'https://creativecommons.org/publicdomain/zero/1.0/',rightsIdentifier:'cc0-1.0',rightsIdentifierScheme:'SPDX',schemeUri:'https://spdx.org/licenses/'}],descriptions:[{description:'Catalog metadata only. Source datasets and papers retain their own licenses. DataCite 4.7 metadata draft; no DOI has been registered for this release.',descriptionType:'Abstract'}]};
  writeJSON(`${folder}/datacite.json`,datacite);writeJSON(p('dist/data/datacite.json'),datacite);
  for(const f of ['catalog.json','catalog.csv','languages.json','graph.json','knowledge-graph.jsonld','stats.json'])cpSync(p('dist/data',f),`${folder}/${f}`);
  cpSync(p('dist/schema'),p('dist/data/schema'),{recursive:true});
  run('tar',['-czf',`${folder}/data.tar.gz`,'-C',p('dist'),'data']);
  const assets=release.files.filter(f=>f!=='SHA256SUMS');
  writeFileSync(`${folder}/SHA256SUMS`,assets.map(f=>`${createHash('sha256').update(readFileSync(`${folder}/${f}`)).digest('hex')}  ${f}`).join('\n')+'\n');
  const previous=index.releases.filter(r=>r.channel==='stable').at(-1);
  const delta=previous?.counts?release.counts.records-previous.counts.records:null;
  const notes=`# Lanepal ${plan.version}\n\n${plan.channel==='stable'?'Monthly stable graph snapshot.':'Nightly prerelease; may contain unreviewed upstream changes.'}\n\n- Schema: ${SCHEMA_VERSION}\n- Source commit: ${sha}\n- Records: ${release.counts.records}; languages: ${release.counts.languages}; papers: ${release.counts.papers}\n${delta===null?'':`- Record-count change since ${previous.version}: ${delta>=0?'+':''}${delta}\n`}\nDownloads include the canonical PROV-O/DCAT JSON-LD graph, interactive graph projection, catalog JSON/CSV, language registry, statistics, detailed records in data.tar.gz, schema and SHA-256 checksums.\n\nCite: CAIR-Nepal. (${plan.created_at.slice(0,4)}). Lanepal language research knowledge graph (${plan.version}). ${release.url}\n\nMetadata: CC0. Each linked resource retains its own license. datacite.json is a DataCite 4.7 metadata draft, not a registered DOI.\n`;
  writeFileSync(`${folder}/notes.md`,notes);
  if(publish) {
    const draft=remote.find(r=>r.tag_name===tag&&r.draft);
    if(!draft)run('gh',['release','create',tag,'--repo',repo,'--target',sha,'--draft','--title',`Lanepal ${plan.version}`,'--notes-file',`${folder}/notes.md`]);
    run('gh',['release','upload',tag,...release.files.map(f=>`${folder}/${f}`),'--repo',repo,'--clobber']);
    run('gh',['release','edit',tag,'--repo',repo,'--draft=false',`--prerelease=${plan.channel==='nightly'}`,`--latest=${plan.channel==='stable'}`,'--notes-file',`${folder}/notes.md`]);
    index.releases.push(release);
  }
  console.log(`${publish?'Published':'Prepared locally'} ${tag}: ${folder}`);
}
if(publish) {
  index.releases.sort((a,b)=>a.created_at.localeCompare(b.created_at));
  writeJSON(p('data/releases.json'),index);
  if(process.env.GITHUB_STEP_SUMMARY)appendFileSync(process.env.GITHUB_STEP_SUMMARY,plans.map(r=>`- [${r.version}](https://github.com/${repo}/releases/tag/v${r.version})`).join('\n')+'\n');
}
