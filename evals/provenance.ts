import { execFileSync } from 'node:child_process';

/**
 * When an eval result counts as evidence about a commit. pass^k over three trials, every
 * required grade, and nothing uncommitted in what the eval runs: otherwise no commit
 * describes the code that produced the result, and nobody can run it again.
 */

/** Trials a release-grade result needs: pass^3, the bar EXPECTED.md was written for. */
export const RELEASE_TRIALS = 3;

/**
 * What the eval runs, in this repository: the source, the eval itself, the fixture, and what
 * decides the installed Agent SDK. Results already written to evals/released/ are output,
 * not input, and an untracked note elsewhere in the tree changes nothing that runs.
 */
export const CURATOR_INPUTS = [
  'src',
  'evals',
  'agent-kit/test-fixture',
  'package.json',
  'package-lock.json',
  'tsconfig.json',
  'tsconfig.build.json',
  ':(exclude)evals/released',
] as const;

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
      'it ran with uncommitted changes to what the eval runs (src, evals, the fixture or the package files), so no commit describes it',
    );
  }
  if (run.trials < RELEASE_TRIALS) {
    reasons.push(`${run.trials} trial(s); a release-grade result needs ${RELEASE_TRIALS}`);
  }
  if (run.failedRequired) reasons.push('a required grade failed, or a trial did not finish');
  return { releaseGrade: reasons.length === 0, reasons };
}

/**
 * Whether anything the eval runs has uncommitted changes, untracked files included. git is
 * started by bare name with this repository as its working folder: the eval runs only from a
 * checkout of this project, never inside a repository it studies.
 */
export function curatorInputsDirty(root: string): boolean {
  const status = execFileSync(
    'git',
    ['status', '--porcelain', '--untracked-files=all', '--', ...CURATOR_INPUTS],
    { cwd: root, encoding: 'utf8' },
  );
  return status.trim() !== '';
}
