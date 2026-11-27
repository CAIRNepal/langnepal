#!/usr/bin/env node
// Enrich records with information read from their links, and resolve referenced papers.
//
//   node scripts/enrich.mjs                 # everything (cached; only refetches what changed)
//   node scripts/enrich.mjs --links         # landing pages of records (GitHub, Zenodo, DOI, HTML meta)
//   node scripts/enrich.mjs --cards         # Hugging Face dataset cards (README.md pinned to upstream sha)
//   node scripts/enrich.mjs --papers        # resolve arXiv / DOI references to paper metadata
//   --limit N  --force
//
// Writes:
//   data/enrichment/links.json       per-record facts extracted from its URL / dataset card, with fetch provenance
//   data/papers/papers.json          paper registry keyed by arxiv:<id> | doi:<doi> | acl:<anthology id>
//   data/relations/auto-upstream.json  record → paper links found in upstream metadata (asserted_by.type = "upstream")
//
// Every extracted fact records where it came from (url, http status, fetched_at, upstream sha, extractor).

import { p, readJSON, writeJSON, listJSON, runContext } from './lib.mjs';

const args = process.argv.slice(2);
const has = (f) => args.includes(f);
const ALL = !has('--links') && !has('--cards') && !has('--papers');
const LIMIT = has('--limit') ? Number(args[args.indexOf('--limit') + 1]) : Infinity;
const FORCE = has('--force');
const UA = { 'User-Agent': 'lanepal-catalog-enrich/1.0 (+https://github.com)' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ctx = runContext();
const now = () => new Date().toISOString();

async function get(url, { accept = '*/*', json = false, headers = {} } = {}) {
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      const res = await fetch(url, { headers: { ...UA, Accept: accept, ...headers }, redirect: 'follow', signal: AbortSignal.timeout(20000) });
      if (res.status === 429 || res.status >= 500) {
        await sleep(1500 * attempt);
        continue;
      }
      const body = res.ok ? (json ? await res.json() : await res.text()) : null;
      return { status: res.status, final_url: res.url, body };
    } catch (e) {
      if (attempt === 4) return { status: 0, final_url: url, body: null, error: e.message };
      await sleep(1000 * attempt);
    }
  }
  return { status: 429, final_url: url, body: null };
}

