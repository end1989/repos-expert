import fs from 'node:fs';
import path from 'node:path';

/** What a study run writes for each repository, and what the portfolio pass writes. */
const REPO_FILES = ['card.md', 'architecture.md', 'map.md', 'activity.md', 'interfaces.md'];
const REPO_META = 'meta.json';
const PORTFOLIO_FILES = ['portfolio.md', 'cross-repo-map.md', 'portfolio-meta.json'];

/**
 * Copies the documents each trial wrote into `dest`/trial-<n>, numbered as the trials were.
 * A trial runs in a temp folder that is gone when a CI runner exits, so without this a
 * failed grade cannot be read afterwards: only its one-line detail survives in the report.
 *
 * Only the documents the eval expects are copied, by name, and only as plain files: no other
 * file, no link and no hard link. CI uploads what is kept, and a link would carry whatever it
 * points at. A trial that wrote nothing is skipped. Returns the folders written.
 */
export function keepTrialDocs(knowledgeDirs: readonly string[], dest: string): string[] {
  const kept: string[] = [];
  knowledgeDirs.forEach((dir, i) => {
    if (!isPlainDir(dir)) return;
    const to = path.join(dest, `trial-${i + 1}`);
    const wanted = PORTFOLIO_FILES.map((f) => [f]);
    const repos = path.join(dir, 'repos');
    if (isPlainDir(repos)) {
      for (const name of fs.readdirSync(repos)) {
        if (!/^[A-Za-z0-9._-]+$/.test(name) || !isPlainDir(path.join(repos, name))) continue;
        for (const f of [...REPO_FILES, REPO_META]) wanted.push(['repos', name, f]);
      }
    }
    for (const parts of wanted) {
      const from = path.join(dir, ...parts);
      if (!isPlainFile(from)) continue;
      fs.mkdirSync(path.join(to, ...parts.slice(0, -1)), { recursive: true });
      fs.copyFileSync(from, path.join(to, ...parts));
    }
    kept.push(to);
  });
  return kept;
}

function isPlainDir(p: string): boolean {
  try {
    return fs.lstatSync(p).isDirectory();
  } catch {
    return false;
  }
}

/** A regular file with one name: not a link, and not a hard link to a file elsewhere. */
function isPlainFile(p: string): boolean {
  try {
    const st = fs.lstatSync(p);
    return st.isFile() && st.nlink === 1;
  } catch {
    return false;
  }
}
