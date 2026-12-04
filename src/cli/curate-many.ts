import type { ExpertConfig } from '../config.js';
import { CuratorError } from '../curator/errors.js';
import type { CitationReport, RepoStatus, RunStats } from '../registry.js';
import { describeCitations, describeRedactions, describeRepairs, describeRun } from './messages.js';

/** What curating one repo reports back: its cost when measured, and its citation check. */
export interface CurateResult {
  stats: RunStats | undefined;
  citations: CitationReport;
  /** Values shaped like a credential taken out of the docs before they were written. */
  redactedSecrets?: number;
  /** Citations cut to the end of their file before the check. */
  repairedCitations?: number;
}

/** Curates one repo. Test doubles may resolve to nothing. */
export type CurateOne = (cfg: ExpertConfig, status: RepoStatus) => Promise<CurateResult | void>;

/**
 * The real curator, loaded on first use: the Agent SDK is only imported by a run that is
 * about to spend, never by a dry run or a status check that merely passes through here.
 */
const curateRepo: CurateOne = async (cfg, status) =>
  (await import('../curator/curator.js')).curateRepo(cfg, status);

const failedRepos = (n: number): string => `${n} failed ${n === 1 ? 'repo' : 'repos'}`;

export interface CurateFailure {
  name: string;
  error: string;
}

/** Validates a `--concurrency` argument; throws with the CLI-facing message. */
export { parseConcurrency } from '../config.js';
export { describeRun } from './messages.js';

/**
 * Curates `statuses` with at most `concurrency` agents in flight, refilling a
 * slot as soon as one finishes. Per-repo failures never stop the batch;
 * they come back in input order regardless of when they happened.
 */
export async function curateMany(
  cfg: ExpertConfig,
  statuses: RepoStatus[],
  curateOne: CurateOne = curateRepo,
  concurrency: number = cfg.curateConcurrency,
): Promise<CurateFailure[]> {
  const total = statuses.length;
  const failures: (CurateFailure | undefined)[] = Array.from({ length: total }, () => undefined);
  let next = 0;
  let finished = 0;
  let spentUsd = 0;
  let measuredRepos = 0;
  /** Failed repos whose cost the runtime never reported: a timeout carries none. */
  let unmeasuredFailures = 0;

  async function worker(): Promise<void> {
    for (let i = next++; i < total; i = next++) {
      const status = statuses[i]!;
      try {
        const result = await curateOne(cfg, status);
        finished += 1;
        const stats = result?.stats;
        if (stats !== undefined) {
          spentUsd += stats.costUsd;
          measuredRepos += 1;
        }
        const notes = [
          stats !== undefined ? describeRun(stats) : '',
          result !== undefined ? describeCitations(result.citations) : '',
          describeRedactions(result?.redactedSecrets),
          describeRepairs(result?.repairedCitations),
        ].filter((n) => n.length > 0);
        console.log(
          `curated ${status.name} (${finished}/${total})${notes.length > 0 ? ` — ${notes.join('; ')}` : ''}`,
        );
      } catch (err) {
        const error = err instanceof Error ? err.message : String(err);
        failures[i] = { name: status.name, error };
        finished += 1;
        // A failed repo was still paid for: its spend counts, and is shown beside it.
        const stats = err instanceof CuratorError ? err.stats : undefined;
        if (stats !== undefined) {
          spentUsd += stats.costUsd;
          measuredRepos += 1;
        } else {
          unmeasuredFailures += 1;
        }
        console.error(
          `FAILED ${status.name}: ${error} (${finished}/${total})${stats !== undefined ? ` — ${describeRun(stats)}` : ''}`,
        );
      }
    }
  }

  const workers = Math.min(Math.max(1, concurrency), total);
  await Promise.all(Array.from({ length: workers }, () => worker()));
  if (measuredRepos > 0) {
    // A total that silently leaves out the runs that never reported reads as complete.
    const leftOut =
      unmeasuredFailures > 0
        ? `, plus ${failedRepos(unmeasuredFailures)} whose cost it did not report`
        : '';
    console.log(
      `Spent about $${spentUsd.toFixed(2)} across ${measuredRepos} ${measuredRepos === 1 ? 'repo' : 'repos'} (the agent runtime’s estimate, not a bill)${leftOut}.`,
    );
  } else if (unmeasuredFailures > 0) {
    console.log(
      `Spent: not known. The agent runtime did not report the cost of ${failedRepos(unmeasuredFailures)}.`,
    );
  }
  return failures.filter((f): f is CurateFailure => f !== undefined);
}
