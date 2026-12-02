#!/usr/bin/env node

/**
 * Gate: user-visible error copy must go through lib/friendly-error-message.
 *
 * Two patterns are banned:
 *   1. `toast.error(<raw error>)` — `error.message`, `String(error)`, …
 *      The backend spews English io/tauri strings; users must get operation
 *      copy (or an `errorCode.*` sentence), with the raw text logged instead.
 *   2. `toast.error('中文…')` — hardcoded copy never follows the UI language.
 *
 * Findings are compared against `scripts/error-copy-baseline.json`, a ratchet:
 * a file may not exceed its recorded count, and lowering a number is always
 * welcome (`--update-baseline` rewrites the file with today's counts).
 */

import { readdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../app/flowix-web', import.meta.url));
const BASELINE_FILE = fileURLToPath(new URL('./error-copy-baseline.json', import.meta.url));
const SCAN_DIRS = ['features', 'lib', 'shared', 'platform'];
const EXTENSIONS = new Set(['.ts', '.tsx']);

const TOAST_LEVELS = 'error|warning|info|success';
// Only the *rendered* argument counts. `String(error).includes('CODE')` inside a
// ternary is a code check, not copy, so the patterns are anchored on the shapes
// that actually reach the toast: `x.message` first, `String(x)` first, and
// `<cond> ? x.message : …` / `<cond> ? String(x) : …`.
const RAW_ERROR = new RegExp(
  `toast\\.(?:${TOAST_LEVELS})\\(\\s*(?:[\\w.]+\\.message\\s*[,)]|String\\(\\s*\\w+\\s*\\)\\s*[,)])`
  + `|toast\\.(?:${TOAST_LEVELS})\\([^;]{0,300}?\\?\\s*(?:[\\w.]+\\.message|String\\(\\s*\\w+\\s*\\))\\s*:`,
);
const HARDCODED = new RegExp(`toast\\.(?:${TOAST_LEVELS})\\(\\s*['"\`][^'"\`]*[\\u4e00-\\u9fff]`);

function walk(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules') continue;
      walk(full, out);
      continue;
    }
    const dot = entry.name.lastIndexOf('.');
    if (dot < 0) continue;
    if (!EXTENSIONS.has(entry.name.slice(dot))) continue;
    if (/\.(test|spec)\./.test(entry.name)) continue;
    out.push(full);
  }
  return out;
}

function collect() {
  const findings = [];
  for (const dir of SCAN_DIRS) {
    for (const file of walk(join(ROOT, dir))) {
      const rel = relative(ROOT, file).replaceAll('\\', '/');
      const lines = readFileSync(file, 'utf8').split('\n');
      lines.forEach((line, index) => {
        if (line.trimStart().startsWith('//') || line.trimStart().startsWith('*')) return;
        if (RAW_ERROR.test(line)) findings.push({ rel, line: index + 1, rule: 'raw-error', text: line.trim() });
        else if (HARDCODED.test(line)) findings.push({ rel, line: index + 1, rule: 'hardcoded-copy', text: line.trim() });
      });
    }
  }
  return findings;
}

function countByFile(findings) {
  const counts = {};
  for (const finding of findings) {
    counts[finding.rel] ??= { 'raw-error': 0, 'hardcoded-copy': 0 };
    counts[finding.rel][finding.rule] += 1;
  }
  return counts;
}

const findings = collect();
const counts = countByFile(findings);
const updating = process.argv.includes('--update-baseline');

if (updating) {
  writeFileSync(BASELINE_FILE, `${JSON.stringify(counts, null, 2)}\n`);
  console.log(`error-copy baseline written: ${findings.length} finding(s) across ${Object.keys(counts).length} file(s)`);
  process.exit(0);
}

const baseline = existsSync(BASELINE_FILE) ? JSON.parse(readFileSync(BASELINE_FILE, 'utf8')) : {};
const failures = [];

for (const [file, rules] of Object.entries(counts)) {
  for (const [rule, count] of Object.entries(rules)) {
    const allowed = baseline[file]?.[rule] ?? 0;
    if (count > allowed) {
      failures.push(
        `${file}: ${count} × ${rule} (baseline ${allowed})\n`
        + findings
          .filter((finding) => finding.rel === file && finding.rule === rule)
          .map((finding) => `    ${finding.rel}:${finding.line}  ${finding.text.slice(0, 120)}`)
          .join('\n'),
      );
    }
  }
}

const relivable = [];
for (const [file, rules] of Object.entries(baseline)) {
  if (file.startsWith('_')) continue;
  for (const [rule, allowed] of Object.entries(rules)) {
    const count = counts[file]?.[rule] ?? 0;
    if (count < allowed) relivable.push(`${file}: ${rule} ${allowed} → ${count}`);
  }
}

if (failures.length > 0) {
  console.error(`错误文案门禁未通过（${findings.length} 处命中）:\n`);
  console.error(failures.join('\n\n'));
  console.error('\n规则：用户可见错误必须走 describeError / friendlyErrorMessage，'
    + '原始错误只进日志；新增提示文案必须进 i18n。');
  process.exit(1);
}

console.log(`error-copy: ${findings.length} 处已知例外（基线内），无新增。`);
if (relivable.length > 0) {
  console.log(`ℹ 可下调基线（ratchet 需人工确认写入）:\n  ${relivable.join('\n  ')}`);
}
