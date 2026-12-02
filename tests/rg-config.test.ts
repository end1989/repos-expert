import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { searchText, listFiles } from '../src/rg.js';
import { makeTempDir } from './helpers.js';

/**
 * ripgrep reads extra flags from the file RIPGREP_CONFIG_PATH names, unless it is started with
 * --no-config. The MCP server inherits the environment it was launched from, so the
 * operator's own ripgrep config would decide what search_code and find_files can reach: with
 * --follow in it, a link inside a repository leads the search out of it. (The curator drops
 * the variable for the same reason: src/curator/agent.ts, runtimeEnv.)
 */

const saved = process.env.RIPGREP_CONFIG_PATH;
afterEach(() => {
  if (saved === undefined) delete process.env.RIPGREP_CONFIG_PATH;
  else process.env.RIPGREP_CONFIG_PATH = saved;
});

function linkedRepo(): { repo: string; rc: string } {
  const base = makeTempDir('expert-rgconfig-');
  const repo = path.join(base, 'repo');
  const outside = path.join(base, 'outside');
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  fs.mkdirSync(outside, { recursive: true });
  fs.writeFileSync(path.join(repo, 'src', 'a.ts'), 'needle in source\n');
  fs.writeFileSync(path.join(outside, 'secret.txt'), 'needle CANARY_OUTSIDE\n');
  fs.writeFileSync(path.join(repo, '.hidden-note'), 'needle CANARY_HIDDEN\n');
  fs.symlinkSync(
    outside,
    path.join(repo, 'ext'),
    process.platform === 'win32' ? 'junction' : 'dir',
  );
  const rc = path.join(base, 'ripgreprc');
  // Options people really put in a ripgrep config.
  fs.writeFileSync(rc, '--follow\n--hidden\n');
  return { repo, rc };
}

describe("the operator's ripgrep config", () => {
  it('does not let search_code follow a link out of the repository', async () => {
    const { repo, rc } = linkedRepo();
    // Without a config, the link is not followed: the fixture is a fair one.
    expect(await searchText(repo, 'needle')).not.toContain('CANARY_OUTSIDE');
    process.env.RIPGREP_CONFIG_PATH = rc;
    const out = await searchText(repo, 'needle');
    expect(out).toContain('src/a.ts');
    expect(out).not.toContain('CANARY_OUTSIDE');
  });

  it('does not let find_files list what is behind a link, or hidden files', async () => {
    const { repo, rc } = linkedRepo();
    process.env.RIPGREP_CONFIG_PATH = rc;
    const out = await listFiles(repo, '**');
    expect(out).toContain('src/a.ts');
    expect(out).not.toContain('secret.txt');
    expect(out).not.toContain('.hidden-note');
  });
});
