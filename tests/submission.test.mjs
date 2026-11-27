import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseIssueBody, buildRecord } from '../scripts/issue-to-record.mjs';
import { validateAll } from '../scripts/validate.mjs';

// Body exactly as GitHub renders an issue-form submission.
const body = `### Resource name

Nepal Bhasa Speech Corpus

### Resource type

dataset

### URL

https://example.org/nb-speech

### Languages

new, Nepali

### Description

Read speech recorded from 40 native speakers in Kathmandu Valley.

### Modality

speech

### Tasks

automatic speech recognition, TTS

### License

CC-BY-4.0

### Access

open

### Creators / authors

A. Shakya, B. Maharjan

### Year

2025

### Citation or DOI

https://doi.org/10.1234/abcd.5678

### Data provenance

Speakers recruited via community radio; written consent; recorded at 16 kHz.

### Your relationship to the resource

I am a creator / maintainer

### Declarations

- [X] The information above is accurate to the best of my knowledge.
- [X] I agree that this metadata is published in the Lanepal catalog under CC0.`;

const issue = { number: 42, title: '[Submission]: Nepal Bhasa Speech Corpus', body, html_url: 'https://github.com/o/r/issues/42', created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z', user: { login: 'someone' } };

test('parses issue form body', () => {
  const f = parseIssueBody(body);
  assert.equal(f.resource_name, 'Nepal Bhasa Speech Corpus');
  assert.equal(f.languages, 'new, Nepali');
  assert.match(f.declarations, /\[X\]/);
});

test('builds a valid record with provenance', () => {
  const { ok, errors, record, file } = buildRecord(issue, { existing: [] });
  assert.deepEqual(errors, []);
  assert.ok(ok);
  assert.equal(file, 'data/submissions/nepal-bhasa-speech-corpus.json');
  assert.deepEqual(record.languages, ['new', 'npi']);
  assert.equal(record.doi, '10.1234/abcd.5678');
  assert.equal(record.provenance.submission.submitted_by, 'someone');
  assert.equal(record.provenance.history[0].action, 'submitted');
  assert.match(record.provenance.data_provenance, /community radio/);
});

test('reports helpful errors', () => {
  const bad = { ...issue, body: body.replace('https://example.org/nb-speech', 'not a url').replace('new, Nepali', 'klingon').replace('- [X] I agree', '- [ ] I agree') };
  const { ok, errors } = buildRecord(bad, { existing: [] });
  assert.equal(ok, false);
  assert.ok(errors.some((e) => e.includes('URL')));
  assert.ok(errors.some((e) => e.includes('klingon')));
  assert.ok(errors.some((e) => e.includes('Declarations')));
});

test('rejects duplicate URL from another issue', () => {
  const { ok, errors } = buildRecord(issue, { existing: [{ id: 'hf:x/y', url: 'https://example.org/nb-speech/' }] });
  assert.equal(ok, false);
  assert.ok(errors[0].includes('hf:x/y'));
});

test('repository data is valid', () => {
  assert.deepEqual(validateAll(), []);
});
