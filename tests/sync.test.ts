import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import type { ExpertConfig } from '../src/config.js';
import type { RemoteRepo } from '../src/git.js';
import { syncRepos, type SyncDeps } from '../src/cli/sync.js';
import { makeTempDir, initGitRepo, commitFile, testConfig } from './helpers.js';

function makeCfg(root: string, extra: Partial<ExpertConfig> = {}): ExpertConfig {
  return testConfig(root, { githubUser: 'u', curateConcurrency: 4, ...extra });
}

function writeList(cfg: ExpertConfig, body: string): void {
  fs.mkdirSync(path.dirname(cfg.reposListFile), { recursive: true });
  fs.writeFileSync(cfg.reposListFile, body);
}

const remote = (name: string, isArchived = false): RemoteRepo => ({
  name,
  url: `https://github.com/u/${name}`,
  defaultBranch: 'main',
  isArchived,
});

const noDeps = (over: Partial<SyncDeps> = {}): SyncDeps => ({
  listRemote: async () => {
    throw new Error('should not be called');
  },
  clone: async () => {},
  update: async () => {},
  pull: async () => {},
  ...over,
});

describe('syncRepos with nothing configured', () => {
  it('is not a failure — copying folders in is a supported way to work — and says what sync is for', async () => {
    const cfg = { ...makeCfg(makeTempDir('expert-sync-')), githubUser: null };
    const res = await syncRepos(cfg, noDeps());
    expect(res.failed).toEqual([]);
    expect(res.synced).toEqual([]);
    expect(res.nothingToSync).toMatch(
      new RegExp(`${path.basename(cfg.reposListFile)}[\\s\\S]*still works`),
    );
  });
});

