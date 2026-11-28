/**
 * Release fingerprint.
 *
 * Computes a SHA-256 over the deployable source so the hosted `/release.json`
 * can be compared with the local release artifact. The digest covers, in
 * sorted UTF-8 path order: relative path + NUL + file bytes + NUL.
 *
 * Usage:
 *   node --import tsx tools/release/fingerprint.ts            # print digest
 *   node --import tsx tools/release/fingerprint.ts --write <release> <prompt>
 *       # also rewrites public/release.json
 */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

const root = process.cwd();

/** Files and directories that make up a deployable release. */
const releaseRoots = [
  '.nvmrc',
  'next.config.ts',
  'package.json',
  'package-lock.json',
  'tsconfig.json',
  'src',
  'netlify/database/migrations',
  'tools/jobs',
  'tools/local',
  'tools/ops',
];

const ignoredNames = new Set(['.DS_Store']);

function collect(path: string, files: string[]) {
  let stats;
  try {
    stats = statSync(path);
  } catch {
    return; // Optional roots (for example tools/ops) may not exist yet.
  }
  if (stats.isDirectory()) {
    for (const name of readdirSync(path)) {
      if (!ignoredNames.has(name)) collect(join(path, name), files);
    }
  } else if (stats.isFile()) {
    files.push(relative(root, path).split(sep).join('/'));
  }
}

export function releaseFiles(roots = releaseRoots) {
  const files: string[] = [];
  for (const entry of roots) collect(join(root, entry), files);
  return files.sort((a, b) => (Buffer.compare(Buffer.from(a), Buffer.from(b))));
}

export function fingerprint(files: string[]) {
  const hash = createHash('sha256');
  for (const file of files) {
    hash.update(file, 'utf8');
    hash.update('\0');
    hash.update(readFileSync(join(root, file)));
    hash.update('\0');
  }
  return hash.digest('hex');
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const files = releaseFiles();
  const sourceSha256 = fingerprint(files);
  const [, , flag, release, chatPrompt] = process.argv;
  if (flag === '--write') {
    if (!release || !chatPrompt) throw new Error('Usage: --write <release> <chat-prompt-version>');
    const marker = { release, sourceSha256, chatPrompt };
    writeFileSync(join(root, 'public/release.json'), JSON.stringify(marker, null, 2) + '\n');
    console.log(JSON.stringify(marker, null, 2));
  } else {
    console.log(JSON.stringify({ files: files.length, sourceSha256 }, null, 2));
  }
}
