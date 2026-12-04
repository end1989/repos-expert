import fs from 'node:fs';
import path from 'node:path';
import { isInside, resolveReal } from '../paths.js';
import type { BrokenCitation, CitationReport } from '../registry.js';
import { offLimits } from './confine.js';

export type { BrokenCitation, CitationReport };

/**
 * A mechanical check on what the curator wrote. The prompt requires every interface to
 * cite the file:line that defines it; this confirms each citation points at a file that
 * exists and a line that file actually has. It cannot tell whether the line says what the
 * document claims — but a citation to a line that is not there is certainly wrong, and
 * costs nothing to catch.
 */

export interface Citation {
  /** As written in the document, e.g. "src/server.js:5-7". */
  text: string;
  /** Repo-relative, forward slashes. */
  file: string;
  start: number;
  end: number;
}

/**
 * `path/to/name.ext:12`, `name.ext:12-30` (hyphen or en dash), optionally `./`-prefixed.
 * The filename needs an extension; a character before the path that could belong to a URL
 * or another word rules the match out, so `http://localhost:4000` is never a citation.
 */
const CITATION =
  /(?<![\w/.:@-])((?:\.\.?\/)?(?:[\w@.-]+\/)*[\w@-][\w@.-]*\.[A-Za-z0-9]+):(\d+)(?:\s*[-–]\s*(\d+))?(?!\w|\.\w)/g;

