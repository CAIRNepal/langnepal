#!/usr/bin/env node
// Validate repository data. Used by build.mjs and the PR check workflow.
//   node scripts/validate.mjs

import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { p, readJSON, listJSON, loadLanguages, RESOURCE_TYPES, MODALITIES } from './lib.mjs';
import { FIELDS } from './issue-to-record.mjs';

export function validateAll() {
  const errs = [];
  let languages = [];
  try {
    languages = loadLanguages();
  } catch (e) {
    return [`data/languages.json: ${e.message}`];
  }
  const codes = new Set();
  for (const l of languages) {
    if (codes.has(l.code)) errs.push(`languages.json: duplicate code ${l.code}`);
    codes.add(l.code);
    for (const k of ['code', 'name', 'hf_codes', 'family', 'lat', 'lng']) if (l[k] == null) errs.push(`languages.json: ${l.code} missing ${k}`);
    if (l.lat < 26 || l.lat > 30.5 || l.lng < 80 || l.lng > 88.3) errs.push(`languages.json: ${l.code} coordinates outside Nepal`);
  }

  const ids = new Set();
  for (const file of listJSON(p('data/submissions'))) {
    const where = `data/submissions/${basename(file)}`;
    let r;
    try {
      r = readJSON(file);
    } catch (e) {
      errs.push(`${where}: invalid JSON (${e.message})`);
      continue;
    }
    if (!/^lnp:[a-z0-9-]+$/.test(r.id || '')) errs.push(`${where}: id must look like lnp:<slug>`);
    if (`${r.id?.slice(4)}.json` !== basename(file)) errs.push(`${where}: filename must equal id slug`);
    if (ids.has(r.id)) errs.push(`${where}: duplicate id ${r.id}`);
    ids.add(r.id);
    if (!r.title) errs.push(`${where}: missing title`);
    if (!RESOURCE_TYPES.includes(r.type)) errs.push(`${where}: bad type ${r.type}`);
    if (!/^https?:\/\//.test(r.url || '')) errs.push(`${where}: bad url`);
    if (!Array.isArray(r.languages) || !r.languages.length) errs.push(`${where}: no languages`);
    for (const l of r.languages || []) if (!codes.has(l)) errs.push(`${where}: unknown language ${l}`);
    for (const m of r.modalities || []) if (!MODALITIES.includes(m)) errs.push(`${where}: bad modality ${m}`);
    const prov = r.provenance || {};
    if (!prov.source) errs.push(`${where}: provenance.source required`);
    if (!prov.data_provenance) errs.push(`${where}: provenance.data_provenance required`);
    if (!Array.isArray(prov.history) || !prov.history.length) errs.push(`${where}: provenance.history required`);
  }

  const cur = readJSON(p('data/curation.json'), { rules: [] });
  for (const [i, rule] of cur.rules.entries()) {
    for (const k of ['id', 'action', 'reason', 'by', 'date']) if (!rule[k]) errs.push(`curation.json rule ${i}: missing ${k}`);
    if (['set_languages', 'add_languages'].includes(rule.action)) for (const l of rule.languages || []) if (!codes.has(l)) errs.push(`curation.json rule ${i}: unknown language ${l}`);
  }

  // Relations (upstream, human, or agent-extracted).
  const PREDICATES = ['described_in', 'uses', 'derived_from', 'evaluates', 'same_as', 'related_to'];
  for (const file of listJSON(p('data/relations'))) {
    const where = `data/relations/${basename(file)}`;
    let rels;
    try {
      rels = readJSON(file).relations;
    } catch (e) {
      errs.push(`${where}: invalid JSON (${e.message})`);
      continue;
    }
    if (!Array.isArray(rels)) { errs.push(`${where}: "relations" must be an array`); continue; }
    rels.forEach((r, i) => {
      const at = `${where}[${i}]`;
      if (!r.subject || !r.object) errs.push(`${at}: subject and object required`);
      if (!PREDICATES.includes(r.predicate)) errs.push(`${at}: predicate must be one of ${PREDICATES.join(', ')}`);
      if (!['upstream', 'human', 'agent'].includes(r.asserted_by?.type)) errs.push(`${at}: asserted_by.type must be upstream|human|agent`);
      if (r.asserted_by?.type === 'agent') {
        if (!r.asserted_by.model) errs.push(`${at}: agent relations must name asserted_by.model`);
        if (!r.evidence?.quote && !r.evidence?.source_urls?.length) errs.push(`${at}: agent relations need evidence.quote or evidence.source_urls`);
        if (typeof r.confidence !== 'number') errs.push(`${at}: agent relations need numeric confidence`);
      }
      if (r.review && !['auto', 'unreviewed', 'accepted', 'rejected'].includes(r.review.status)) errs.push(`${at}: bad review.status`);
    });
  }

  // Issue form labels must stay in sync with the parser.
  const form = readFileSync(p('.github/ISSUE_TEMPLATE/submit-resource.yml'), 'utf8');
  const labels = [...form.matchAll(/^\s+label:\s*(.+)$/gm)].map((m) => m[1].trim().replace(/^["']|["']$/g, ''));
  for (const label of Object.keys(FIELDS)) if (!labels.includes(label)) errs.push(`submit-resource.yml: missing field label "${label}" expected by issue-to-record.mjs`);

  return errs;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const e = validateAll();
  if (e.length) {
    console.error(e.map((x) => ' - ' + x).join('\n'));
    process.exit(1);
  }
  console.log('Data OK');
}
