#!/usr/bin/env node
// Convert a GitHub "Submit a language resource" issue into data/submissions/<slug>.json.
//
// Input:  ISSUE_JSON env var (the github.event.issue payload) or --file issue.json
// Output: writes the record file; prints a JSON result to stdout and, inside Actions,
//         sets outputs `ok`, `file`, `record_id`, `errors_md`.
// Exit code is 0 even on validation errors so the workflow can comment them back.

import { readFileSync, appendFileSync, existsSync } from 'node:fs';
import { relative } from 'node:path';
import { p, readJSON, writeJSON, listJSON, loadLanguages, languageIndex, slugify, runContext, RESOURCE_TYPES, MODALITIES } from './lib.mjs';

// Must match the `label:` values in .github/ISSUE_TEMPLATE/submit-resource.yml (checked by validate.mjs).
export const FIELDS = {
  'Resource name': 'resource_name',
  'Resource type': 'resource_type',
  URL: 'url',
  Languages: 'languages',
  Description: 'description',
  Modality: 'modality',
  Tasks: 'tasks',
  License: 'license',
  Access: 'access',
  'Creators / authors': 'creators',
  Year: 'year',
  'Citation or DOI': 'citation',
  'Data provenance': 'data_provenance',
  'Your relationship to the resource': 'relationship',
  Declarations: 'declarations',
};