export function findCitations(text: string): Citation[] {
  const found: Citation[] = [];
  for (const m of text.matchAll(CITATION)) {
    const raw = (m[1] ?? '').replace(/\\/g, '/');
    const start = Number(m[2]);
    const end = m[3] === undefined ? start : Number(m[3]);
    found.push({ text: m[0], file: raw.replace(/^\.\//, ''), start, end });
  }
  return found;
}

interface Length {
  lines: number;
  /** Whether the last line ends with a newline: Read then numbers an empty line after it. */
  finalNewline: boolean;
}

function lengthOf(file: string): Length {
  const body = fs.readFileSync(file, 'utf8');
  if (body.length === 0) return { lines: 0, finalNewline: false };
  const lines = body.split(/\r?\n/).length;
  const finalNewline = body.endsWith('\n');
  return { lines: finalNewline ? lines - 1 : lines, finalNewline };
}

/**
 * The last line a citation may reach. Claude Code's Read tool numbers an empty line after a
 * file's final newline, as editors do, and a curator citing the whole file ends its range
 * there: `src/worker.js:1-9` for an 8-line file. A range may end on that line; a citation
 * of it alone points at nothing, and fails.
 */
function lastCitable(c: Citation, length: Length): number {
  return c.end > c.start && length.finalNewline ? length.lines + 1 : length.lines;
}

/** Where citations are judged: a repository, or the repos folder for the portfolio docs. */
interface Place {
  base: string;
  realRoot: string;
  excluded: Set<string>;
  lengths: Map<string, Length>;
}

function placeOf(root: string, excludedRepos: readonly string[]): Place {
  const base = path.resolve(root);
  return {
    base,
    realRoot: resolveReal(base),
    excluded: new Set(excludedRepos.map((name) => name.toLowerCase())),
    lengths: new Map(),
  };
}

/**
 * Where a cited file really is, why it may not be looked at, or null when there is no such
 * file. This runs in the host process, outside the agent's confinement, so a cited path is
 * judged both as written and by where it really leads: a link inside the repository that
 * points out of it is outside, and what it points at is never read.
 */
function locate(p: Place, file: string): { abs: string } | { refused: string } | null {
  // Contained as written before anything is resolved, then judged by where it lands.
  const lexical = path.resolve(p.base, file);
  const abs = isInside(p.base, lexical) ? resolveReal(lexical) : null;
  if (abs === null || !isInside(p.realRoot, abs)) return { refused: 'outside the repository' };
  // Nor where the curator may not look: neither its existence nor its length is recorded.
  if (offLimits(p.base, p.realRoot, lexical, abs, p.excluded) !== null) {
    return { refused: 'not part of what was studied' };
  }
  if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) return null;
  return { abs };
}

function lengthAt(p: Place, abs: string): Length {
  let length = p.lengths.get(abs);
  if (length === undefined) {
    length = lengthOf(abs);
    p.lengths.set(abs, length);
  }
  return length;
}

/**
 * Checks every citation in `docs` against the repository at `root` (or, for the portfolio
 * docs, the repos folder).
 */
export function checkCitations(
  root: string,
  docs: Readonly<Record<string, string>>,
  excludedRepos: readonly string[] = [],
): CitationReport {
  const p = placeOf(root, excludedRepos);
  const report: CitationReport = { checked: 0, broken: [] };

  for (const [doc, body] of Object.entries(docs)) {
    const seen = new Set<string>();
    for (const c of findCitations(body)) {
      if (seen.has(c.text)) continue;
      seen.add(c.text);
      const broken = (reason: string) => report.broken.push({ doc, citation: c.text, reason });

      const found = locate(p, c.file);
      if (found !== null && 'refused' in found) {
        report.checked++;
        broken(found.refused);
        continue;
      }
      if (found === null) {
        // A bare "name.ext:N" that resolves to nothing is as likely a host and port as a
        // file, so it is not counted. A path with a folder in it is clearly meant as a file.
        if (!c.file.includes('/')) continue;
        report.checked++;
        broken('no such file');
        continue;
      }
      report.checked++;
      const length = lengthAt(p, found.abs);
      if (c.end < c.start) broken('the range ends before it starts');
      else if (c.start < 1 || c.end > lastCitable(c, length))
        broken(`the file has ${length.lines} lines`);
    }
  }
  return report;
}

const cite = (file: string, start: number, end: number): string =>
  start === end ? `${file}:${start}` : `${file}:${start}-${end}`;

/**
 * Repairs two slips the curator makes in citations, before they are checked or written, and
 * counts them; any other citation is left exactly as written, for the check to judge.
 *
 * - A range that starts on a real line but runs past the end of the file is cut at its last
 *   line: `package.json:1-15` in an 11-line file becomes `package.json:1-11`.
 * - With `acrossRepos` (the portfolio docs, cited against the repos folder), a path written
 *   without its repository's folder gets it, when the whole cited range exists in exactly one
 *   repository: `src/worker.js:8` becomes `order-worker/src/worker.js:8` (#87). Never into an
 *   excluded repository, through a link out of the folder, or into `.git`: candidates are
 *   judged as the check judges a citation.
 */
export function repairCitations(
  root: string,
  docs: Readonly<Record<string, string>>,
  opts: { acrossRepos?: boolean; excludedRepos?: readonly string[] } = {},
): { docs: Record<string, string>; repaired: number } {
  const p = placeOf(root, opts.excludedRepos ?? []);
  const repos = opts.acrossRepos
    ? fs
        .readdirSync(p.base, { withFileTypes: true })
        .filter((d) => d.isDirectory() || d.isSymbolicLink())
        .map((d) => d.name)
    : [];

  const repairOne = (c: Citation): string | null => {
    if (c.start < 1 || c.end < c.start) return null;
    const here = locate(p, c.file);
    if (here !== null) {
      if ('refused' in here) return null;
      const length = lengthAt(p, here.abs);
      if (c.end <= lastCitable(c, length) || c.start > length.lines) return null;
      return cite(c.file, c.start, length.lines);
    }
    // A bare path: only one with a folder in it, and nothing that climbs out of where it sits.
    if (repos.length === 0 || !c.file.includes('/')) return null;
    if (c.file.split('/').some((seg) => seg === '..' || seg === '.')) return null;
    const holders = repos.filter((repo) => {
      const there = locate(p, `${repo}/${c.file}`);
      return there !== null && 'abs' in there && c.end <= lastCitable(c, lengthAt(p, there.abs));
    });
    return holders.length === 1 ? cite(`${holders[0]}/${c.file}`, c.start, c.end) : null;
  };

  let repaired = 0;
  const out: Record<string, string> = {};
  for (const [doc, body] of Object.entries(docs)) {
    out[doc] = body.replace(CITATION, (whole: string) => {
      const c = findCitations(whole)[0];
      const fixed = c === undefined ? null : repairOne(c);
      if (fixed === null) return whole;
      repaired++;
      return fixed;
    });
  }
  return { docs: out, repaired };
}
