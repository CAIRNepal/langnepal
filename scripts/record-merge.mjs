#!/usr/bin/env node
// After a submission PR is merged, stamp review provenance into the record(s) it added/changed.
//
//   PR_JSON=<github.event.pull_request> node scripts/record-merge.mjs data/submissions/x.json [...]

import { p, readJSON, writeJSON, runContext } from './lib.mjs';

const pr = JSON.parse(process.env.PR_JSON || '{}');
if (!pr.merged) {
  console.log('PR not merged; nothing to do.');
  process.exit(0);
}
const files = process.argv.slice(2).filter((f) => f.startsWith('data/submissions/') && f.endsWith('.json'));
const ctx = runContext();

for (const f of files) {
  let rec;
  try {
    rec = readJSON(p(f));
  } catch {
    console.log(`skip ${f} (deleted)`);
    continue;
  }
  const review = {
    pr: pr.number,
    pr_url: pr.html_url,
    merged_by: pr.merged_by?.login || null,
    merged_at: pr.merged_at,
    merge_commit: pr.merge_commit_sha,
    reviewers: [...new Set((pr.requested_reviewers || []).map((r) => r.login))],
  };
  rec.provenance.review = review;
  rec.provenance.history = (rec.provenance.history || []).filter((h) => !(h.action === 'merged' && h.ref === pr.html_url));
  rec.provenance.history.push({ at: pr.merged_at, action: 'merged', agent: review.merged_by, detail: `PR #${pr.number} → ${pr.base?.ref}`, ref: pr.html_url });
  rec.provenance.history.push({ at: new Date().toISOString(), action: 'published', agent: 'provenance-bot', detail: 'review provenance recorded; site rebuild triggered', ref: ctx.run_url });
  writeJSON(p(f), rec);
  console.log(`stamped ${f}`);
}