// ---------- reference extraction from free text / HTML ----------
const RX = {
  arxiv: /arxiv\.org\/(?:abs|pdf)\/(\d{4}\.\d{4,5})(?:v\d+)?/gi,
  arxivTag: /\barXiv:\s?(\d{4}\.\d{4,5})/gi,
  doi: /\b(10\.\d{4,9}\/[^\s"'<>)\]}]+[^\s"'<>)\]}.,;])/g,
  acl: /aclanthology\.org\/([0-9]{4}\.[a-z0-9-]+\.[0-9]+|[A-Z]\d{2}-\d{4})/gi,
  github: /github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)/g,
  zenodo: /zenodo\.org\/(?:records?|doi\/10\.5281\/zenodo\.)\/?(\d+)/g,
};
const uniq = (a) => [...new Set(a)];
function extractRefs(text) {
  if (!text) return {};
  const all = (re, i = 1) => uniq([...text.matchAll(re)].map((m) => m[i]));
  const bib = /```(?:bibtex|bib)?\s*\n(@\w+\{[\s\S]*?\n\})\s*```/i.exec(text)?.[1] || null;
  return {
    arxiv: uniq([...all(RX.arxiv), ...all(RX.arxivTag)]),
    doi: all(RX.doi).map((d) => d.replace(/\.(pdf|html)$/i, '')).filter((d) => !d.startsWith('10.5281/zenodo') || true),
    acl: all(RX.acl),
    github: all(RX.github).map((r) => r.replace(/\.git$/, '')).filter((r) => !/^(huggingface|features|orgs|topics)\//i.test(r)),
    zenodo: all(RX.zenodo),
    bibtex: bib,
  };
}
function htmlMeta(html) {
  const meta = {};
  for (const m of html.matchAll(/<meta\s+[^>]*?(?:name|property)=["']([^"']+)["'][^>]*?content=["']([^"']*)["'][^>]*>/gi)) {
    const k = m[1].toLowerCase();
    (meta[k] ||= []).push(m[2]);
  }
  for (const m of html.matchAll(/<meta\s+[^>]*?content=["']([^"']*)["'][^>]*?(?:name|property)=["']([^"']+)["'][^>]*>/gi)) {
    const k = m[2].toLowerCase();
    (meta[k] ||= []).push(m[1]);
  }
  const one = (k) => meta[k]?.[0] || null;
  return {
    title: one('citation_title') || one('og:title') || /<title[^>]*>([^<]*)<\/title>/i.exec(html)?.[1]?.trim() || null,
    description: one('description') || one('og:description') || null,
    authors: meta['citation_author'] || [],
    published: one('citation_publication_date') || one('citation_date') || one('article:published_time'),
    doi: one('citation_doi') || one('dc.identifier'),
    pdf: one('citation_pdf_url'),
    venue: one('citation_conference_title') || one('citation_journal_title'),
    license: /<link[^>]+rel=["']license["'][^>]+href=["']([^"']+)/i.exec(html)?.[1] || null,
  };
}

// ---------- link enrichment ----------
async function enrichLink(rec) {
  const u = new URL(rec.url);
  const out = { url: rec.url, fetched_at: now(), extractor: null, facts: {}, refs: {} };
  if (u.hostname === 'github.com') {
    const repo = u.pathname.split('/').filter(Boolean).slice(0, 2).join('/');
    const r = await get(`https://api.github.com/repos/${repo}`, { json: true, accept: 'application/vnd.github+json' });
    out.extractor = 'github-api';
    out.status = r.status;
    out.source = `https://api.github.com/repos/${repo}`;
    if (r.body)
      out.facts = { title: r.body.full_name, description: r.body.description, license: r.body.license?.spdx_id, stars: r.body.stargazers_count, last_push: r.body.pushed_at, created: r.body.created_at, homepage: r.body.homepage, topics: r.body.topics, archived: r.body.archived };
    const readme = await get(`https://raw.githubusercontent.com/${repo}/HEAD/README.md`);
    if (readme.body) out.refs = extractRefs(readme.body);
    return out;
  }
  const zen = /zenodo\.org\/records?\/(\d+)/.exec(rec.url);
  if (zen) {
    const r = await get(`https://zenodo.org/api/records/${zen[1]}`, { json: true });
    out.extractor = 'zenodo-api';
    out.status = r.status;
    out.source = `https://zenodo.org/api/records/${zen[1]}`;
    if (r.body) {
      const m = r.body.metadata || {};
      out.facts = { title: m.title, doi: r.body.doi, license: m.license?.id, published: m.publication_date, creators: (m.creators || []).map((c) => c.name), version: m.version, resource_type: m.resource_type?.type };
      out.refs = extractRefs(m.description || '');
    }
    return out;
  }
  if (u.hostname === 'doi.org' || u.hostname === 'dx.doi.org') {
    const doi = decodeURIComponent(u.pathname.slice(1));
    out.extractor = 'doi-csl';
    out.refs = { doi: [doi] };
    return out;
  }
  const r = await get(rec.url, { accept: 'text/html,application/xhtml+xml' });
  out.extractor = 'html-meta';
  out.status = r.status;
  out.source = r.final_url;
  if (r.body && typeof r.body === 'string') {
    out.facts = htmlMeta(r.body.slice(0, 400000));
    out.refs = extractRefs(r.body.slice(0, 400000));
    if (out.facts.doi) out.refs.doi = uniq([out.facts.doi, ...(out.refs.doi || [])]);
  }
  return out;
}

async function enrichCard(rec) {
  const ref = rec.upstream_sha || 'main';
  const url = `https://huggingface.co/datasets/${rec.hf_id}/raw/${ref}/README.md`;
  const r = await get(url);
  const out = { url, fetched_at: now(), extractor: 'hf-dataset-card', status: r.status, upstream_sha: rec.upstream_sha, facts: { missing: r.status === 404 }, refs: {} };
  if (r.body) {
    out.refs = extractRefs(r.body);
    const fm = /^---\n([\s\S]*?)\n---/.exec(r.body)?.[1] || '';
    const field = (k) => new RegExp(`^${k}:\\s*(.+)$`, 'm').exec(fm)?.[1]?.trim() || null;
    out.facts = {
      pretty_name: field('pretty_name'),
      source_datasets: [...fm.matchAll(/^source_datasets:\n((?:\s*-\s*.+\n?)+)/gm)].flatMap((m) => m[1].split('\n').map((s) => s.replace(/^\s*-\s*/, '').trim()).filter(Boolean)),
      annotations_creators: [...fm.matchAll(/^annotations_creators:\n((?:\s*-\s*.+\n?)+)/gm)].flatMap((m) => m[1].split('\n').map((s) => s.replace(/^\s*-\s*/, '').trim()).filter(Boolean)),
      language_creators: listField(fm, 'language_creators'),
      multilinguality: listField(fm, 'multilinguality'),
      license: field('license'),
      license_name: field('license_name'),
      license_link: field('license_link'),
      card_length: r.body.length,
      has_citation: Boolean(out.refs.bibtex) || /citation/i.test(r.body),
      ...cardSections(r.body),
      hours: statedHours(r.body),
    };
  }
  return out;
}

// "59 hours of speech", "~120 hrs of audio", "1,200 hours" near audio/speech words. Keeps the snippet as evidence.
function statedHours(md) {
  const text = md.replace(/^---\n[\s\S]*?\n---/, '');
  const hits = [];
  const re = /(?:~|≈|about |approximately |over |more than )?(\d{1,3}(?:,\d{3})*(?:\.\d+)?|\d+(?:\.\d+)?)\s*\+?\s*-?\s*(hours?|hrs?)\b/gi;
  for (const m of text.matchAll(re)) {
    const v = Number(m[1].replace(/,/g, ''));
    if (!v || v > 200000) continue;
    const ctx = text.slice(Math.max(0, m.index - 80), m.index + m[0].length + 80).replace(/\s+/g, ' ');
    if (!/audio|speech|record|transcri|spoken|utteran|corpus|dataset|data/i.test(ctx)) continue;
    if (/per (speaker|day|week)|minutes? per|training (took|time)|gpu|epoch/i.test(ctx)) continue;
    hits.push({ value: v, snippet: ctx.trim() });
  }
  if (!hits.length) return null;
  hits.sort((a, b) => b.value - a.value);
  return { value: hits[0].value, snippet: hits[0].snippet, mentions: hits.length };
}

const listField = (fm, k) => {
  const block = new RegExp(`^${k}:\\n((?:\\s*-\\s*.+\\n?)+)`, 'm').exec(fm)?.[1];
  if (block) return block.split('\n').map((s) => s.replace(/^\s*-\s*/, '').trim()).filter(Boolean);
  const inline = new RegExp(`^${k}:\\s*(.+)$`, 'm').exec(fm)?.[1];
  return inline ? inline.replace(/[[\]'"]/g, '').split(',').map((s) => s.trim()).filter(Boolean) : [];
};

// Standard HF dataset-card sections → the facts curators and users care about most.
const SECTION_MAP = {
  curators: [/dataset curators?/i, /curated by/i, /maintainers?/i, /^authors?$/i, /dataset card authors?/i],
  curation_rationale: [/curation rationale/i, /motivation/i],
  collection: [/data collection/i, /initial data collection/i, /source data/i, /collection and processing/i, /data sources?/i, /methodology/i, /how (was|is) .* (collected|created)/i],
  source_producers: [/source (language|data) producers/i],
  annotation: [/annotation process/i, /^annotations?$/i, /who are the annotators/i, /annotation/i],
  uses: [/direct use/i, /^uses?$/i, /intended uses?/i, /use cases?/i, /applications?/i],
  out_of_scope: [/out-of-scope/i],
  tasks: [/supported tasks/i, /tasks? and leaderboards/i],
  limitations: [/bias, risks/i, /limitations/i, /discussion of biases/i, /known limitations/i],
  personal_info: [/personal and sensitive/i, /privacy/i],
  licensing: [/licensing information/i, /^licen[sc]e/i],
  citation: [/citation/i],
};
const PLACEHOLDER = /\[more information needed\]|\[needs more information\]|^\s*$/i;
function cardSections(md) {
  const body = md.replace(/^---\n[\s\S]*?\n---\n?/, '').replace(/<!--[\s\S]*?-->/g, '');
  const parts = body.split(/\n(?=#{1,4}\s)/);
  const found = {};
  for (const part of parts) {
    const head = /^#{1,4}\s+(.+)/.exec(part)?.[1]?.replace(/[*_`#]/g, '').trim();
    if (!head) continue;
    let text = part.replace(/^#{1,4}\s+.+\n?/, '').trim();
    if (PLACEHOLDER.test(text) || text.length < 15) continue;
    text = text.replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/<[^>]+>/g, '').replace(/\n{3,}/g, '\n\n').trim();
    for (const [key, pats] of Object.entries(SECTION_MAP)) {
      if (found[key]) continue;
      if (pats.some((re) => re.test(head))) {
        found[key] = { heading: head, text: text.length > 1500 ? text.slice(0, 1499) + '…' : text };
        break;
      }
    }
  }
  return { sections: found };
}

// ---------- paper resolution ----------
function parseArxivAtom(xml) {
  const entries = {};
  for (const e of xml.split('<entry>').slice(1)) {
    const tag = (t) => new RegExp(`<${t}[^>]*>([\\s\\S]*?)</${t}>`).exec(e)?.[1]?.replace(/\s+/g, ' ').trim() || null;
    const id = /arxiv\.org\/abs\/(\d{4}\.\d{4,5})/.exec(tag('id') || '')?.[1];
    if (!id) continue;
    entries[id] = {
      title: tag('title'),
      abstract: tag('summary'),
      authors: [...e.matchAll(/<author>\s*<name>([^<]+)<\/name>/g)].map((m) => m[1].trim()),
      published: tag('published'),
      year: Number((tag('published') || '').slice(0, 4)) || null,
      doi: tag('arxiv:doi'),
      venue: tag('arxiv:journal_ref'),
      categories: [...e.matchAll(/<category[^>]*term="([^"]+)"/g)].map((m) => m[1]),
      url: `https://arxiv.org/abs/${id}`,
      pdf: `https://arxiv.org/pdf/${id}`,
    };
  }
  return entries;
}

async function resolveArxiv(ids) {
  const res = {};
  for (let i = 0; i < ids.length; i += 50) {
    const batch = ids.slice(i, i + 50);
    const url = `https://export.arxiv.org/api/query?id_list=${batch.join(',')}&max_results=${batch.length}`;
    const r = await get(url, { accept: 'application/atom+xml' });
    const parsed = r.body ? parseArxivAtom(r.body) : {};
    for (const id of batch) res[id] = parsed[id] ? { ...parsed[id], resolved_via: url, status: 'resolved' } : { status: r.body ? 'not_found' : `http_${r.status}`, resolved_via: url };
    await sleep(3100); // arXiv API etiquette: one request every 3 seconds
  }
  return res;
}

async function resolveDoi(doi) {
  const url = `https://doi.org/${encodeURI(doi)}`;
  const r = await get(url, { json: true, accept: 'application/vnd.citationstyles.csl+json' });
  if (!r.body) return { status: `http_${r.status}`, resolved_via: url };
  const c = r.body;
  return {
    status: 'resolved',
    resolved_via: url,
    title: Array.isArray(c.title) ? c.title[0] : c.title,
    authors: (c.author || []).map((a) => [a.given, a.family].filter(Boolean).join(' ') || a.literal),
    year: c.issued?.['date-parts']?.[0]?.[0] || null,
    venue: c['container-title'] || c.publisher || null,
    abstract: c.abstract?.replace(/<[^>]+>/g, '') || null,
    url: c.URL || url,
    doi,
    type: c.type,
  };
}

async function s2Citations(papers) {
  if (!process.env.S2_API_KEY) return;
  const ids = Object.keys(papers).map((k) => (k.startsWith('arxiv:') ? `arXiv:${k.slice(6)}` : k.startsWith('doi:') ? `DOI:${k.slice(4)}` : null)).filter(Boolean);
  for (let i = 0; i < ids.length; i += 400) {
    const batch = ids.slice(i, i + 400);
    const res = await fetch('https://api.semanticscholar.org/graph/v1/paper/batch?fields=citationCount,openAccessPdf,venue,externalIds', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': process.env.S2_API_KEY },
      body: JSON.stringify({ ids: batch }),
    });
    if (!res.ok) return;
    const rows = await res.json();
    rows.forEach((row, j) => {
      if (!row) return;
      const raw = batch[j];
      const key = raw.startsWith('arXiv:') ? `arxiv:${raw.slice(6)}` : `doi:${raw.slice(4).toLowerCase()}`;
      const pp = papers[key];
      if (!pp) return;
      pp.citation_count = row.citationCount;
      pp.open_access_pdf ||= row.openAccessPdf?.url || null;
      pp.semantic_scholar = { paperId: row.paperId, fetched_at: now() };
    });
  }
}

// ---------- main ----------
async function main() {
  const hf = readJSON(p('data/hf/datasets.json'), { records: [] }).records.filter((r) => r.status === 'active');
  const subs = listJSON(p('data/submissions')).map((f) => readJSON(f));
  const linksFile = readJSON(p('data/enrichment/links.json'), { records: {} });
  const papersFile = readJSON(p('data/papers/papers.json'), { papers: {} });
  const links = linksFile.records;
  const papers = papersFile.papers;

  if (ALL || has('--links')) {
    const todo = subs.filter((r) => FORCE || !links[r.id]?.link || links[r.id].link.url !== r.url).slice(0, LIMIT);
    for (const r of todo) {
      (links[r.id] ||= {}).link = await enrichLink(r);
      console.log(`link  ${r.id} ${links[r.id].link.extractor} ${links[r.id].link.status ?? ''}`);
      await sleep(400);
    }
  }

  if (ALL || has('--cards')) {
    // Focused datasets first: their cards are the most informative per request.
    const todo = hf
      .filter((r) => !has('--audio-only') || r.media === 'audio')
      .filter((r) => FORCE || links[r.id]?.card?.upstream_sha !== r.upstream_sha)
      .sort((a, b) => (a.scope === b.scope ? b.downloads - a.downloads : a.scope === 'focused' ? -1 : 1))
      .slice(0, LIMIT);
    let n = 0;
    for (const r of todo) {
      (links[r.id] ||= {}).card = await enrichCard(r);
      if (++n % 50 === 0) {
        console.log(`cards ${n}/${todo.length}`);
        writeJSON(p('data/enrichment/links.json'), { ...linksFile, records: links }); // checkpoint
      }
      await sleep(150);
    }
  }

  // Collect paper references: HF arxiv/doi tags + anything extracted above.
  const relations = [];
  const refsByRecord = new Map();
  const addRef = (recId, key, how, evidenceUrl) => {
    if (!refsByRecord.has(recId)) refsByRecord.set(recId, new Map());
    const m = refsByRecord.get(recId);
    if (!m.has(key)) m.set(key, { how: new Set(), evidence: new Set() });
    m.get(key).how.add(how);
    if (evidenceUrl) m.get(key).evidence.add(evidenceUrl);
  };
  const models = readJSON(p('data/hf/models.json'), { records: [] }).records.filter((r) => r.status === 'active');
  for (const r of [...hf, ...models]) {
    for (const a of r.arxiv || []) addRef(r.id, `arxiv:${a}`, 'hf-tag:arxiv', r.url);
    if (r.doi) addRef(r.id, `doi:${r.doi.toLowerCase()}`, 'hf-tag:doi', r.url);
  }
  for (const r of subs) if (r.doi) addRef(r.id, `doi:${r.doi.toLowerCase()}`, 'submission:citation', r.provenance?.submission?.issue_url);
  for (const [id, e] of Object.entries(links)) {
    for (const kind of ['card', 'link']) {
      const x = e[kind];
      if (!x?.refs) continue;
      for (const a of x.refs.arxiv || []) addRef(id, `arxiv:${a}`, `${x.extractor}:arxiv-link`, x.url);
      for (const d of x.refs.doi || []) if (!d.startsWith('10.57967/hf')) addRef(id, `doi:${d.toLowerCase()}`, `${x.extractor}:doi`, x.url);
      for (const a of x.refs.acl || []) addRef(id, `acl:${a}`, `${x.extractor}:acl-anthology-link`, x.url);
    }
  }

  if (ALL || has('--papers')) {
    const allKeys = uniq([...refsByRecord.values()].flatMap((m) => [...m.keys()]));
    const arx = allKeys.filter((k) => k.startsWith('arxiv:') && (FORCE || !papers[k] || papers[k].status !== 'resolved')).map((k) => k.slice(6));
    console.log(`resolving ${arx.length} arXiv ids`);
    const got = await resolveArxiv(arx.slice(0, LIMIT));
    for (const [id, meta] of Object.entries(got)) papers[`arxiv:${id}`] = { id: `arxiv:${id}`, arxiv: id, ...meta, fetched_at: now() };

    const dois = allKeys.filter((k) => k.startsWith('doi:') && (FORCE || !papers[k] || papers[k].status !== 'resolved')).slice(0, LIMIT);
    console.log(`resolving ${dois.length} DOIs`);
    for (const k of dois) {
      papers[k] = { id: k, ...(await resolveDoi(k.slice(4))), fetched_at: now() };
      await sleep(300);
    }
    for (const k of allKeys.filter((k) => k.startsWith('acl:') && !papers[k])) {
      const id = k.slice(4);
      papers[k] = { id: k, acl: id, status: 'link_only', url: `https://aclanthology.org/${id}`, fetched_at: now() };
    }
    // Merge arXiv entry with its published DOI when both exist.
    for (const pp of Object.values(papers)) if (pp.arxiv && pp.doi && papers[`doi:${pp.doi.toLowerCase()}`]) papers[`doi:${pp.doi.toLowerCase()}`].same_as = pp.id;
    await s2Citations(papers);
  }

  for (const [recId, m] of refsByRecord)
    for (const [key, { how, evidence }] of m)
      relations.push({
        subject: recId,
        predicate: 'described_in',
        object: key,
        evidence: { source_urls: [...evidence], method: [...how].sort() },
        asserted_by: { type: 'upstream', name: 'scripts/enrich.mjs', at: now(), run_url: ctx.run_url, code_version: ctx.code_version },
        confidence: [...how].some((h) => h.startsWith('hf-tag') || h.startsWith('submission')) ? 0.95 : 0.7,
        review: { status: 'auto' },
      });

  writeJSON(p('data/enrichment/links.json'), {
    _provenance: { description: 'Facts extracted from record URLs and Hugging Face dataset cards. Each entry records the exact URL fetched (cards pinned to the upstream commit sha), HTTP status, time, and extractor.', generated_by: 'scripts/enrich.mjs', updated_at: now(), ...ctx },
    records: links,
  });
  writeJSON(p('data/papers/papers.json'), {
    _provenance: { description: 'Papers referenced by catalog records, resolved via the arXiv API, doi.org (CSL-JSON content negotiation) and optionally Semantic Scholar. resolved_via holds the exact request URL.', generated_by: 'scripts/enrich.mjs', updated_at: now(), ...ctx },
    papers,
  });
  writeJSON(p('data/relations/auto-upstream.json'), {
    _provenance: { description: 'Record → paper relations found in upstream metadata (HF tags, dataset cards, landing pages). Regenerated by scripts/enrich.mjs; do not edit by hand — add reviewed or agent-extracted relations in a separate file.', generated_by: 'scripts/enrich.mjs', updated_at: now() },
    relations: relations.sort((a, b) => (a.subject + a.object).localeCompare(b.subject + b.object)),
  });
  console.log(`links: ${Object.keys(links).length} records, papers: ${Object.keys(papers).length}, relations: ${relations.length}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
