import fs from 'node:fs';
import path from 'node:path';

/**
 * Copies the documents each trial wrote into `dest`/trial-<n>, numbered as the trials were.
 * A trial runs in a temp folder that is gone when a CI runner exits, so without this a
 * failed grade cannot be read afterwards: only its one-line detail survives in the report.
 * A trial that wrote nothing is skipped. Returns the folders written.
 */
export function keepTrialDocs(knowledgeDirs: readonly string[], dest: string): string[] {
  const kept: string[] = [];
  knowledgeDirs.forEach((dir, i) => {
    if (!fs.existsSync(dir)) return;
    const to = path.join(dest, `trial-${i + 1}`);
    fs.cpSync(dir, to, { recursive: true });
    kept.push(to);
  });
  return kept;
}
