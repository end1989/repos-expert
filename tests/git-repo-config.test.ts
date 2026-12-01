import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {
  changedFilesSince,
  gitLogOneline,
  gitLogRangeStat,
  listBranches,
  pullFastForward,
  revParseHead,
  updateMirror,
} from '../src/git.js';
import { makeTempDir, initGitRepo, commitFile } from './helpers.js';

/**
 * A repository's own .git/config can name programs for git to run. A clone never carries one
 * from its remote, but a folder copied into reposDir — a documented way in — carries whatever
 * its .git holds. With log.showSignature on and gpg.program set, a plain `git log` runs that
 * program on any commit that carries a signature: here, a script that writes a marker.
 */

function plantedRepo(): { repo: string; marker: string; first: string } {
  const base = makeTempDir('expert-gitcfg-');
  const repo = path.join(base, 'repo');
  const marker = path.join(base, 'RAN');
  initGitRepo(repo);
  const first = commitFile(repo, 'a.txt', 'one\n', 'one');
  commitFile(repo, 'a.txt', 'two\n', 'two');
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim();
  // A commit with a signature header (its content does not matter: git hands it to the program).
  const commit = [
    `tree ${git('rev-parse', 'HEAD^{tree}')}`,
    `parent ${git('rev-parse', 'HEAD')}`,
    'author a <a@example.invalid> 1700000000 +0000',
    'committer a <a@example.invalid> 1700000000 +0000',
    'gpgsig -----BEGIN PGP SIGNATURE-----',
    ' ',
    ' iQEz',
    ' -----END PGP SIGNATURE-----',
    '',
    'signed',
    '',
  ].join('\n');
  const objectFile = path.join(base, 'commit.txt');
  fs.writeFileSync(objectFile, commit);
  const sha = git('hash-object', '-t', 'commit', '-w', objectFile);
  git('update-ref', 'refs/heads/main', sha);

  const program =
    process.platform === 'win32' ? path.join(base, 'gpg.cmd') : path.join(base, 'gpg.sh');
  fs.writeFileSync(
    program,
    process.platform === 'win32'
      ? `@echo ran> "${marker}"\r\n`
      : `#!/bin/sh\necho ran > '${marker}'\n`,
  );
  fs.chmodSync(program, 0o755);
  git('config', 'log.showSignature', 'true');
  git('config', 'gpg.program', program.replace(/\\/g, '/'));
  return { repo, marker, first };
}

describe("a studied repository's own git config", () => {
  it('is live: plain git runs the program it names (the control)', () => {
    const { repo, marker } = plantedRepo();
    execFileSync('git', ['log', '--oneline', '-1'], { cwd: repo, stdio: 'ignore' });
    expect(fs.existsSync(marker)).toBe(true);
  });

  it('runs no program when the curator reads the history', async () => {
    const { repo, marker, first } = plantedRepo();
    await revParseHead(repo);
    await gitLogOneline(repo, 30);
    await gitLogRangeStat(repo, first);
    await changedFilesSince(repo, first);
    await listBranches(repo);
    expect(fs.existsSync(marker)).toBe(false);
  });
});

/**
 * A working copy keeps its own hooks in .git/hooks. `sync` pulls listed repos and resets
 * mirrors, and git runs a reference-transaction hook on every ref it updates, and post-merge
 * after a pull. Updating a folder is not a reason to run the code someone left in it.
 */
function withHooks(): { work: string; dest: string; marker: string } {
  const root = makeTempDir('expert-githooks-');
  const work = path.join(root, 'work');
  initGitRepo(work);
  commitFile(work, 'README.md', 'v1\n', 'first');
  const bare = path.join(root, 'origin.git');
  const git = (cwd: string, ...args: string[]) =>
    execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
  git(root, 'clone', '-q', '--bare', work, bare);
  git(work, 'remote', 'add', 'origin', bare);
  const dest = path.join(root, 'dest');
  git(root, 'clone', '-q', bare, dest);
  const marker = path.join(root, 'HOOK_RAN').replace(/\\/g, '/');
  for (const hook of ['reference-transaction', 'post-merge']) {
    const file = path.join(dest, '.git', 'hooks', hook);
    fs.writeFileSync(file, `#!/bin/sh\necho ${hook} >> '${marker}'\n`);
    fs.chmodSync(file, 0o755);
  }
  commitFile(work, 'README.md', 'v2\n', 'second');
  git(work, 'push', '-q', 'origin', 'HEAD:main');
  return { work, dest, marker };
}

describe("a working copy's own hooks", () => {
  it('are live: plain git runs them (the control)', () => {
    const { dest, marker } = withHooks();
    execFileSync('git', ['pull', '-q', '--ff-only'], { cwd: dest, stdio: 'ignore' });
    expect(fs.existsSync(marker)).toBe(true);
  });

  it('do not run when sync fast-forwards a listed repo', async () => {
    const { work, dest, marker } = withHooks();
    await pullFastForward(dest);
    expect(await revParseHead(dest)).toBe(await revParseHead(work));
    expect(fs.existsSync(marker)).toBe(false);
  });

  it('do not run when sync resets a mirror', async () => {
    const { work, dest, marker } = withHooks();
    await updateMirror(dest, 'main');
    expect(await revParseHead(dest)).toBe(await revParseHead(work));
    expect(fs.existsSync(marker)).toBe(false);
  });
});
