#!/usr/bin/env node
// Harvest Hugging Face datasets for the languages of Nepal.
//
//   node scripts/fetch-hf.mjs            # full sync -> data/hf/datasets.json + data/hf/sync-log.json
//   node scripts/fetch-hf.mjs --dry-run  # print a summary, write nothing
//
// Provenance: every record keeps first_seen_at, the queries that matched it (matched_by),
// the upstream sha/lastModified, and an append-only history of created/updated/removed events.
// Each run is appended to sync-log.json with the exact API URLs queried.

import { p, readJSON, writeJSON, loadLanguages, runContext, MULTILINGUAL_THRESHOLD } from './lib.mjs';

const API = 'https://huggingface.co/api/datasets';
const DRY = process.argv.includes('--dry-run');
const SKIP_MODELS = process.argv.includes('--no-models');
const HEADERS = { 'User-Agent': 'lanepal-catalog-sync/1.0', Accept: 'application/json' };
if (process.env.HF_TOKEN) HEADERS.Authorization = `Bearer ${process.env.HF_TOKEN}`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getJSON(url, attempt = 1) {
  const res = await fetch(url, { headers: HEADERS });
  if (res.status === 429 || res.status >= 500) {
    if (attempt > 5) throw new Error(`HF API ${res.status} for ${url}`);
    await sleep(2000 * attempt);
    return getJSON(url, attempt + 1);
  }
  if (!res.ok) throw new Error(`HF API ${res.status} for ${url}`);
  const link = res.headers.get('link') || '';
  const next = /<([^>]+)>;\s*rel="next"/.exec(link)?.[1] || null;
  return { data: await res.json(), next };
}

async function queryAll(params, endpoint = API) {
  const qs = new URLSearchParams({ ...params, limit: '1000' });
  if (endpoint === API) qs.set('full', 'true');
  else for (const e of ['sha', 'lastModified', 'downloads', 'likes', 'tags', 'pipeline_tag', 'cardData', 'createdAt', 'author', 'gated', 'library_name']) qs.append('expand[]', e);
  const url = `${endpoint}?${qs}`;
  const items = [];
  let next = url;
  let pages = 0;
  while (next) {
    const { data, next: n } = await getJSON(next);
    items.push(...data);
    next = n;
    pages++;
    await sleep(250);
  }
  return { url, items, pages };
}

// Mongo ObjectId's first 4 bytes are a unix timestamp — HF list results do not include createdAt.
const createdFromObjectId = (id) =>
  /^[0-9a-f]{24}$/.test(id || '') ? new Date(parseInt(id.slice(0, 8), 16) * 1000).toISOString() : null;

const tagValues = (tags, prefix) => tags.filter((t) => t.startsWith(prefix)).map((t) => t.slice(prefix.length));

function cleanText(s, max = 700) {
  if (!s) return '';
  const t = s.replace(/\s+/g, ' ').replace(/See the full description on the dataset page:.*$/i, '').trim();
  return t.length > max ? t.slice(0, max - 1).trimEnd() + '…' : t;
}

const SPEECH_TASKS = ['automatic-speech-recognition', 'text-to-speech', 'audio-classification', 'audio-to-audio', 'voice-activity-detection', 'text-to-audio'];

// Size from cardData.dataset_info. For multilingual datasets only per-language configs are attributed
// (config name token equals one of the language's HF codes, e.g. "20231101.new", "npi_Deva", "unshuffled_deduplicated_ne").
function volumeOf(card, codeMap) {
  const di = card?.dataset_info;
  if (!di) return null;
  const configs = Array.isArray(di) ? di : [di];
  const total = { rows: 0, bytes: 0 };
  const perLang = {};
  let hasAudio = false;
  for (const c of configs) {
    if (!c || typeof c !== 'object') continue;
    const rows = (c.splits || []).reduce((a, s) => a + (Number(s.num_examples) || 0), 0);
    const bytes = Number(c.dataset_size) || Number(c.download_size) || 0;
    total.rows += rows;
    total.bytes += bytes;
    if (JSON.stringify(c.features || []).includes('"audio"')) hasAudio = true;
    const tokens = String(c.config_name || '').toLowerCase().split(/[^a-z]+/);
    const lang = tokens.map((t) => codeMap.get(t)).find(Boolean);
    if (lang) {
      const v = (perLang[lang] ||= { rows: 0, bytes: 0, configs: [] });
      v.rows += rows;
      v.bytes += bytes;
      v.configs.push(c.config_name);
    }
  }
  if (!total.rows && !total.bytes && !Object.keys(perLang).length) return { hasAudio };
  return { total, per_language: perLang, source: 'cardData.dataset_info (Hub API)', hasAudio };
}

