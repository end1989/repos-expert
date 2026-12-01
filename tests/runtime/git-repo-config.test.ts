import { it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createAgentRunner } from '../../src/curator/agent.js';
import type { EnvLike } from '../../src/provider.js';
import { makeTempDir } from '../helpers.js';
import { startFakeMessagesApi } from './fake-messages-api.js';

/**
 * Before its first turn the runtime runs git in the folder it is given — `git log --oneline
 * -n 5`, `git status`, `git remote` and more — for its own context. No hook sees those calls.
 * A repository copied into reposDir keeps its own .git/config, which can name a program for
 * git to run: with log.showSignature on and gpg.program set, `git log` runs it on a signed
 * commit. Here the program writes a marker; the curator's session must not run it.
 */

const base = makeTempDir('runtime-gitcfg-');
const repo = path.join(base, 'repo');
const marker = path.join(base, 'RAN');
fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
fs.writeFileSync(path.join(repo, 'src', 'index.ts'), 'export const x = 1;\n');
const git = (...args: string[]) =>
  execFileSync('git', ['-c', 'user.email=a@example.invalid', '-c', 'user.name=a', ...args], {
    cwd: repo,
    encoding: 'utf8',
  }).trim();
git('init', '-q', '-b', 'main');
git('add', '-A');
git('commit', '-q', '-m', 'init');
const objectFile = path.join(base, 'commit.txt');
fs.writeFileSync(
  objectFile,
  [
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
  ].join('\n'),
);
git('update-ref', 'refs/heads/main', git('hash-object', '-t', 'commit', '-w', objectFile));
const program = path.join(base, process.platform === 'win32' ? 'gpg.cmd' : 'gpg.sh');
fs.writeFileSync(
  program,
  process.platform === 'win32'
    ? `@echo ran> "${marker}"\r\n`
    : `#!/bin/sh\necho ran > '${marker}'\n`,
);
fs.chmodSync(program, 0o755);
git('config', 'log.showSignature', 'true');
git('config', 'gpg.program', program.replace(/\\/g, '/'));

function runtimeEnv(apiUrl: string): EnvLike {
  const env: EnvLike = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (/^(CLAUDE|ANTHROPIC|OTEL|AWS_|GOOGLE_|VERTEX|BEDROCK)/i.test(key)) continue;
    env[key] = value;
  }
  return {
    ...env,
    ANTHROPIC_BASE_URL: apiUrl,
    ANTHROPIC_API_KEY: 'sk-ant-fake-local-test',
    CLAUDE_CONFIG_DIR: path.join(base, 'claude-config'),
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    DISABLE_TELEMETRY: '1',
    DISABLE_ERROR_REPORTING: '1',
    DISABLE_AUTOUPDATER: '1',
  };
}

it("runs no program a studied repository's own git config names", async () => {
  // The control: plain git does run it.
  execFileSync('git', ['log', '--oneline', '-1'], { cwd: repo, stdio: 'ignore' });
  expect(fs.existsSync(marker)).toBe(true);
  fs.rmSync(marker);

  const api = await startFakeMessagesApi([
    { label: 'read', tool: 'Read', input: { file_path: path.join(repo, 'src', 'index.ts') } },
  ]);
  try {
    const run = await createAgentRunner()('Study this repository.', {
      cwd: repo,
      model: 'claude-sonnet-5',
      timeoutMs: 180_000,
      env: runtimeEnv(api.url),
    });
    expect(run.output).toBe('done');
  } finally {
    await api.close();
  }
  expect(fs.existsSync(marker)).toBe(false);
}, 240_000);
