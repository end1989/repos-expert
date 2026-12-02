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

/**
 * Checks every citation in `docs` against the repository at `root`. This runs in the host
 * process, outside the agent's confinement, so a cited path is judged both as written and
 * by where it really leads: a link inside the repository that points out of it is outside,
 * and what it points at is never read.
 */
export function checkCitations(
  root: string,
  docs: Readonly<Record<string, string>>,
  excludedRepos: readonly string[] = [],
): CitationReport {
  const base = path.resolve(root);
  const realRoot = resolveReal(base);
  const excluded = new Set(excludedRepos.map((name) => name.toLowerCase()));
  const report: CitationReport = { checked: 0, broken: [] };
  const lengths = new Map<string, Length>();

  for (const [doc, body] of Object.entries(docs)) {
    const seen = new Set<string>();
    for (const c of findCitations(body)) {
      if (seen.has(c.text)) continue;
      seen.add(c.text);
      const broken = (reason: string) => report.broken.push({ doc, citation: c.text, reason });

      // Contained as written before anything is resolved, then judged by where it lands.
      const lexical = path.resolve(base, c.file);
      const abs = isInside(base, lexical) ? resolveReal(lexical) : null;
      if (abs === null || !isInside(realRoot, abs)) {
        report.checked++;
        broken('outside the repository');
        continue;
      }
      // Nor where the curator may not look: neither its existence nor its length is recorded.
      if (offLimits(base, realRoot, lexical, abs, excluded) !== null) {
        report.checked++;
        broken('not part of what was studied');
        continue;
      }
      if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
        // A bare "name.ext:N" that resolves to nothing is as likely a host and port as a
        // file, so it is not counted. A path with a folder in it is clearly meant as a file.
        if (!c.file.includes('/')) continue;
        report.checked++;
        broken('no such file');
        continue;
      }
      report.checked++;
      let length = lengths.get(abs);
      if (length === undefined) {
        length = lengthOf(abs);
        lengths.set(abs, length);
      }
      if (c.end < c.start) broken('the range ends before it starts');
      else if (c.start < 1 || c.end > lastCitable(c, length))
        broken(`the file has ${length.lines} lines`);
    }
  }
  return report;
}
