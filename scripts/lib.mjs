// Shared helpers for Lanepal scripts. No external dependencies.
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const p = (...parts) => join(ROOT, ...parts);

export function readJSON(file, fallback = undefined) {
  if (!existsSync(file)) {
    if (fallback !== undefined) return fallback;
    throw new Error(`Missing file: ${file}`);
  }
  return JSON.parse(readFileSync(file, 'utf8'));
}

export function writeJSON(file, data) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(data, null, 2) + '\n');
}

export function listJSON(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => f.endsWith('.json')).sort().map((f) => join(dir, f));
}

export function loadLanguages() {
  return readJSON(p('data/languages.json')).languages;
}

/** Map every HF/ISO code and lowercase name/search term to the canonical Lanepal language code. */
export function languageIndex(languages = loadLanguages()) {
  const byAlias = new Map();
  for (const l of languages) {
    for (const a of [l.code, ...l.hf_codes, l.name, ...(l.search_terms || [])]) {
      byAlias.set(String(a).toLowerCase(), l.code);
    }
    // "Nepal Bhasa (Newar)" -> also "nepal bhasa", "newar"
    for (const part of l.name.split(/[()]/)) if (part.trim()) byAlias.set(part.trim().toLowerCase(), l.code);
  }
  return byAlias;
}

export function slugify(s) {
  return String(s)
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'resource';
}

export function gitHead() {
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
  } catch {
    return null;
  }
}

/** Commits that touched a file: [{sha, author, date, subject}] (oldest first). */
export function gitHistory(file) {
  try {
    const out = execFileSync('git', ['log', '--follow', '--reverse', '--format=%H%x1f%an%x1f%aI%x1f%s', '--', file], {
      cwd: ROOT,
      stdio: ['ignore', 'pipe', 'ignore'],
    }).toString();
    return out
      .split('\n')
      .filter(Boolean)
      .map((line) => {
        const [sha, author, date, subject] = line.split('\x1f');
        return { sha, author, date, subject };
      });
  } catch {
    return [];
  }
}

export function runContext() {
  const { GITHUB_SERVER_URL, GITHUB_REPOSITORY, GITHUB_RUN_ID, GITHUB_WORKFLOW, GITHUB_ACTOR } = process.env;
  return {
    workflow: GITHUB_WORKFLOW || 'local',
    run_url: GITHUB_RUN_ID ? `${GITHUB_SERVER_URL}/${GITHUB_REPOSITORY}/actions/runs/${GITHUB_RUN_ID}` : null,
    actor: GITHUB_ACTOR || process.env.USER || 'unknown',
    code_version: gitHead(),
  };
}

export const RESOURCE_TYPES = ['dataset', 'corpus', 'model', 'paper', 'tool', 'lexicon', 'benchmark', 'other'];
export const MODALITIES = ['text', 'speech', 'parallel-text', 'image', 'video', 'sign', 'multimodal', 'other'];
export const MULTILINGUAL_THRESHOLD = 10;