describe('syncRepos when things go wrong', () => {
  it('removes a clone that failed partway, so the next run does not count it as synced', async () => {
    const cfg = { ...makeCfg(makeTempDir('expert-sync-')), githubUser: null };
    writeList(cfg, 'https://github.com/acme/broken.git');
    const dest = path.join(cfg.reposDir, 'broken');
    const res = await syncRepos(
      cfg,
      noDeps({
        clone: async (_url, to) => {
          fs.mkdirSync(path.join(to, '.git'), { recursive: true }); // git got this far...
          throw new Error('fatal: early EOF'); // ...and then the network went away
        },
      }),
    );
    expect(res.failed.map((f) => f.name)).toEqual(['broken']);
    expect(fs.existsSync(dest)).toBe(false);
  });

  it('never removes a clone that another sync made while this one was failing', async () => {
    // Two syncs both find the repo missing. One clone wins; the other fails because the
    // folder is there now. The run that failed did not make that folder and must not delete it.
    const cfg = { ...makeCfg(makeTempDir('expert-sync-')), githubUser: null };
    writeList(cfg, 'https://github.com/acme/shared.git');
    const dest = path.join(cfg.reposDir, 'shared');
    let bothLooked!: () => void;
    const looked = new Promise<void>((resolve) => (bothLooked = resolve));
    let winnerDone!: () => void;
    const won = new Promise<void>((resolve) => (winnerDone = resolve));
    const winner = syncRepos(
      cfg,
      noDeps({
        clone: async (_url, to) => {
          await looked;
          fs.mkdirSync(path.join(to, '.git'), { recursive: true });
          fs.writeFileSync(path.join(to, 'README.md'), 'cloned by the winner');
          winnerDone();
        },
      }),
    );
    const loser = syncRepos(
      cfg,
      noDeps({
        clone: async (_url, to) => {
          await won;
          throw new Error(`fatal: destination path '${to}' already exists`);
        },
      }),
    );
    bothLooked();
    const [first, second] = await Promise.all([winner, loser]);
    expect(first.synced).toEqual(['shared']);
    expect(second.failed.map((f) => f.name)).toEqual(['shared']);
    expect(fs.readFileSync(path.join(dest, 'README.md'), 'utf8')).toBe('cloned by the winner');
  });

  it('never clones into a folder it did not create, so it can never remove another run’s clone', async () => {
    // Another sync has just claimed the name and not yet written .git. Cloning into its
    // folder would let whichever clone fails delete the one that succeeded.
    const cfg = { ...makeCfg(makeTempDir('expert-sync-')), githubUser: null };
    writeList(cfg, 'https://github.com/acme/busy.git');
    const dest = path.join(cfg.reposDir, 'busy');
    fs.mkdirSync(dest, { recursive: true });
    const cloned: string[] = [];
    const res = await syncRepos(
      cfg,
      noDeps({
        clone: async (_url, to) => {
          cloned.push(to);
        },
      }),
    );
    expect(cloned).toEqual([]);
    expect(res.failed).toEqual([
      { name: 'busy', error: expect.stringMatching(/already exists[\s\S]*not a git repository/) },
    ]);
    expect(fs.existsSync(dest)).toBe(true);
  });

  it('reports a partial clone it could not remove, and carries on with the next repo', async () => {
    const cfg = { ...makeCfg(makeTempDir('expert-sync-')), githubUser: null };
    writeList(
      cfg,
      ['https://github.com/acme/stuck.git', 'https://github.com/acme/fine.git'].join('\n'),
    );
    // A file another program still holds open can stop the removal on Windows.
    const rm = vi.spyOn(fs, 'rmSync').mockImplementationOnce(() => {
      throw Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' });
    });
    try {
      const res = await syncRepos(
        cfg,
        noDeps({
          clone: async (url, to) => {
            fs.mkdirSync(path.join(to, '.git'), { recursive: true });
            if (url.includes('stuck')) throw new Error('fatal: early EOF');
          },
        }),
      );
      expect(res.synced).toEqual(['fine']);
      expect(res.failed).toEqual([
        {
          name: 'stuck',
          error: expect.stringMatching(/early EOF[\s\S]*could not be removed[\s\S]*EBUSY/),
        },
      ]);
    } finally {
      rm.mockRestore();
    }
  });

  it('never removes a folder that was already there when the update failed', async () => {
    const cfg = { ...makeCfg(makeTempDir('expert-sync-')), githubUser: null };
    writeList(cfg, 'https://github.com/acme/mine.git');
    const dest = path.join(cfg.reposDir, 'mine');
    fs.mkdirSync(path.join(dest, '.git'), { recursive: true });
    const res = await syncRepos(
      cfg,
      noDeps({
        pull: async () => {
          throw new Error('diverged');
        },
      }),
    );
    expect(res.failed.map((f) => f.name)).toEqual(['mine']);
    expect(fs.existsSync(path.join(dest, '.git'))).toBe(true);
  });

  it('reports a GitHub listing that failed, and still clones what the list names', async () => {
    const cfg = makeCfg(makeTempDir('expert-sync-'), { githubUser: 'someone' });
    writeList(cfg, 'https://github.com/acme/listed.git');
    const cloned: string[] = [];
    const res = await syncRepos(
      cfg,
      noDeps({
        listRemote: async () => {
          throw new Error('spawn gh ENOENT');
        },
        clone: async (_url, to) => {
          cloned.push(path.basename(to));
          fs.mkdirSync(path.join(to, '.git'), { recursive: true });
        },
      }),
    );
    expect(cloned).toEqual(['listed']);
    expect(res.synced).toEqual(['listed']);
    expect(res.failed).toHaveLength(1);
    expect(res.failed[0]?.error).toMatch(/gh auth status/);
  });
});

