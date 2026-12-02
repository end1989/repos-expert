import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { RELEASE_TRIALS, curatorInputsDirty, releaseVerdict } from '../evals/provenance.js';
import { commitFile, initGitRepo, makeTempDir } from './helpers.js';

/**
 * An eval result is evidence about one commit only if nothing the eval runs had uncommitted
 * changes, every required grade passed in every trial, and there were enough trials for
 * pass^k to mean something. The result from 2026-11-18 was none of that on the first count:
 * "dirty": true, so no commit describes the code that ran.
 */

describe('releaseVerdict', () => {
  const clean = { dirty: false, trials: RELEASE_TRIALS, failedRequired: false };

  it('calls a clean, complete, passing run release-grade', () => {
    expect(releaseVerdict(clean)).toEqual({ releaseGrade: true, reasons: [] });
  });

  it('refuses a run from uncommitted code, and says why', () => {
    const v = releaseVerdict({ ...clean, dirty: true });
    expect(v.releaseGrade).toBe(false);
    expect(v.reasons.join(' ')).toMatch(/uncommitted/);
  });

  it('refuses too few trials, and a failed required grade', () => {
    expect(releaseVerdict({ ...clean, trials: 1 }).releaseGrade).toBe(false);
    expect(releaseVerdict({ ...clean, failedRequired: true }).releaseGrade).toBe(false);
  });
});

describe('curatorInputsDirty', () => {
  function repo(): string {
    const root = makeTempDir('expert-evalprov-');
    initGitRepo(root);
    commitFile(root, 'src/curator/prompts.ts', 'export const P = 1;\n');
    commitFile(root, 'README.md', '# readme\n');
    return root;
  }

  it('is clean when what the eval runs is committed, whatever else lies around', () => {
    const root = repo();
    fs.writeFileSync(path.join(root, 'README.md'), '# edited\n');
    fs.writeFileSync(path.join(root, 'AUDIT-NOTES.md'), 'untracked notes\n');
    fs.mkdirSync(path.join(root, 'evals', 'released'), { recursive: true });
    fs.writeFileSync(path.join(root, 'evals', 'released', 'abc.json'), '{}\n');
    expect(curatorInputsDirty(root)).toBe(false);
  });

  it('is dirty when a source file is edited', () => {
    const root = repo();
    fs.writeFileSync(path.join(root, 'src', 'curator', 'prompts.ts'), 'export const P = 2;\n');
    expect(curatorInputsDirty(root)).toBe(true);
  });

  it('is dirty when a new, uncommitted file sits under src', () => {
    const root = repo();
    fs.writeFileSync(path.join(root, 'src', 'new.ts'), 'export {};\n');
    expect(curatorInputsDirty(root)).toBe(true);
  });

  it('fails closed: a change anywhere but the known non-inputs counts', () => {
    const root = repo();
    fs.mkdirSync(path.join(root, 'lib'));
    fs.writeFileSync(path.join(root, 'lib', 'helper.ts'), 'export {};\n');
    expect(curatorInputsDirty(root)).toBe(true);
    fs.rmSync(path.join(root, 'lib'), { recursive: true });
    fs.writeFileSync(path.join(root, '.npmrc'), 'ignore-scripts=true\n');
    expect(curatorInputsDirty(root)).toBe(true);
  });

  it('ignores what the eval never runs: top-level docs, docs/, .github, tests', () => {
    const root = repo();
    for (const file of [
      'CHANGELOG.md',
      'docs/plan.md',
      '.github/workflows/ci.yml',
      'tests/a.test.ts',
    ]) {
      fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      fs.writeFileSync(path.join(root, file), 'x\n');
    }
    expect(curatorInputsDirty(root)).toBe(false);
  });

  it("counts the fixture's own README, which the curator reads", () => {
    const root = repo();
    const readme = path.join(root, 'agent-kit', 'test-fixture', 'repos', 'orders-api', 'README.md');
    fs.mkdirSync(path.dirname(readme), { recursive: true });
    fs.writeFileSync(readme, '# orders-api\n');
    expect(curatorInputsDirty(root)).toBe(true);
  });

  it('ignores earlier reports in the gitignored evals/results/, which are output', () => {
    const root = repo();
    commitFile(root, '.gitignore', 'evals/results/\n');
    fs.mkdirSync(path.join(root, 'evals', 'results'), { recursive: true });
    fs.writeFileSync(path.join(root, 'evals', 'results', 'old.json'), '{}\n');
    expect(curatorInputsDirty(root)).toBe(false);
  });

  it('counts a gitignored file among the inputs, which the eval would load', () => {
    const root = repo();
    commitFile(root, '.gitignore', 'src/local.ts\n');
    fs.writeFileSync(path.join(root, 'src', 'local.ts'), 'export const LOCAL = 1;\n');
    expect(curatorInputsDirty(root)).toBe(true);
  });

  it('is dirty when the lockfile changed, which can change the runtime', () => {
    const root = repo();
    commitFile(root, 'package-lock.json', '{}\n');
    fs.writeFileSync(path.join(root, 'package-lock.json'), '{"changed":true}\n');
    expect(curatorInputsDirty(root)).toBe(true);
    execFileSync('git', ['checkout', '--', 'package-lock.json'], { cwd: root });
    expect(curatorInputsDirty(root)).toBe(false);
  });
});
