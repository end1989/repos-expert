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

export interface Evidence {
  ok: boolean;
  message: string;
}

const HOW_TO_MAKE_ONE =
  'Run `npm run eval -- --trials 3` on a clean checkout of what you are releasing, and commit the evals/released/<sha>.json it writes.';

const git = (root: string, ...args: string[]): string =>
  execFileSync('git', args, {
    cwd: root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Why a recorded result is not release-grade, checked from its trials rather than its flag. */
function notReleaseGrade(r: Record<string, unknown>): string | null {
  if (r.releaseGrade !== true) return 'it is not marked release-grade';
  if (r.dirty !== false) return 'it ran with uncommitted changes';
  const trials = Array.isArray(r.results) ? r.results : [];
  if (typeof r.trials !== 'number' || r.trials < RELEASE_TRIALS || trials.length < RELEASE_TRIALS) {
    return `it has fewer than ${RELEASE_TRIALS} trials`;
  }
  const passed = trials.every(
    (t) =>
      isRecord(t) &&
      t.error === undefined &&
      Array.isArray(t.grades) &&
      t.grades.length > 0 &&
      t.grades.every((g) => isRecord(g) && (g.required !== true || g.pass === true)),
  );
  return passed ? null : 'a required grade failed, or a trial did not finish';
}

/** package.json or package-lock.json without the version fields `npm version` rewrites. */
function withoutVersions(text: string): string {
  try {
    const doc: unknown = JSON.parse(text);
    if (!isRecord(doc)) return text;
    delete doc.version;
    const packages = doc.packages;
    if (isRecord(packages) && isRecord(packages[''])) delete packages[''].version;
    return JSON.stringify(doc);
  } catch {
    return text;
  }
}

/** What the eval runs that differs between `from` and `to`, a version bump aside. */
function changedInputs(root: string, from: string, to: string): string[] {
  const names = git(root, 'diff', '--name-only', from, to, '--', ...CURATOR_INPUTS)
    .split('\n')
    .filter((n) => n.length > 0);
  return names.filter((name) => {
    if (name !== 'package.json' && name !== 'package-lock.json') return true;
    const at = (ref: string): string => {
      try {
        return git(root, 'show', `${ref}:${name}`);
      } catch {
        return '';
      }
    };
    return withoutVersions(at(from)) !== withoutVersions(at(to));
  });
}

/**
 * Whether a committed, release-grade eval result covers the code at `ref`: one in
 * evals/released/ at `ref`, for a commit in `ref`'s history, with nothing the eval runs
 * changed since but version numbers.
 */
export function findReleaseEvidence(root: string, ref: string): Evidence {
  let files: string[];
  try {
    files = git(root, 'ls-tree', '--name-only', `${ref}:evals/released`)
      .split('\n')
      .filter((f) => /^[0-9a-f]{40}\.json$/.test(f));
  } catch {
    files = [];
  }
  if (files.length === 0) {
    return {
      ok: false,
      message: `No eval result is recorded in evals/released/. ${HOW_TO_MAKE_ONE}`,
    };
  }
  const refused: string[] = [];
  for (const file of files) {
    const commit = file.replace(/\.json$/, '');
    let recorded: unknown;
    try {
      recorded = JSON.parse(git(root, 'show', `${ref}:evals/released/${file}`));
    } catch {
      refused.push(`${commit.slice(0, 7)}: unreadable`);
      continue;
    }
    if (!isRecord(recorded) || recorded.commit !== commit) {
      refused.push(`${commit.slice(0, 7)}: its commit field does not match its name`);
      continue;
    }
    const why = notReleaseGrade(recorded);
    if (why !== null) {
      refused.push(`${commit.slice(0, 7)}: ${why}`);
      continue;
    }
    try {
      git(root, 'merge-base', '--is-ancestor', commit, ref);
    } catch {
      refused.push(`${commit.slice(0, 7)}: not in the history of ${ref}`);
      continue;
    }
    const changed = changedInputs(root, commit, ref);
    if (changed.length > 0) {
      refused.push(`${commit.slice(0, 7)}: changed since — ${changed.join(', ')}`);
      continue;
    }
    return {
      ok: true,
      message: `The eval result for ${commit.slice(0, 7)} covers ${ref}: release-grade, and nothing the eval runs has changed since but version numbers.`,
    };
  }
  return {
    ok: false,
    message: `No recorded eval result covers ${ref}:\n  ${refused.join('\n  ')}\n${HOW_TO_MAKE_ONE}`,
  };
}
