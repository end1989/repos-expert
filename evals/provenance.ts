import { execFileSync } from 'node:child_process';

/**
 * When an eval result counts as evidence about a commit. pass^k over three trials, every
 * required grade, and nothing uncommitted in what the eval runs: otherwise no commit
 * describes the code that produced the result, and nobody can run it again.
 */

/** Trials a release-grade result needs: pass^3, the bar EXPECTED.md was written for. */
export const RELEASE_TRIALS = 3;

/**
 * What the eval runs, as a git pathspec: the whole tree, minus what it is known never to run.
 * Fail closed: a file nobody thought of — a new folder, an .npmrc — counts until it is listed
 * here. Left out: the documents at the top level and in agent-kit/ (the fixture's own README,
 * which the curator reads, stays in), docs/, CI, the test suite, release scripts, and eval
 * results, which are output.
 */
export const CURATOR_INPUTS = [
  '.',
  ':(exclude,glob)*.md',
  ':(exclude,glob)agent-kit/*.md',
  ':(exclude)docs',
  ':(exclude).github',
  ':(exclude)tests',
  ':(exclude)scripts',
  ':(exclude)evals/released',
] as const;

/**
 * Where a gitignored file would still be loaded by the eval. dist/ and node_modules/ are
 * ignored too, but the eval runs src/ through tsx, and the Agent SDK it gets is recorded by
 * version and pinned in package.json.
 */
const LOADED_FROM = ['src', 'evals', 'agent-kit/test-fixture'];

/** Gitignored output under LOADED_FROM: earlier reports. git lists the folder as one entry. */
const isOutput = (p: string): boolean => p.startsWith('evals/results/');

export interface Verdict {
  releaseGrade: boolean;
  /** Why it is not release-grade; empty when it is. */
  reasons: string[];
}

export function releaseVerdict(run: {
  dirty: boolean;
  trials: number;
  failedRequired: boolean;
}): Verdict {
  const reasons: string[] = [];
  if (run.dirty) {
    reasons.push(
      'it ran with uncommitted changes to what the eval runs, so no commit describes it',
    );
  }
  if (run.trials < RELEASE_TRIALS) {
    reasons.push(`${run.trials} trial(s); a release-grade result needs ${RELEASE_TRIALS}`);
  }
  if (run.failedRequired) reasons.push('a required grade failed, or a trial did not finish');
  return { releaseGrade: reasons.length === 0, reasons };
}

/**
 * Whether anything the eval runs has uncommitted changes: tracked, untracked, or gitignored
 * where the eval would load it. git is started by bare name with this repository as its
 * working folder: the eval runs only from a checkout of this project, never inside a
 * repository it studies.
 */
export function curatorInputsDirty(root: string): boolean {
  const status = (...args: string[]): string =>
    execFileSync('git', ['status', '--porcelain', '--untracked-files=all', ...args], {
      cwd: root,
      encoding: 'utf8',
    }).trim();
  if (status('--', ...CURATOR_INPUTS) !== '') return true;
  return status('--ignored=matching', '--', ...LOADED_FROM)
    .split('\n')
    .some((line) => line.startsWith('!! ') && !isOutput(line.slice(3)));
}