function normalize(raw, codeMap) {
  const tags = raw.tags || [];
  const card = raw.cardData || {};
  const langTags = tagValues(tags, 'language:');
  const nepalLangs = [...new Set(langTags.map((c) => codeMap.get(c.toLowerCase())).filter(Boolean))];
  const license = tagValues(tags, 'license:')[0] || (Array.isArray(card.license) ? card.license[0] : card.license) || null;
  const vol = volumeOf(card, codeMap);
  const tasks = tagValues(tags, 'task_categories:');
  const modalities = tagValues(tags, 'modality:');
  const audio = modalities.includes('audio') || vol?.hasAudio || tasks.some((t) => SPEECH_TASKS.includes(t));
  if (audio && !modalities.includes('audio')) modalities.push('audio');
  if (vol) delete vol.hasAudio;
  return {
    id: `hf:${raw.id}`,
    type: 'dataset',
    source: 'huggingface',
    title: card.pretty_name || raw.id.split('/').pop(),
    hf_id: raw.id,
    url: `https://huggingface.co/datasets/${raw.id}`,
    author: raw.author || raw.id.split('/')[0],
    description: cleanText(raw.description),
    languages: nepalLangs,
    language_count: langTags.length,
    scope: langTags.length > MULTILINGUAL_THRESHOLD ? 'multilingual' : 'focused',
    tasks,
    task_ids: tagValues(tags, 'task_ids:'),
    modalities,
    media: audio ? 'audio' : modalities.includes('image') ? 'image' : modalities.includes('video') ? 'video' : 'text',
    volume: vol && vol.total ? vol : null,
    size_category: tagValues(tags, 'size_categories:')[0] || null,
    license,
    gated: Boolean(raw.gated),
    downloads: raw.downloads ?? 0,
    likes: raw.likes ?? 0,
    created_at: raw.createdAt || createdFromObjectId(raw._id),
    last_modified: raw.lastModified || null,
    upstream_sha: raw.sha || null,
    arxiv: tagValues(tags, 'arxiv:'),
    doi: tagValues(tags, 'doi:')[0] || null,
  };
}

function nameHasTerm(repoId, term) {
  const name = repoId.split('/').pop().toLowerCase();
  const t = term.toLowerCase().replace(/[^a-z0-9]+/g, '[-_. ]?');
  return new RegExp(`(^|[^a-z])${t}(s|[^a-z]|$)`).test(name);
}

