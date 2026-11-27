#!/usr/bin/env node
// Assemble the static site into dist/.
//   node scripts/build.mjs
// Inputs:  site/, data/languages.json, data/hf/datasets.json, data/submissions/*.json, data/curation.json
// Outputs: dist/ (site), dist/data/{catalog,languages,stats,build}.json, dist/data/records/<id>.json, dist/data/catalog.csv

import { cpSync, rmSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { relative } from 'node:path';
import { createHash } from 'node:crypto';
import { p, readJSON, writeJSON, listJSON, loadLanguages, gitHistory, gitHead } from './lib.mjs';
import { validateAll } from './validate.mjs';
import { buildKnowledgeGraph, validateKnowledgeGraph, projectGraph, projectCatalog, projectRecords, projectLanguages } from './knowledge-graph.mjs';

const DIST = p('dist');
const normUrl = (u) => (u || '').trim().replace(/^http:/, 'https:').replace(/\/+$/, '').toLowerCase();
export const fileId = (id) => id.replace(/[^A-Za-z0-9._-]+/g, '__');

function repoSlug() {
  if (process.env.GITHUB_REPOSITORY) return process.env.GITHUB_REPOSITORY;
  return readJSON(p('site.config.json'), {}).repo || 'OWNER/lanepal';
}

// ---------- documentation: license, curators, collection, uses, tasks… with per-fact sources ----------
const DOC_KEYS = ['license', 'curators', 'collection', 'uses', 'citation'];
const fact = (value, source, via) => (value == null || (Array.isArray(value) && !value.length) || value === '' ? null : { value, source, via });

function attachEnrichment(records) {
  const links = readJSON(p('data/enrichment/links.json'), { records: {} }).records;
  for (const r of records.values()) {
    const e = links[r.id] || {};
    const card = e.card;
    const link = e.link;
    const s = card?.facts?.sections || {};
    const cardUrl = card?.url;
    const sec = (k) => (s[k] ? fact(s[k].text, cardUrl, `dataset card § ${s[k].heading}`) : null);
    const sub = r.source === 'community' ? r : r.provenance?.community ? { ...r, provenance: r.provenance.community } : null;
    const subUrl = sub?.provenance?.submission?.issue_url;

    const doc = {
      license:
        fact(r.license, r.provenance?.source_url, r.source === 'huggingface' ? 'Hugging Face license tag' : 'submission form') ||
        fact(card?.facts?.license_name || card?.facts?.license, cardUrl, 'dataset card metadata') ||
        fact(link?.facts?.license, link?.source, link?.extractor),
      licensing_notes: sec('licensing'),
      curators:
        sec('curators') ||
        fact(sub?.creators, subUrl, 'submission form: creators') ||
        fact(link?.facts?.creators, link?.source, link?.extractor) ||
        fact(r.author ? [r.author] : null, r.url, 'Hub owner (uploader, may differ from curators)'),
      curation_rationale: sec('curation_rationale'),
      collection: sec('collection') || fact(sub?.provenance?.data_provenance, subUrl, 'submission form: data provenance'),
      source_producers: sec('source_producers'),
      annotation: sec('annotation'),
      annotations_creators: fact(card?.facts?.annotations_creators, cardUrl, 'dataset card metadata'),
      language_creators: fact(card?.facts?.language_creators, cardUrl, 'dataset card metadata'),
      source_datasets: fact(card?.facts?.source_datasets, cardUrl, 'dataset card metadata'),
      uses: sec('uses') || sec('tasks') || fact(sub ? sub.description : null, subUrl, 'submission form: description'),
      out_of_scope: sec('out_of_scope'),
      tasks: fact(r.tasks, r.provenance?.source_url, r.source === 'huggingface' ? 'Hugging Face task tags' : 'submission form'),
      limitations: sec('limitations'),
      personal_info: sec('personal_info'),
      citation: fact(card?.refs?.bibtex, cardUrl, 'dataset card BibTeX') || sec('citation') || fact(sub?.citation, subUrl, 'submission form'),
      audio_hours: card?.facts?.hours ? fact(card.facts.hours.value, cardUrl, `dataset card text: “${card.facts.hours.snippet}”`) : null,
      card: card ? { url: cardUrl, status: card.status, missing: Boolean(card.facts?.missing), fetched_at: card.fetched_at, upstream_sha: card.upstream_sha } : null,
      landing_page: link ? { url: link.source, extractor: link.extractor, status: link.status, fetched_at: link.fetched_at, facts: link.facts } : null,
    };
    if (r.source === 'huggingface' && !card) doc.card = null; // not yet fetched
    doc.score = DOC_KEYS.filter((k) => doc[k] && !(k === 'curators' && doc[k].via?.startsWith('Hub owner'))).length;
    doc.missing = DOC_KEYS.filter((k) => !doc[k] || (k === 'curators' && doc[k].via?.startsWith('Hub owner')));
    r.documentation = doc;
    if (!r.license && doc.license) r.license = doc.license.value;
  }
}

// ---------- papers & relations ----------
function attachPapers(records) {
  const papers = readJSON(p('data/papers/papers.json'), { papers: {} }).papers;
  const relations = listJSON(p('data/relations')).flatMap((f) => {
    const file = relative(p(), f);
    return (readJSON(f).relations || []).map((rel) => ({ ...rel, file }));
  });
  const paperLinks = new Map(); // paper id -> [{record, relation}]
  for (const rel of relations) {
    if (rel.review?.status === 'rejected') continue;
    const rec = records.get(rel.subject);
    if (!rec) continue;
    const pid = papers[rel.object]?.same_as && papers[papers[rel.object].same_as] ? papers[rel.object].same_as : rel.object;
    const paper = papers[pid] || { id: pid, status: 'unresolved' };
    rec.papers ||= [];
    if (rec.papers.some((x) => x.id === pid)) continue;
    rec.papers.push({
      id: pid,
      title: paper.title || pid,
      year: paper.year || null,
      authors: (paper.authors || []).slice(0, 8),
      venue: paper.venue || null,
      url: paper.url || null,
      pdf: paper.pdf || paper.open_access_pdf || null,
      citation_count: paper.citation_count ?? null,
      relation: rel.predicate,
      asserted_by: rel.asserted_by,
      confidence: rel.confidence ?? null,
      review: rel.review || { status: 'unreviewed' },
      evidence: rel.evidence || null,
      relation_file: rel.file,
    });
    if (!paperLinks.has(pid)) paperLinks.set(pid, []);
    paperLinks.get(pid).push({ record: rec, relation: rel });
  }
  // Each resolved paper becomes a catalog item of type "paper".
  for (const [pid, linked] of paperLinks) {
    const paper = papers[pid];
    if (!paper || paper.status !== 'resolved') continue;
    const id = `paper:${pid}`;
    records.set(id, {
      id,
      type: 'paper',
      source: 'paper-registry',
      title: paper.title,
      url: paper.url,
      author: (paper.authors || []).slice(0, 3).join(', ') + ((paper.authors || []).length > 3 ? ' et al.' : ''),
      description: (paper.abstract || '').slice(0, 900),
      languages: [...new Set(linked.flatMap((x) => x.record.languages))],
      scope: new Set(linked.flatMap((x) => x.record.languages)).size > 10 || linked.every((x) => x.record.scope === 'multilingual') ? 'multilingual' : 'focused',
      tasks: [...new Set(linked.flatMap((x) => x.record.tasks || []))],
      year: paper.year,
      license: null,
      paper,
      linked_records: linked.map((x) => ({ id: x.record.id, f: fileId(x.record.id), title: x.record.title, relation: x.relation.predicate, asserted_by: x.relation.asserted_by?.type })),
      provenance: {
        source: 'Paper registry (data/papers/papers.json)',
        source_url: paper.resolved_via,
        resolved_via: paper.resolved_via,
        fetched_at: paper.fetched_at,
        language_note: 'Languages are inherited from the linked datasets, not asserted by the paper.',
        history: [{ at: paper.fetched_at, action: 'resolved', agent: 'scripts/enrich.mjs', detail: `metadata from ${new URL(paper.resolved_via).hostname}`, ref: paper.resolved_via }],
      },
    });
  }
}

// ---------- data map: knowledge graph of languages, resources, papers, tasks, creators ----------
function buildGraph(visible, languages, perLang) {
  const nodes = new Map();
  const links = [];
  const addNode = (n) => (nodes.has(n.id) ? nodes.get(n.id) : (nodes.set(n.id, n), n));
  const link = (source, target, kind, extra = {}) => links.push({ source, target, kind, ...extra });
  for (const l of languages) addNode({ id: `lang:${l.code}`, kind: 'language', label: l.name, code: l.code, n: perLang[l.code].focused_data, total: perLang[l.code].total, family: l.family });

  const byHf = new Map(visible.filter((r) => r.hf_id && r.type === 'dataset').map((r) => [r.hf_id.toLowerCase(), r]));
  const byModel = new Map(visible.filter((r) => r.hf_id && r.type === 'model').map((r) => [r.hf_id.toLowerCase(), r]));
  const authorCount = {};
  for (const r of visible) if (r.type !== 'paper' && r.scope === 'focused' && r.author) authorCount[r.author] = (authorCount[r.author] || 0) + 1;

  for (const r of visible) {
    const id = r.id;
    addNode({ id, kind: r.type === 'paper' ? 'paper' : r.type === 'model' ? 'model' : 'dataset', label: r.title, f: fileId(r.id), scope: r.scope, doc: r.documentation?.score ?? null, dl: r.downloads || 0, year: r.year || (r.created_at ? Number(r.created_at.slice(0, 4)) : null), license: r.license || null });
    for (const l of r.languages) link(id, `lang:${l}`, 'in_language');
    if (r.type !== 'paper') {
      for (const t of r.tasks || []) {
        addNode({ id: `task:${t}`, kind: 'task', label: t.replace(/[-_]/g, ' ') });
        link(id, `task:${t}`, 'for_task');
      }
      if (r.author && authorCount[r.author] >= 2 && r.scope === 'focused') {
        addNode({ id: `org:${r.author}`, kind: 'creator', label: r.author });
        link(id, `org:${r.author}`, 'created_by');
      }
      for (const pp of r.papers || []) if (visible.some((v) => v.id === `paper:${pp.id}`)) link(id, `paper:${pp.id}`, 'described_in', { by: pp.asserted_by?.type || null, review: pp.review?.status || null });
      for (const ds of r.datasets_used || []) {
        const d = byHf.get(String(ds).toLowerCase());
        if (d) link(id, d.id, 'trained_on');
      }
      for (const bm of r.base_model || []) {
        const m = byModel.get(String(bm).toLowerCase());
        if (m && m.id !== id) link(id, m.id, 'derived_from');
      }
      for (const src of r.documentation?.source_datasets?.value || []) {
        const key = String(src).replace(/^extended\|/, '').toLowerCase();
        const parent = byHf.get(key);
        if (parent && parent.id !== id) link(id, parent.id, 'derived_from');
      }
    }
  }
  return { nodes: [...nodes.values()], links, generated_at: new Date().toISOString(), note: 'Generated by scripts/build.mjs from the catalog; edges come from language/task tags, paper relations (data/relations), dataset-card source_datasets, and Hub owners with ≥2 Nepal-focused datasets.' };
}

function main() {
  const problems = validateAll();
  if (problems.length) {
    console.error('Validation failed:\n' + problems.map((x) => ' - ' + x).join('\n'));
    process.exit(1);
  }

  const languages = loadLanguages();
  const langCodes = new Set(languages.map((l) => l.code));
  const hf = readJSON(p('data/hf/datasets.json'), { records: [], _provenance: {} });
  const syncLog = readJSON(p('data/hf/sync-log.json'), { runs: [] });
  const curation = readJSON(p('data/curation.json'), { rules: [] }).rules;

  const records = new Map();
  for (const r of hf.records) if (r.status !== 'removed_upstream') records.set(r.id, structuredClone(r));
  for (const r of readJSON(p('data/hf/models.json'), { records: [] }).records) if (r.status !== 'removed_upstream') records.set(r.id, structuredClone(r));
  const byUrl = new Map([...records.values()].map((r) => [normUrl(r.url), r]));

  // Community submissions (with git history as extra provenance evidence).
  for (const file of listJSON(p('data/submissions'))) {
    const sub = readJSON(file);
    const rel = relative(p(), file);
    sub.provenance.git = gitHistory(rel).map((c) => ({ ...c, file: rel }));
    sub.provenance.record_file = rel;
    const twin = byUrl.get(normUrl(sub.url));
    if (twin) {
      // Same resource already harvested: enrich instead of duplicating.
      twin.languages = [...new Set([...twin.languages, ...sub.languages])];
      for (const k of ['creators', 'citation', 'doi', 'year', 'access']) if (sub[k] && !twin[k]?.length) twin[k] = sub[k];
      if (sub.description && sub.description.length > (twin.description || '').length) twin.community_description = sub.description;
      twin.provenance.community = sub.provenance;
      twin.provenance.history = [...(twin.provenance.history || []), ...sub.provenance.history].sort((a, b) => (a.at || '').localeCompare(b.at || ''));
      twin.also_known_as = sub.id;
      continue;
    }
    records.set(sub.id, sub);
  }

  attachEnrichment(records);
  attachPapers(records);

  // Curation rules.
  for (const rule of curation) {
    const r = records.get(rule.id);
    if (!r) {
      console.warn(`curation: no record ${rule.id}`);
      continue;
    }
    const entry = { action: rule.action, reason: rule.reason, by: rule.by, date: rule.date, ref: rule.ref || null };
    r.provenance.curation = [...(r.provenance.curation || []), entry];
    r.provenance.history = [...(r.provenance.history || []), { at: rule.date, action: `curated:${rule.action}`, agent: rule.by, detail: rule.reason, ref: rule.ref }];
    if (rule.action === 'hide') r.hidden = true;
    if (rule.action === 'set_languages') r.languages = rule.languages;
    if (rule.action === 'add_languages') r.languages = [...new Set([...r.languages, ...rule.languages])];
    if (rule.action === 'note') r.curator_note = rule.note;
    if (rule.action === 'feature') r.featured = true;
  }

  const visible = [...records.values()].filter((r) => !r.hidden && r.languages.some((l) => langCodes.has(l)));

  // Statistics
  const year = (r) => r.year || (r.created_at ? Number(r.created_at.slice(0, 4)) : null);
  const perLang = Object.fromEntries(languages.map((l) => [l.code, { total: 0, focused: 0, focused_data: 0, focused_models: 0, community: 0, papers: 0, licensed: 0, documented: 0, audio: 0, audio_hours: 0, types: {}, tasks: {}, downloads: 0 }]));
  const tasks = {};
  const licenses = {};
  const years = {};
  const types = {};
  for (const r of visible) {
    r.scope ||= r.languages.length > 10 ? 'multilingual' : 'focused';
    for (const l of r.languages) {
      const s = perLang[l];
      if (!s) continue;
      s.total++;
      if (r.scope === 'focused' && r.type !== 'paper') {
        s.focused++;
        if (r.type === 'model') s.focused_models++;
        else s.focused_data++;
      }
      if (r.source === 'community') s.community++;
      if (r.type === 'paper') s.papers++;
      if (r.media === 'audio' && r.scope === 'focused') {
        s.audio++;
        s.audio_hours += r.documentation?.audio_hours?.value || 0;
      }
      else {
        if (r.license) s.licensed++;
        if ((r.documentation?.score || 0) >= 3) s.documented++;
      }
      s.types[r.type] = (s.types[r.type] || 0) + 1;
      for (const t of r.tasks || []) s.tasks[t] = (s.tasks[t] || 0) + 1;
      s.downloads += r.downloads || 0;
    }
    for (const t of r.tasks || []) tasks[t] = (tasks[t] || 0) + 1;
    const lic = (r.license || 'unspecified').toLowerCase();
    licenses[lic] = (licenses[lic] || 0) + 1;
    const y = year(r);
    if (y) years[y] = (years[y] || 0) + 1;
    types[r.type] = (types[r.type] || 0) + 1;
  }

  const lastRun = syncLog.runs.at(-1) || null;
  const build = {
    built_at: new Date().toISOString(),
    commit: gitHead() || process.env.GITHUB_SHA,
    repo: repoSlug(),
    last_hf_sync: lastRun && { finished_at: lastRun.finished_at, run_url: lastRun.run_url, active: lastRun.active, created: lastRun.created, updated: lastRun.updated, removed_upstream: lastRun.removed_upstream, queries: lastRun.queries },
    counts: {
      records: visible.length,
      focused: visible.filter((r) => r.scope === 'focused').length,
      community: visible.filter((r) => r.source === 'community' || r.provenance.community).length,
      languages: languages.length,
      languages_with_focused_data: Object.values(perLang).filter((s) => s.focused_data > 0).length,
      languages_with_focused_models: Object.values(perLang).filter((s) => s.focused_models > 0).length,
      papers: visible.filter((r) => r.type === 'paper').length,
      audio: visible.filter((r) => r.media === 'audio').length,
      with_size: visible.filter((r) => r.volume?.total).length,
      with_license: visible.filter((r) => r.type !== 'paper' && r.license).length,
      well_documented: visible.filter((r) => (r.documentation?.score || 0) >= 3).length,
      no_dataset_card: visible.filter((r) => r.documentation?.card?.missing).length,
      hidden_by_curation: [...records.values()].filter((r) => r.hidden).length,
    },
  };

  // Write dist
  rmSync(DIST, { recursive: true, force: true });
  cpSync(p('site'), DIST, { recursive: true });
  // Content versions keep a cached script from being paired with new styles.
  const htmlPath = p('dist/index.html');
  const html = readFileSync(htmlPath, 'utf8').replace(/(assets\/[^"?]+\.(?:css|js))(?=")/g, (asset) => {
    const version = createHash('sha256').update(readFileSync(p('dist', asset))).digest('hex').slice(0, 12);
    return `${asset}?v=${version}`;
  });
  writeFileSync(htmlPath, html);
  mkdirSync(p('dist/data/records'), { recursive: true });
  writeFileSync(p('dist/.nojekyll'), '');
  writeFileSync(p('dist/config.js'), `window.LANEPAL = ${JSON.stringify({ repo: build.repo, built_at: build.built_at, commit: build.commit })};\n`);

  const compact = visible.map((r) => ({
    id: r.id,
    f: fileId(r.id),
    type: r.type,
    source: r.source,
    title: r.title,
    url: r.url,
    author: r.author || (r.creators || []).join(', ') || null,
    description: (r.community_description || r.description || '').slice(0, 280),
    languages: r.languages,
    language_count: r.language_count ?? r.languages.length,
    scope: r.scope,
    tasks: r.tasks || [],
    modalities: r.modalities || [],
    license: r.license || null,
    downloads: r.downloads ?? null,
    likes: r.likes ?? null,
    year: year(r),
    updated: r.last_modified || r.provenance?.review?.merged_at || r.provenance?.submission?.submitted_at || null,
    added: r.provenance?.first_seen_at || r.provenance?.review?.merged_at || r.provenance?.submission?.submitted_at || null,
    featured: Boolean(r.featured),
    community: Boolean(r.source === 'community' || r.provenance.community),
    doc: r.documentation?.score ?? null,
    dm: r.documentation?.missing || [],
    undocumented: Boolean(r.documentation?.card?.missing),
    papers: (r.papers || []).length,
    media: r.media || ((r.modalities || []).some((m) => ['speech', 'audio'].includes(m)) ? 'audio' : 'text'),
    rows: r.volume?.total?.rows || null,
    bytes: r.volume?.total?.bytes || null,
    // Per-language size: multilingual corpora only via language-specific configs; focused sets use the total.
    vol: r.volume ? (r.scope === 'multilingual' ? Object.fromEntries(Object.entries(r.volume.per_language || {}).map(([k, v]) => [k, { rows: v.rows, bytes: v.bytes }])) : Object.fromEntries(r.languages.map((l) => [l, { rows: r.volume.total.rows, bytes: r.volume.total.bytes }]))) : null,
    hours: r.documentation?.audio_hours?.value ?? null,
  }));

  const graphLanguages = languages.map(l => ({ ...l, stats: perLang[l.code] }));
  writeJSON(p('dist/data/stats.json'), { build, tasks, licenses, years, types, per_language: perLang, hf_provenance: hf._provenance });
  const releaseIndex = readJSON(p('data/releases.json'), { schema_version: 1, releases: [] });
  const release = process.env.LANEPAL_RELEASE ? JSON.parse(process.env.LANEPAL_RELEASE) : null;
  const knowledgeGraph = buildKnowledgeGraph({ graph: buildGraph(visible, languages, perLang), records: visible, languages: graphLanguages, catalog: compact, build, releases: releaseIndex.releases, release });
  const graphErrors = validateKnowledgeGraph(knowledgeGraph);
  if (graphErrors.length) throw new Error(graphErrors.slice(0, 20).join('\n'));
  writeJSON(p('dist/data/knowledge-graph.jsonld'), knowledgeGraph);
  for (const r of projectRecords(knowledgeGraph)) writeJSON(p(`dist/data/records/${fileId(r.id)}.json`), r);
  writeJSON(p('dist/data/catalog.json'), { build, records: projectCatalog(knowledgeGraph) });
  writeJSON(p('dist/data/languages.json'), { _provenance: readJSON(p('data/languages.json'))._provenance, languages: projectLanguages(knowledgeGraph) });
  writeJSON(p('dist/data/graph.json'), projectGraph(knowledgeGraph));
  writeJSON(p('dist/data/releases.json'), releaseIndex);
  cpSync(p('schema'), p('dist/schema/v1'), { recursive: true });
  writeJSON(p('dist/data/sync-log.json'), { runs: syncLog.runs.map(({ query_log, ...rest }) => ({ ...rest, query_log })) });

  const csvCell = (v) => {
    const s = Array.isArray(v) ? v.join('; ') : v == null ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const cols = ['id', 'type', 'source', 'title', 'url', 'languages', 'scope', 'tasks', 'license', 'downloads', 'likes', 'year', 'added'];
  writeFileSync(p('dist/data/catalog.csv'), [cols.join(','), ...projectCatalog(knowledgeGraph).map((r) => cols.map((c) => csvCell(r[c])).join(','))].join('\n') + '\n');

  console.log(`Built ${visible.length} records for ${languages.length} languages → dist/`, build.counts);
}

if (import.meta.url === `file://${process.argv[1]}`) main();
