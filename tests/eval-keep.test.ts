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

describe('keepTrialDocs copies only what was written', () => {
  it('copies no link: a link out of a trial folder is left behind', () => {
    const outside = makeTempDir('keep-outside-');
    fs.writeFileSync(path.join(outside, 'secret.txt'), 'not a document\n');
    const knowledge = writtenDocs(makeTempDir('keep-link-'), 'written\n');
    // A junction on Windows needs no privilege; a directory symlink elsewhere.
    fs.symlinkSync(outside, path.join(knowledge, 'ext'), 'junction');
    const dest = path.join(makeTempDir('keep-dest-'), 'run');

    keepTrialDocs([knowledge], dest);

    expect(fs.existsSync(path.join(dest, 'trial-1', 'repos', 'orders-api', 'interfaces.md'))).toBe(
      true,
    );
    expect(fs.existsSync(path.join(dest, 'trial-1', 'ext'))).toBe(false);
  });
});

describe('keepTrialDocs keeps the documents by name, and nothing else', () => {
  it('leaves a hard link behind, though it has a document’s name', () => {
    const outside = makeTempDir('keep-outside-');
    fs.writeFileSync(path.join(outside, 'secret.txt'), 'not a document\n');
    const knowledge = writtenDocs(makeTempDir('keep-hard-'), 'written\n');
    fs.linkSync(path.join(outside, 'secret.txt'), path.join(knowledge, 'portfolio.md'));
    const dest = path.join(makeTempDir('keep-dest-'), 'run');

    keepTrialDocs([knowledge], dest);

    expect(fs.existsSync(path.join(dest, 'trial-1', 'portfolio.md'))).toBe(false);
    expect(fs.existsSync(path.join(dest, 'trial-1', 'cross-repo-map.md'))).toBe(true);
  });

  it('leaves a linked repo folder and any file it does not expect behind', () => {
    const outside = makeTempDir('keep-outside-');
    fs.writeFileSync(path.join(outside, 'card.md'), 'not a document\n');
    const knowledge = writtenDocs(makeTempDir('keep-names-'), 'written\n');
    fs.symlinkSync(outside, path.join(knowledge, 'repos', 'elsewhere'), 'junction');
    fs.writeFileSync(path.join(knowledge, 'repos', 'orders-api', 'notes.md'), 'extra\n');
    const dest = path.join(makeTempDir('keep-dest-'), 'run');

    keepTrialDocs([knowledge], dest);

    const kept = path.join(dest, 'trial-1', 'repos');
    expect(fs.existsSync(path.join(kept, 'orders-api', 'interfaces.md'))).toBe(true);
    expect(fs.existsSync(path.join(kept, 'orders-api', 'notes.md'))).toBe(false);
    expect(fs.existsSync(path.join(kept, 'elsewhere'))).toBe(false);
  });
});
