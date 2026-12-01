import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { findReleaseEvidence } from '../evals/provenance.js';
import { commitFile, initGitRepo, makeTempDir } from './helpers.js';

/**
 * Before a release publishes, a committed, release-grade eval result has to cover the code it
 * ships. A result can only be committed after the commit it describes, and `npm version` then
 * bumps package.json, so "covers" means: the result's commit is an ancestor, and nothing the
 * eval runs has changed since, version numbers aside.
 */

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

function result(commit: string, over: Record<string, unknown> = {}): string {
  return JSON.stringify({
    commit,
    dirty: false,
    agentSdk: '0.3.327',
    trials: 3,
    releaseGrade: true,
    reasons: [],
    results: [1, 2, 3].map(() => ({
      grades: [
        { id: 'routes', required: true, pass: true },
        { id: 'silent-no-op', required: false, pass: false },
      ],
      costUsd: 0.2,
    })),
    ...over,
  });
}

/** A repo with curator inputs, an evaluated commit, and its result committed after it. */
function released(over: Record<string, unknown> = {}): { root: string; evaluated: string } {
  const root = makeTempDir('expert-relcheck-');
  initGitRepo(root);
  commitFile(root, 'package.json', '{\n  "name": "x",\n  "version": "0.1.14"\n}\n');
  const evaluated = commitFile(root, 'src/curator/prompts.ts', 'export const P = 1;\n');
  commitFile(root, `evals/released/${evaluated}.json`, result(evaluated, over), 'eval result');
  return { root, evaluated };
}

describe('findReleaseEvidence', () => {
  it('accepts a result for an ancestor when nothing the eval runs has changed since', () => {
    const { root, evaluated } = released();
    commitFile(root, 'CHANGELOG.md', '## [0.2.0]\n', 'docs');
    const found = findReleaseEvidence(root, 'HEAD');
    expect(found.ok).toBe(true);
    expect(found.message).toContain(evaluated.slice(0, 7));
  });

  it('accepts the version bump npm version makes', () => {
    const { root } = released();
    commitFile(root, 'package.json', '{\n  "name": "x",\n  "version": "0.2.0"\n}\n', '0.2.0');
    expect(findReleaseEvidence(root, 'HEAD').ok).toBe(true);
  });

  it('refuses when the curator source changed after the evaluated commit', () => {
    const { root } = released();
    commitFile(root, 'src/curator/prompts.ts', 'export const P = 2;\n', 'prompt change');
    const found = findReleaseEvidence(root, 'HEAD');
    expect(found.ok).toBe(false);
    expect(found.message).toContain('src/curator/prompts.ts');
  });

  it('refuses a dependency change in package.json, not only its version', () => {
    const { root } = released();
    commitFile(
      root,
      'package.json',
      '{\n  "name": "x",\n  "version": "0.1.14",\n  "dependencies": { "y": "1" }\n}\n',
      'dep',
    );
    expect(findReleaseEvidence(root, 'HEAD').ok).toBe(false);
  });

  it('refuses a result that is not release-grade, or whose required grades did not all pass', () => {
    expect(findReleaseEvidence(released({ releaseGrade: false }).root, 'HEAD').ok).toBe(false);
    expect(findReleaseEvidence(released({ dirty: true }).root, 'HEAD').ok).toBe(false);
    expect(findReleaseEvidence(released({ trials: 1 }).root, 'HEAD').ok).toBe(false);
    const failed = released({
      results: [{ grades: [{ id: 'routes', required: true, pass: false }], costUsd: 0.2 }],
      trials: 3,
    });
    expect(findReleaseEvidence(failed.root, 'HEAD').ok).toBe(false);
  });

  it('refuses a result for a commit that is not in the history being released', () => {
    const { root, evaluated } = released();
    const stray = 'f'.repeat(40);
    fs.renameSync(
      path.join(root, 'evals', 'released', `${evaluated}.json`),
      path.join(root, 'evals', 'released', `${stray}.json`),
    );
    fs.writeFileSync(path.join(root, 'evals', 'released', `${stray}.json`), result(stray));
    git(root, 'add', '-A');
    git(root, 'commit', '-q', '-m', 'stray');
    expect(findReleaseEvidence(root, 'HEAD').ok).toBe(false);
  });

  it('refuses when there is no result at all, and says how to make one', () => {
    const root = makeTempDir('expert-relcheck-none-');
    initGitRepo(root);
    commitFile(root, 'src/a.ts', 'x\n');
    const found = findReleaseEvidence(root, 'HEAD');
    expect(found.ok).toBe(false);
    expect(found.message).toMatch(/npm run eval -- --trials 3/);
  });
});
