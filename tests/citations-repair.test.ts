import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { checkCitations, repairCitations } from '../src/curator/citations.js';
import { makeTempDir } from './helpers.js';

/** `n` numbered lines, ending with a newline. */
const lines = (n: number): string =>
  Array.from({ length: n }, (_, i) => `line ${i + 1}`).join('\n') + '\n';

function write(root: string, rel: string, body: string): void {
  fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  fs.writeFileSync(path.join(root, rel), body);
}

/** A repos folder: alpha has src/worker.js, both have src/index.js and an 11-line package.json. */
function reposFolder(): string {
  const root = makeTempDir('expert-repair-');
  write(root, 'alpha/src/worker.js', lines(9));
  write(root, 'alpha/src/index.js', lines(3));
  write(root, 'alpha/package.json', lines(11));
  write(root, 'beta/src/index.js', lines(3));
  write(root, 'beta/package.json', lines(11));
  write(root, 'alpha/.git/config', lines(5));
  return root;
}

const repair = (root: string, doc: string, across = true, excluded: string[] = []) =>
  repairCitations(
    root,
    { 'cross-repo-map.md': doc },
    { acrossRepos: across, excludedRepos: excluded },
  );

describe('repairCitations: a bare path in a portfolio doc', () => {
  it('writes in the one repo where the cited lines exist (#87)', () => {
    const root = reposFolder();
    const out = repair(root, 'fetch at `alpha/src/worker.js:4`, posts at `src/worker.js:8`.');
    expect(out.docs['cross-repo-map.md']).toBe(
      'fetch at `alpha/src/worker.js:4`, posts at `alpha/src/worker.js:8`.',
    );
    expect(out.repaired).toBe(1);
    expect(checkCitations(root, out.docs).broken).toEqual([]);
  });

  it('leaves it when more than one repo has the file, or none has those lines', () => {
    const root = reposFolder();
    for (const doc of ['see src/index.js:1', 'see src/worker.js:40', 'see src/nowhere.js:1']) {
      const out = repair(root, doc);
      expect(out.docs['cross-repo-map.md'], doc).toBe(doc);
      expect(out.repaired, doc).toBe(0);
    }
  });

  it('leaves a bare file name with no folder, which may be a host and port', () => {
    const root = reposFolder();
    expect(repair(root, 'worker.js:8').repaired).toBe(0);
  });

  it('never resolves into an excluded repo, or into .git', () => {
    const root = reposFolder();
    expect(repair(root, 'posts at src/worker.js:8', true, ['alpha']).repaired).toBe(0);
    expect(repair(root, 'see .git/config:1').repaired).toBe(0);
  });

  it('never resolves through a link that leads out of the repos folder', () => {
    const root = reposFolder();
    const outside = makeTempDir('expert-repair-out-');
    write(outside, 'src/secret.js', lines(5));
    try {
      fs.symlinkSync(outside, path.join(root, 'gamma'), 'junction');
    } catch {
      return; // this machine cannot make links
    }
    expect(repair(root, 'see src/secret.js:1').repaired).toBe(0);
  });

  it('is not done for a single repo’s docs, whose paths are already the repo’s', () => {
    const root = reposFolder();
    expect(repair(path.join(root, 'beta'), 'see src/worker.js:8', false).repaired).toBe(0);
  });
});

describe('repairCitations: a range that runs past the end of the file', () => {
  it('is cut at the last line when it starts on a real one', () => {
    const root = reposFolder();
    const out = repair(root, 'manifests: `alpha/package.json:1-15`, `beta/package.json:11-14`.');
    expect(out.docs['cross-repo-map.md']).toBe(
      'manifests: `alpha/package.json:1-11`, `beta/package.json:11`.',
    );
    expect(out.repaired).toBe(2);
    expect(checkCitations(root, out.docs).broken).toEqual([]);
  });

  it('is cut in a single repo’s docs too', () => {
    const root = reposFolder();
    const out = repair(path.join(root, 'alpha'), 'see src/worker.js:5-30', false);
    expect(out.docs['cross-repo-map.md']).toBe('see src/worker.js:5-9');
  });

  it('is left when it starts past the end, or ends on the line Read shows after a final newline', () => {
    const root = reposFolder();
    for (const doc of [
      'alpha/package.json:12-15',
      'alpha/package.json:1-12',
      'alpha/package.json:3',
    ]) {
      const out = repair(root, doc);
      expect(out.docs['cross-repo-map.md'], doc).toBe(doc);
      expect(out.repaired, doc).toBe(0);
    }
  });
});
