// Upload release artifacts to a Cloudflare R2 bucket through the Wrangler CLI.
//
// Usage:
//   node scripts/upload-r2-artifacts.mjs <release-dir> <bucket> <prefix> <public-base> <file...>
//
// Rust-side release artifacts used to live on Tencent COS; R2 is now the only
// store the updater manifests and the website download links point at. Each
// object keeps its versioned name (artifacts are immutable per release), so a
// re-run only ever adds keys and never rewrites a published one.
//
// After every PUT the object is fetched back from the public origin and its
// SHA-256 is compared with the local file, which is what the release checklist
// requires before a manifest may reference it.
//
// FLOWIX_ARTIFACT_REV appends `?rev=<value>` to the public URL used for that
// read-back. Objects are cached with `max-age=31536000, immutable`, so
// republishing the same version (same key) would otherwise be verified against
// the stale edge copy. The query string changes the cache key without changing
// the R2 object key, and the manifest embeds the same suffix.

import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const [releaseDir, bucket, prefix, publicBase, ...fileNames] = process.argv.slice(2);

if (!releaseDir || !bucket || prefix === undefined || !publicBase || fileNames.length === 0) {
  throw new Error('Usage: node scripts/upload-r2-artifacts.mjs <release-dir> <bucket> <prefix> <public-base> <file...>');
}

const wrangler = process.env.WRANGLER?.trim() || 'wrangler';
const normalizedPrefix = prefix.replace(/^\/+|\/+$/gu, '');
const normalizedPublicBase = publicBase.replace(/\/+$/u, '');
const artifactRev = process.env.FLOWIX_ARTIFACT_REV?.trim() || '';
const revSuffix = artifactRev ? `?rev=${encodeURIComponent(artifactRev)}` : '';

function contentTypeFor(fileName) {
  if (fileName.endsWith('.dmg')) return 'application/x-apple-diskimage';
  if (fileName.endsWith('.exe')) return 'application/vnd.microsoft.portable-executable';
  if (fileName.endsWith('.gz')) return 'application/gzip';
  if (fileName.endsWith('.sig')) return 'text/plain; charset=utf-8';
  return 'application/octet-stream';
}

async function sha256OfResponse(response) {
  const hash = createHash('sha256');
  for await (const chunk of response.body) hash.update(chunk);
  return hash.digest('hex');
}

function sha256OfFile(filePath) {
  const hash = createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex');
}

for (const fileName of fileNames) {
  if (path.basename(fileName) !== fileName) {
    throw new Error(`Invalid artifact filename: ${fileName}`);
  }

  const filePath = path.join(releaseDir, fileName);
  const fileStat = fs.statSync(filePath, { throwIfNoEntry: false });
  if (!fileStat?.isFile()) {
    throw new Error(`Artifact is missing: ${filePath}`);
  }

  const key = [normalizedPrefix, fileName].filter(Boolean).join('/');
  const result = spawnSync(wrangler, [
    'r2', 'object', 'put', `${bucket}/${key}`,
    '--file', filePath,
    '--content-type', contentTypeFor(fileName),
    '--cache-control', 'public, max-age=31536000, immutable',
    '--content-disposition', `attachment; filename="${fileName}"`,
    '--remote',
  ], { stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8' });

  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`wrangler r2 object put failed for ${key}:\n${result.stdout ?? ''}${result.stderr ?? ''}`);
  }

  const publicUrl = `${normalizedPublicBase}/${key.split('/').map(encodeURIComponent).join('/')}${revSuffix}`;
  const response = await fetch(publicUrl);
  if (!response.ok) {
    throw new Error(`Public download check failed for ${key}: HTTP ${response.status}`);
  }
  const publicHash = await sha256OfResponse(response);
  const localHash = sha256OfFile(filePath);
  if (publicHash !== localHash) {
    throw new Error(`Public download SHA-256 mismatch for ${key}: expected ${localHash}, got ${publicHash}`);
  }

  console.log(`==> uploaded ${bucket}/${key} (${fileStat.size} bytes, sha256 ${localHash})`);
}