describe('syncRepos from the repos list', () => {
  it('clones listed projects with no GitHub account involved', async () => {
    const root = makeTempDir('expert-sync-');
    const cfg = { ...makeCfg(root), githubUser: null };
    writeList(
      cfg,
      ['# mine', 'https://github.com/acme/one.git', 'two = git@github.com:acme/other.git'].join(
        '\n',
      ),
    );

    const cloned: string[] = [];
    const res = await syncRepos(
      cfg,
      noDeps({
        clone: async (url, dest) => {
          cloned.push(`${path.basename(dest)}<-${url}`);
          fs.mkdirSync(path.join(dest, '.git'), { recursive: true });
        },
      }),
    );
    expect(cloned).toEqual([
      'one<-https://github.com/acme/one.git',
      'two<-git@github.com:acme/other.git',
    ]);
    expect(res.synced).toEqual(['one', 'two']);
  });

  it('fast-forwards a listed project already on disk, never discarding local work', async () => {
    const root = makeTempDir('expert-sync-');
    const cfg = { ...makeCfg(root), githubUser: null };
    const existing = path.join(cfg.reposDir, 'have-it');
    initGitRepo(existing);
    commitFile(existing, 'a.txt', 'a');
    writeList(cfg, 'https://github.com/acme/have-it.git');

    const calls: string[] = [];
    const res = await syncRepos(
      cfg,
      noDeps({
        update: async () => {
          calls.push('HARD RESET');
        },
        pull: async (dir) => {
          calls.push(`pull:${path.basename(dir)}`);
        },
      }),
    );
    expect(calls).toEqual(['pull:have-it']);
    expect(res.synced).toEqual(['have-it']);
  });

  it('reports unusable lines as failures and clones the rest', async () => {
    const root = makeTempDir('expert-sync-');
    const cfg = { ...makeCfg(root), githubUser: null };
    writeList(cfg, ['ext::sh -c evil', 'https://github.com/acme/fine.git'].join('\n'));
    const res = await syncRepos(
      cfg,
      noDeps({
        clone: async (_url, dest) => {
          fs.mkdirSync(path.join(dest, '.git'), { recursive: true });
        },
      }),
    );
    expect(res.synced).toEqual(['fine']);
    expect(res.failed).toEqual([
      { name: cfg.reposListFile, error: expect.stringMatching(/line 1/) },
    ]);
  });

  it('lets the list win over a GitHub repo of the same name', async () => {
    const root = makeTempDir('expert-sync-');
    const cfg = makeCfg(root);
    writeList(cfg, 'https://gitlab.com/acme/shared.git');
    const cloned: string[] = [];
    const res = await syncRepos(
      cfg,
      noDeps({
        listRemote: async () => [remote('shared'), remote('gh-only')],
        clone: async (url, dest) => {
          cloned.push(`${path.basename(dest)}<-${url}`);
          fs.mkdirSync(path.join(dest, '.git'), { recursive: true });
        },
      }),
    );
    expect(cloned).toEqual([
      'shared<-https://gitlab.com/acme/shared.git',
      'gh-only<-https://github.com/u/gh-only',
    ]);
    expect(res.synced).toEqual(['shared', 'gh-only']);
  });

  it('still honors excludeRepos for listed projects', async () => {
    const root = makeTempDir('expert-sync-');
    const cfg = { ...makeCfg(root), githubUser: null, excludeRepos: ['nope'] };
    writeList(
      cfg,
      ['https://github.com/acme/nope.git', 'https://github.com/acme/yes.git'].join('\n'),
    );
    const res = await syncRepos(
      cfg,
      noDeps({
        clone: async (_url, dest) => {
          fs.mkdirSync(path.join(dest, '.git'), { recursive: true });
        },
      }),
    );
    expect(res.synced).toEqual(['yes']);
    expect(res.skipped).toEqual(['nope']);
  });
});

