import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const resourceTypes = new Map([
  ['/', ['index.html', 'text/html']],
  ['/case.js', ['case.js', 'text/javascript']],
  ['/styles.css', ['styles.css', 'text/css']],
]);

export async function withSmokePage(folder, run) {
  const resources = new Map(await Promise.all([...resourceTypes].map(async ([path, [file, type]]) =>
    [path, { type, body: await readFile(join(folder, file)) }])));
  try {
    const body = await readFile(join(folder, 'table-parser.worker.ts'));
    resources.set('/table-parser.worker.ts', { type: 'text/javascript', body });
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const server = createServer((request, response) => {
    const resource = resources.get(request.url?.split('?')[0]);
    if (!resource) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { 'Content-Type': `${resource.type}; charset=utf-8` }).end(resource.body);
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  try {
    return await run(`http://127.0.0.1:${server.address().port}/`);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}

export function runWebKitPage(url, budgetMs) {
  if (process.platform !== 'darwin') throw new Error('The WebKit smoke runner requires macOS and Swift');
  const script = fileURLToPath(new URL('./webkit-page.swift', import.meta.url));
  return promisify(execFile)('swift', [script, url, String(budgetMs)], {
    timeout: budgetMs + 15_000,
    maxBuffer: 16 * 1024 * 1024,
  }).then(({ stdout }) => stdout);
}
