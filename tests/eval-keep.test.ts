import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { keepTrialDocs } from '../evals/keep.js';
import { makeTempDir } from './helpers.js';

/** A trial's knowledge folder as the curator leaves it. */
function writtenDocs(root: string, interfaces: string): string {
  const knowledge = path.join(root, 'knowledge');
  fs.mkdirSync(path.join(knowledge, 'repos', 'orders-api'), { recursive: true });
  fs.writeFileSync(path.join(knowledge, 'repos', 'orders-api', 'interfaces.md'), interfaces);
  fs.writeFileSync(path.join(knowledge, 'cross-repo-map.md'), '## Connected\n');
  return knowledge;
}

describe('keepTrialDocs', () => {
  it('keeps what each trial wrote, by trial number, so a failed grade can be read later', () => {
    const one = writtenDocs(makeTempDir('keep-1-'), 'trial one\n');
    const two = writtenDocs(makeTempDir('keep-2-'), 'trial two\n');
    const dest = path.join(makeTempDir('keep-dest-'), 'run');

    const kept = keepTrialDocs([one, two], dest);

    expect(kept).toEqual([path.join(dest, 'trial-1'), path.join(dest, 'trial-2')]);
    const read = (trial: string, ...p: string[]) =>
      fs.readFileSync(path.join(dest, trial, ...p), 'utf8');
    expect(read('trial-1', 'repos', 'orders-api', 'interfaces.md')).toBe('trial one\n');
    expect(read('trial-2', 'repos', 'orders-api', 'interfaces.md')).toBe('trial two\n');
    expect(read('trial-2', 'cross-repo-map.md')).toBe('## Connected\n');
  });

  it('skips a trial that wrote nothing, and keeps the numbering of the rest', () => {
    const written = writtenDocs(makeTempDir('keep-ok-'), 'written\n');
    const nothing = path.join(makeTempDir('keep-none-'), 'knowledge'); // never created
    const dest = path.join(makeTempDir('keep-dest-'), 'run');

    expect(keepTrialDocs([nothing, written], dest)).toEqual([path.join(dest, 'trial-2')]);
    expect(fs.existsSync(path.join(dest, 'trial-1'))).toBe(false);
  });
});