describe('syncRepos', () => {
  it('clones missing repos, updates existing ones, skips excluded and archived', async () => {
    const root = makeTempDir('expert-sync-');
    const cfg = makeCfg(root, { excludeRepos: ['skip-me'] });
    const existing = path.join(cfg.reposDir, 'have-it');
    initGitRepo(existing);
    commitFile(existing, 'a.txt', 'a');

    const calls: string[] = [];
    const deps: SyncDeps = {
      listRemote: async () => [
        remote('new-one'),
        remote('have-it'),
        remote('skip-me'),
        remote('old', true),
      ],
      clone: async (_url, dest) => {
        calls.push(`clone:${path.basename(dest)}`);
        fs.mkdirSync(path.join(dest, '.git'), { recursive: true });
      },
      update: async (dir) => {
        calls.push(`update:${path.basename(dir)}`);
      },
      pull: async () => {},
    };

    const res = await syncRepos(cfg, deps);
    expect(calls.sort()).toEqual(['clone:new-one', 'update:have-it']);
    expect(res.synced.sort()).toEqual(['have-it', 'new-one']);
    expect(res.skipped.sort()).toEqual(['old', 'skip-me']);
    expect(res.failed).toEqual([]);
  });

  it('holds GitHub-listed names and URLs to the same checks as the repos list', async () => {
    // AGENTS.md: names are validated before they reach a path, and URLs go through the
    // transport allowlist. `gh repo list` output once skipped both.
    const root = makeTempDir('expert-sync-');
    const cfg = makeCfg(root);
    const cloned: string[] = [];
    const deps = noDeps({
      listRemote: async () => [
        remote('fine'),
        { ...remote('..'), url: 'https://github.com/u/dots' },
        { ...remote('sub/dir'), url: 'https://github.com/u/sub' },
        { ...remote('shell'), url: 'ext::sh -c touch% /tmp/pwned' },
        { ...remote('flag'), url: '--upload-pack=touch /tmp/pwned' },
      ],
      clone: async (url, dest) => {
        cloned.push(url);
        fs.mkdirSync(path.join(dest, '.git'), { recursive: true });
      },
    });
    const res = await syncRepos(cfg, deps);
    expect(cloned).toEqual(['https://github.com/u/fine']);
    expect(res.synced).toEqual(['fine']);
    expect(res.failed.map((f) => f.name).sort()).toEqual(['..', 'flag', 'shell', 'sub/dir']);
    for (const f of res.failed) expect(f.error).toMatch(/GitHub listed/);
  });

  it('collects per-repo failures and continues the batch', async () => {
    const root = makeTempDir('expert-sync-');
    const cfg = makeCfg(root);
    const deps: SyncDeps = {
      listRemote: async () => [remote('bad'), remote('good')],
      clone: async (_url, dest) => {
        if (dest.endsWith('bad')) throw new Error('network down');
        fs.mkdirSync(path.join(dest, '.git'), { recursive: true });
      },
      update: async () => {},
      pull: async () => {},
    };
    const res = await syncRepos(cfg, deps);
    expect(res.synced).toEqual(['good']);
    expect(res.failed).toEqual([{ name: 'bad', error: 'network down' }]);
  });

  it('with only, syncs just the named repos and fails unknown names', async () => {
    const root = makeTempDir('expert-sync-');
    const cfg = makeCfg(root);
    const calls: string[] = [];
    const deps: SyncDeps = {
      listRemote: async () => [remote('alpha'), remote('beta')],
      clone: async (_url, dest) => {
        calls.push(`clone:${path.basename(dest)}`);
        fs.mkdirSync(path.join(dest, '.git'), { recursive: true });
      },
      update: async () => {},
      pull: async () => {},
    };
    const res = await syncRepos(cfg, deps, ['alpha', 'ghost']);
    expect(calls).toEqual(['clone:alpha']);
    expect(res.synced).toEqual(['alpha']);
    expect(res.failed).toEqual([
      {
        name: 'ghost',
        error: expect.stringMatching(/not found in the repos list[\s\S]*GitHub account/),
      },
    ]);
  });

  it('matches only-names case-insensitively, keeping the canonical name for paths', async () => {
    // GitHub treats repo names case-insensitively, so `--only alpha-repo` must find
    // `Alpha-Repo`. The folder is still created under the canonical name.
    const root = makeTempDir('expert-sync-');
    const cfg = makeCfg(root);
    const calls: string[] = [];
    const deps: SyncDeps = {
      listRemote: async () => [remote('Alpha-Repo'), remote('beta')],
      clone: async (_url, dest) => {
        calls.push(`clone:${path.basename(dest)}`);
        fs.mkdirSync(path.join(dest, '.git'), { recursive: true });
      },
      update: async () => {},
      pull: async () => {},
    };
    const res = await syncRepos(cfg, deps, ['alpha-repo']);
    expect(calls).toEqual(['clone:Alpha-Repo']);
    expect(res.synced).toEqual(['Alpha-Repo']);
    expect(res.failed).toEqual([]);
  });
});