async function main() {
  const languages = loadLanguages();
  const codeMap = new Map();
  for (const l of languages) for (const c of l.hf_codes) codeMap.set(c.toLowerCase(), l.code);

  const previousFile = readJSON(p('data/hf/datasets.json'), { records: [] });
  const previous = new Map(previousFile.records.map((r) => [r.id, r]));
  const startedAt = new Date().toISOString();
  const ctx = runContext();

  const found = new Map(); // id -> {raw, matched_by:Set}
  const queries = [];

  const add = (raw, how) => {
    if (raw.private || raw.disabled) return;
    const e = found.get(raw.id) || { raw, matched_by: new Set() };
    e.matched_by.add(how);
    found.set(raw.id, e);
  };

  const allCodes = [...new Set(languages.flatMap((l) => l.hf_codes))];
  for (const code of allCodes) {
    const { url, items, pages } = await queryAll({ filter: `language:${code}` });
    items.forEach((r) => add(r, `tag:language:${code}`));
    queries.push({ kind: 'language-tag', value: code, url, pages, results: items.length });
    console.log(`language:${code.padEnd(4)} ${items.length}`);
  }

  for (const l of languages) {
    for (const term of l.search_terms || []) {
      const { url, items, pages } = await queryAll({ search: term });
      let kept = 0;
      for (const r of items) {
        // HF search matches author names too ("raji" -> "rajiv"). Keep only hits where the term
        // appears as a whole token in the *dataset name* (after the slash).
        if (!nameHasTerm(r.id, term)) continue;
        add(r, `search:${term}=>${l.code}`);
        kept++;
      }
      queries.push({ kind: 'search', value: term, language: l.code, url, pages, results: items.length, kept });
      console.log(`search:${term.padEnd(22)} ${items.length} (kept ${kept})`);
    }
  }

  const now = new Date().toISOString();
  const records = [];
  const counts = { created: 0, updated: 0, unchanged: 0, removed_upstream: 0 };

  for (const [, { raw, matched_by }] of found) {
    const rec = normalize(raw, codeMap);
    // Search-only matches have no Nepal language tag: attribute via the search term.
    for (const m of matched_by) {
      const viaSearch = /^search:.*=>(\w+)$/.exec(m);
      if (viaSearch && !rec.languages.includes(viaSearch[1])) {
        rec.languages.push(viaSearch[1]);
        rec.inferred_languages = [...(rec.inferred_languages || []), viaSearch[1]];
      }
    }
    if (!rec.languages.length) continue;

    const prev = previous.get(rec.id);
    const history = prev?.provenance?.history ? [...prev.provenance.history] : [];
    if (!prev) {
      history.push({ at: now, action: 'created', agent: 'hf-sync', detail: `first harvested (upstream sha ${rec.upstream_sha?.slice(0, 7)})`, run_url: ctx.run_url });
      counts.created++;
    } else if (prev.upstream_sha !== rec.upstream_sha || prev.status === 'removed_upstream') {
      history.push({ at: now, action: prev.status === 'removed_upstream' ? 'restored_upstream' : 'updated', agent: 'hf-sync', detail: `upstream sha ${prev.upstream_sha?.slice(0, 7)} → ${rec.upstream_sha?.slice(0, 7)}`, run_url: ctx.run_url });
      counts.updated++;
    } else counts.unchanged++;

    rec.status = 'active';
    rec.provenance = {
      source: 'Hugging Face Hub API',
      source_url: rec.url,
      api_endpoint: API,
      matched_by: [...matched_by].sort(),
      first_seen_at: prev?.provenance?.first_seen_at || now,
      last_verified_at: now,
      upstream_sha: rec.upstream_sha,
      upstream_last_modified: rec.last_modified,
      generated_by: { tool: 'scripts/fetch-hf.mjs', ...ctx },
      metadata_license_note: 'Metadata as published by the dataset authors on the Hugging Face Hub; the dataset license applies to the data itself.',
      history: history.slice(-50),
    };
    records.push(rec);
  }

  const kept = new Set(records.map((r) => r.id));
  for (const [id, prev] of previous) {
    if (kept.has(id)) continue;
    const history = [...(prev.provenance?.history || [])];
    if (prev.status !== 'removed_upstream') {
      history.push({ at: now, action: 'removed_upstream', agent: 'hf-sync', detail: 'no longer returned by the Hub API (deleted, renamed, made private, or language tag removed)', run_url: ctx.run_url });
      counts.removed_upstream++;
    }
    records.push({ ...prev, status: 'removed_upstream', provenance: { ...prev.provenance, history } });
  }

  records.sort((a, b) => a.id.localeCompare(b.id));
  const summary = {
    started_at: startedAt,
    finished_at: new Date().toISOString(),
    ...ctx,
    queries: queries.length,
    total_records: records.length,
    active: records.filter((r) => r.status === 'active').length,
    ...counts,
  };
  const models = SKIP_MODELS ? null : await syncModels(languages, codeMap, ctx, now);
  if (models) {
    summary.models = { total: models.records.length, ...models.counts };
    queries.push(...models.queries);
  }
  console.log(summary);
  if (DRY) return;
  if (models)
    writeJSON(p('data/hf/models.json'), {
      _provenance: { description: 'Models harvested from the Hugging Face Hub for languages in data/languages.json.', generated_by: 'scripts/fetch-hf.mjs', generated_at: now, api: MODELS_API, scope_rule: `scope = "multilingual" when the model card declares more than ${MULTILINGUAL_THRESHOLD} languages.` },
      records: models.records,
    });

  writeJSON(p('data/hf/datasets.json'), {
    _provenance: {
      description: 'Datasets harvested from the Hugging Face Hub for languages listed in data/languages.json.',
      generated_by: 'scripts/fetch-hf.mjs',
      generated_at: now,
      api: API,
      method: 'Union of language-tag filters (hf_codes) and name searches (search_terms); see data/hf/sync-log.json for exact queries.',
      scope_rule: `scope = "multilingual" when a dataset tags more than ${MULTILINGUAL_THRESHOLD} languages, else "focused".`,
    },
    records,
  });
  const log = readJSON(p('data/hf/sync-log.json'), { runs: [] });
  log.runs.push({ ...summary, query_log: queries });
  log.runs = log.runs.slice(-100);
  writeJSON(p('data/hf/sync-log.json'), log);
}

// ---------- models ----------
const MODELS_API = 'https://huggingface.co/api/models';
// Model tags are bare codes, and many collide with English words/other tags ("new", "the", "sat", "dry", "bee", "mag").
// So a model counts for a language only when its card's `language:` field declares that code.

