import type { CitationReport, RunStats } from '../registry.js';

/** Said only when something needs a look: citations that point at nothing. */
/** Said when the redaction took something out, so the person knows to look at the repo. */
export function describeRedactions(count: number | undefined): string {
  if (count === undefined || count === 0) return '';
  return `${count} value${count === 1 ? '' : 's'} shaped like a credential redacted from the docs (see meta.json)`;
}

/** Said when citations ran past the end of their file and were cut to it before the check. */
export function describeRepairs(count: number | undefined): string {
  if (count === undefined || count === 0) return '';
  return `${count} citation${count === 1 ? '' : 's'} cut to the end of their file (see meta.json)`;
}

export function describeCitations(report: CitationReport): string {
  if (report.broken.length === 0) return '';
  return `${report.broken.length} of ${report.checked} citations do not resolve (see meta.json)`;
}

function duration(ms: number): string {
  return ms < 60_000 ? `${Math.round(ms / 1000)} s` : `${(ms / 60_000).toFixed(1)} min`;
}

/** One run, as a person scanning a batch log wants it: cost, time, effort, anything odd. */
export function describeRun(stats: RunStats): string {
  const parts = [
    `$${stats.costUsd.toFixed(2)}`,
    duration(stats.durationMs),
    `${stats.turns} ${stats.turns === 1 ? 'turn' : 'turns'}`,
  ];
  if (stats.deniedToolCalls > 0) {
    parts.push(
      `${stats.deniedToolCalls} ${stats.deniedToolCalls === 1 ? 'read' : 'reads'} outside the repo refused`,
    );
  }
  return parts.join(', ');
}

/**
 * git's failure text is a transcript — "Cloning into…", "remote: …", "fatal: …" — and the
 * only line worth a summary is the last fatal/error one. Keeps the whole thing out of a
 * one-line report; the user asked what failed, not for the log.
 */
export function oneLineError(message: string): string {
  const lines = message
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  const decisive = [...lines].reverse().find((l) => /^(fatal|error):/i.test(l));
  return (decisive ?? lines[0] ?? message).replace(/^(fatal|error):\s*/i, '');
}
