#!/usr/bin/env node

import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const packageJsonPath = resolve(root, 'package.json');
const packageJson = JSON.parse(readFileSync(packageJsonPath, 'utf8'));
const expectedPackageManager = 'npm@10.8.2';
const forbiddenRootFiles = ['pnpm-lock.yaml', 'pnpm-workspace.yaml'];
const failures = [];
const localEditorPackages = {
  '@tiptap/core': 'app/flowix-web/features/editor/core',
  '@tiptap/markdown': 'app/flowix-web/features/editor/extensions/markdown',
  '@tiptap/pm': 'app/flowix-web/features/editor/pm',
};

if (packageJson.packageManager !== expectedPackageManager) {
  failures.push(
    `package.json.packageManager must be ${expectedPackageManager}, got ${packageJson.packageManager ?? 'missing'}`,
  );
}

if (!existsSync(resolve(root, 'package-lock.json'))) {
  failures.push('root package-lock.json is missing');
} else {
  const lock = JSON.parse(readFileSync(resolve(root, 'package-lock.json'), 'utf8'));
  for (const [name, path] of Object.entries(localEditorPackages)) {
    const entry = lock.packages?.[`node_modules/${name}`];
    if (packageJson.dependencies?.[name] !== `file:${path}` || !entry?.link || entry.resolved !== path) {
      failures.push(`${name} must resolve to the local source at ${path}`);
    }
  }
  for (const [name, version] of Object.entries(packageJson.dependencies ?? {})) {
    if (!name.startsWith('@tiptap/')) continue;
    const entry = lock.packages?.[`node_modules/${name}`];
    if (!version.startsWith('file:') || !entry?.link || entry.resolved !== version.slice(5)) {
      failures.push(`${name} must use a local source link`);
    }
  }
  for (const [path, entry] of Object.entries(lock.packages ?? {})) {
    if (/(?:^|\/)node_modules\/@tiptap\/[^/]+$/.test(path) && !entry.link) {
      failures.push(`${path} must not resolve to a remote Tiptap package`);
    }
  }
}

for (const file of forbiddenRootFiles) {
  if (existsSync(resolve(root, file))) {
    failures.push(`${file} must not exist in the npm-managed root project`);
  }
}

if (failures.length > 0) {
  console.error(`\n❌ Package manager policy failed\n\n${failures.map((failure) => `  ${failure}`).join('\n')}\n`);
  process.exit(1);
}

console.log(`✓ Root package manager policy passed (${expectedPackageManager})`);
