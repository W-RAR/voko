// Compares the files a running site sends with a release's fingerprint (docs/verify.md).
// Usage: node scripts/verify-site.mjs https://callvoko.com [web-files.sha256]
// Without a file, it takes the one from the latest release on GitHub. Needs Node 22, nothing else.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

const LATEST = 'https://github.com/W-RAR/voko/releases/latest/download/web-files.sha256';
// The app's pages all get the same start file.
const PAGES = ['/', '/login', '/signup', '/call', '/talk'];

const [site, file] = process.argv.slice(2);
if (!site) {
  console.error('Usage: node scripts/verify-site.mjs https://example.org [web-files.sha256]');
  process.exit(2);
}

async function fingerprint() {
  if (file) return readFile(file, 'utf8');
  const response = await fetch(LATEST);
  if (!response.ok) throw new Error(`no fingerprint in the latest release (${response.status})`);
  return response.text();
}

const expected = new Map(
  (await fingerprint())
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const match = /^([0-9a-f]{64}) {2}\.\/(.+)$/.exec(line);
      if (!match) throw new Error('that is not a web-files.sha256 file');
      return [`/${match[2]}`, match[1]];
    }),
);
const start = expected.get('/index.html');
if (!start) throw new Error('the fingerprint has no index.html');
expected.delete('/index.html');
for (const page of PAGES) expected.set(page, start);

const problems = [];
const check = async ([path, hash]) => {
  const response = await fetch(new URL(path, site), {
    redirect: 'manual',
    // What a browser opening the page sends; some of it matters to a server picking its victims.
    headers: { Accept: path.includes('.') ? '*/*' : 'text/html', 'Cache-Control': 'no-cache' },
    signal: AbortSignal.timeout(30_000),
  });
  if (response.status !== 200) return problems.push(`${path}: answered ${response.status}`);
  // These could load or open something else without changing a file.
  for (const name of ['refresh', 'link']) {
    if (response.headers.has(name)) problems.push(`${path}: unexpected ${name} header`);
  }
  const actual = createHash('sha256')
    .update(Buffer.from(await response.arrayBuffer()))
    .digest('hex');
  if (actual !== hash) problems.push(`${path}: different from the release`);
};
const queue = [...expected];
await Promise.all(
  Array.from({ length: 6 }, async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      const [path] = next;
      await check(next).catch((err) => problems.push(`${path}: ${err.message}`));
    }
  }),
);

if (problems.length) {
  console.error(problems.sort().join('\n'));
  console.error(
    `\nNOT THE SAME: ${problems.length} of ${expected.size} checks failed. The site may run another version (compare the releases), or someone changed it.`,
  );
  process.exit(1);
}
console.log(`Same: all ${expected.size} files and pages match the release.`);