async function syncModels(languages, codeMap, ctx, now) {
  const prevFile = readJSON(p('data/hf/models.json'), { records: [] });
  const previous = new Map(prevFile.records.map((r) => [r.id, r]));
  const found = new Map();
  const queries = [];
  for (const code of [...new Set(languages.flatMap((l) => l.hf_codes))]) {
    const { url, items, pages } = await queryAll({ filter: code }, MODELS_API);
    for (const m of items) {
      const e = found.get(m.id) || { raw: m, matched_by: new Set() };
      e.matched_by.add(`model-tag:${code}`);
      found.set(m.id, e);
    }
    queries.push({ kind: 'model-language-tag', value: code, url, pages, results: items.length });
    console.log(`model ${code.padEnd(4)} ${items.length}`);
  }
  const records = [];
  const counts = { created: 0, updated: 0, unchanged: 0, removed_upstream: 0 };
  for (const [, { raw, matched_by }] of found) {
    const card = raw.cardData || {};
    const declared = [].concat(card.language || []).map((c) => String(c).toLowerCase());
    const langs = [...new Set([...matched_by].map((m) => m.split(':')[1]).filter((c) => declared.includes(c)).map((c) => codeMap.get(c)).filter(Boolean))];
    if (!langs.length) continue;
    const langCount = declared.length || langs.length;
    const id = `hfm:${raw.id}`;
    const prev = previous.get(id);
    const history = prev?.provenance?.history ? [...prev.provenance.history] : [];
    if (!prev) { history.push({ at: now, action: 'created', agent: 'hf-sync', detail: `first harvested (upstream sha ${raw.sha?.slice(0, 7)})`, run_url: ctx.run_url }); counts.created++; }
    else if (prev.upstream_sha !== raw.sha) { history.push({ at: now, action: 'updated', agent: 'hf-sync', detail: `upstream sha ${prev.upstream_sha?.slice(0, 7)} → ${raw.sha?.slice(0, 7)}`, run_url: ctx.run_url }); counts.updated++; }
    else counts.unchanged++;
    const tags = raw.tags || [];
    const pipeline = raw.pipeline_tag || null;
    records.push({
      id,
      type: 'model',
      source: 'huggingface',
      title: raw.id.split('/').pop(),
      hf_id: raw.id,
      url: `https://huggingface.co/${raw.id}`,
      author: raw.author || raw.id.split('/')[0],
      description: '',
      languages: langs,
      language_count: langCount,
      scope: langCount > MULTILINGUAL_THRESHOLD ? 'multilingual' : 'focused',
      tasks: pipeline ? [pipeline] : [],
      modalities: [],
      media: SPEECH_TASKS.includes(pipeline) ? 'audio' : 'text',
      library: raw.library_name || null,
      base_model: [].concat(card.base_model || []),
      datasets_used: [].concat(card.datasets || []),
      license: tagValues(tags, 'license:')[0] || card.license || null,
      gated: Boolean(raw.gated),
      downloads: raw.downloads ?? 0,
      likes: raw.likes ?? 0,
      created_at: raw.createdAt || createdFromObjectId(raw._id),
      last_modified: raw.lastModified || null,
      upstream_sha: raw.sha || null,
      arxiv: tagValues(tags, 'arxiv:'),
      doi: tagValues(tags, 'doi:')[0] || null,
      status: 'active',
      provenance: {
        source: 'Hugging Face Hub API (models)',
        source_url: `https://huggingface.co/${raw.id}`,
        api_endpoint: MODELS_API,
        matched_by: [...matched_by].sort(),
        language_rule: 'Matched by bare language tag, accepted only when the model card language field declares the same code.',
        first_seen_at: prev?.provenance?.first_seen_at || now,
        last_verified_at: now,
        upstream_sha: raw.sha || null,
        upstream_last_modified: raw.lastModified || null,
        generated_by: { tool: 'scripts/fetch-hf.mjs', ...ctx },
        history: history.slice(-50),
      },
    });
  }
  const kept = new Set(records.map((r) => r.id));
  for (const [id, prev] of previous) {
    if (kept.has(id)) continue;
    const history = [...(prev.provenance?.history || [])];
    if (prev.status !== 'removed_upstream') { history.push({ at: now, action: 'removed_upstream', agent: 'hf-sync', detail: 'no longer returned by the Hub API', run_url: ctx.run_url }); counts.removed_upstream++; }
    records.push({ ...prev, status: 'removed_upstream', provenance: { ...prev.provenance, history } });
  }
  records.sort((a, b) => a.id.localeCompare(b.id));
  return { records, queries, counts };
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