export function parseIssueBody(body) {
  const out = {};
  const sections = ('\n' + (body || '').replace(/\r\n/g, '\n')).split(/\n### /).slice(1);
  for (const sec of sections) {
    const nl = sec.indexOf('\n');
    const label = (nl === -1 ? sec : sec.slice(0, nl)).trim();
    let value = nl === -1 ? '' : sec.slice(nl + 1).trim();
    if (value === '_No response_' || value === 'None') value = '';
    const key = FIELDS[label];
    if (key) out[key] = value;
  }
  return out;
}

const list = (s) => (s || '').split(/[,;\n]/).map((x) => x.trim()).filter(Boolean);
const DOI_RE = /\b(10\.\d{4,9}\/[^\s"<>]+)\b/;

export function buildRecord(issue, { languages = loadLanguages(), existing = [] } = {}) {
  const f = parseIssueBody(issue.body);
  const errors = [];
  const idx = languageIndex(languages);

  const name = (f.resource_name || issue.title.replace(/^\[Submission\]:\s*/i, '')).trim();
  if (!name) errors.push('**Resource name** is required.');

  const type = (f.resource_type || '').trim().toLowerCase();
  if (!RESOURCE_TYPES.includes(type)) errors.push(`**Resource type** must be one of: ${RESOURCE_TYPES.join(', ')}.`);

  let url = (f.url || '').trim();
  try {
    const u = new URL(url);
    if (!['http:', 'https:'].includes(u.protocol)) throw new Error();
    url = u.toString();
  } catch {
    errors.push('**URL** must be a full http(s) link.');
  }

  const langInputs = list(f.languages);
  const langs = [];
  const unknown = [];
  for (const raw of langInputs) {
    const code = idx.get(raw.toLowerCase());
    if (code) {
      if (!langs.includes(code)) langs.push(code);
    } else unknown.push(raw);
  }
  if (!langInputs.length) errors.push('**Languages** is required.');
  if (unknown.length)
    errors.push(
      `Unknown language(s): ${unknown.map((u) => `\`${u}\``).join(', ')}. Use an ISO 639-3 code from the Languages page, ` +
        `or open a PR adding the language to \`data/languages.json\`.`
    );

  const description = (f.description || '').trim();
  if (description.length < 20) errors.push('**Description** should be at least 20 characters.');

  const modality = (f.modality || '').trim().toLowerCase();
  if (!MODALITIES.includes(modality)) errors.push(`**Modality** must be one of: ${MODALITIES.join(', ')}.`);

  const dataProv = (f.data_provenance || '').trim();
  if (dataProv.length < 10) errors.push('**Data provenance** is required — tell us where the data came from.');

  const year = (f.year || '').trim();
  if (year && !/^(19|20)\d{2}$/.test(year)) errors.push('**Year** must be a 4-digit year.');

  const checked = (f.declarations || '').match(/- \[[xX]\]/g)?.length || 0;
  if (checked < 2) errors.push('Both **Declarations** must be ticked.');

  const slug = slugify(name);
  const id = `lnp:${slug}`;
  const file = `data/submissions/${slug}.json`;

  // Duplicate checks: same URL or same id from a *different* issue.
  for (const r of existing) {
    const sameIssue = r.provenance?.submission?.issue === issue.number;
    if (sameIssue) continue;
    if (r.url && url && r.url.replace(/\/$/, '') === url.replace(/\/$/, '')) errors.push(`This URL is already in the catalog as \`${r.id}\`. Use the Correction form to update it.`);
    else if (r.id === id) errors.push(`A record named \`${id}\` already exists. Please choose a more specific resource name.`);
  }

  const ctx = runContext();
  const now = new Date().toISOString();
  const prevFile = existsSync(p(file)) ? readJSON(p(file)) : null;
  const history = prevFile?.provenance?.history?.filter((h) => h.action !== 'validated') || [
    { at: issue.created_at, action: 'submitted', agent: issue.user?.login, detail: `issue #${issue.number}`, ref: issue.html_url },
  ];
  if (issue.updated_at && issue.updated_at !== issue.created_at && !history.some((h) => h.at === issue.updated_at))
    history.push({ at: issue.updated_at, action: 'revised', agent: issue.user?.login, detail: 'issue edited', ref: issue.html_url });
  history.push({ at: now, action: 'validated', agent: 'submission-bot', detail: errors.length ? `${errors.length} error(s)` : 'passed', ref: ctx.run_url });

  const citation = (f.citation || '').trim();
  const record = {
    id,
    type,
    source: 'community',
    title: name,
    url,
    description,
    languages: langs,
    modalities: modality ? [modality] : [],
    tasks: list(f.tasks),
    license: (f.license || '').trim() || null,
    access: (f.access || '').trim() || 'unknown',
    creators: list(f.creators),
    year: year ? Number(year) : null,
    citation: citation || null,
    doi: DOI_RE.exec(citation)?.[1] || null,
    status: 'active',
    provenance: {
      source: 'Community submission via GitHub issue form',
      source_url: url,
      data_provenance: dataProv,
      submission: {
        issue: issue.number,
        issue_url: issue.html_url,
        submitted_by: issue.user?.login || null,
        submitter_relationship: f.relationship || null,
        submitted_at: issue.created_at,
        last_edited_at: issue.updated_at,
        form: '.github/ISSUE_TEMPLATE/submit-resource.yml',
        declarations_accepted: checked >= 2,
      },
      review: prevFile?.provenance?.review || null,
      generated_by: { tool: 'scripts/issue-to-record.mjs', ...ctx },
      history,
    },
  };
  return { ok: errors.length === 0, errors, record, file };
}

function setOutput(name, value) {
  if (!process.env.GITHUB_OUTPUT) return;
  const delim = `EOF_${Math.random().toString(36).slice(2)}`;
  appendFileSync(process.env.GITHUB_OUTPUT, `${name}<<${delim}\n${value}\n${delim}\n`);
}

async function main() {
  const fileArg = process.argv.indexOf('--file');
  const raw = fileArg > -1 ? readFileSync(process.argv[fileArg + 1], 'utf8') : process.env.ISSUE_JSON;
  if (!raw) throw new Error('Provide ISSUE_JSON env or --file <issue.json>');
  const issue = JSON.parse(raw);

  const existing = [...listJSON(p('data/submissions')).map((f) => readJSON(f)), ...readJSON(p('data/hf/datasets.json'), { records: [] }).records];
  const { ok, errors, record, file } = buildRecord(issue, { existing });
  if (ok) writeJSON(p(file), record);

  const errors_md = errors.map((e) => `- ${e}`).join('\n');
  setOutput('ok', String(ok));
  setOutput('file', file);
  setOutput('record_id', record.id);
  setOutput('title', record.title);
  setOutput('errors_md', errors_md);
  console.log(JSON.stringify({ ok, file: relative(process.cwd(), p(file)), id: record.id, errors }, null, 2));
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch((e) => {
  console.error(e);
  process.exit(1);
});
