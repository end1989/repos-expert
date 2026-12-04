import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import type { ExpertConfig } from '../src/config.js';
import { makeFixture, resultText } from './mcp-fixture.js';
import { makeTempDir } from './helpers.js';

/**
 * The knowledge folder is meant to be committed and shared, so what is in it is foreign
 * input: a link in it must not serve a file from wherever it points (audit finding M3).
 * A directory junction stands in for any link; Windows makes one without privileges.
 */
describe('a link in the knowledge folder that leads out of it', () => {
  let client: Client;
  let cfg: ExpertConfig;
  let linked = false;

  beforeAll(async () => {
    ({ client, cfg } = await makeFixture());
    const outside = makeTempDir('expert-outside-');
    fs.writeFileSync(path.join(outside, 'card.md'), '# gamma\n\nOUTSIDE THE KNOWLEDGE FOLDER\n');
    try {
      // gamma is uncurated: it has no knowledge folder of its own until this link is one.
      fs.symlinkSync(outside, path.join(cfg.knowledgeDir, 'repos', 'gamma'), 'junction');
      linked = true;
    } catch {
      linked = false; // this machine cannot make links
    }
  });

  it('is not followed by get_repo_knowledge, which says why', async () => {
    if (!linked) return;
    const res = await client.callTool({ name: 'get_repo_knowledge', arguments: { repo: 'gamma' } });
    const text = resultText(res);
    expect(text).not.toContain('OUTSIDE THE KNOWLEDGE FOLDER');
    expect(text).toMatch(/outside the knowledge folder/i);
  });

  it('is not followed by list_repos, and costs only that repo its summary', async () => {
    if (!linked) return;
    const text = resultText(await client.callTool({ name: 'list_repos', arguments: {} }));
    expect(text).not.toContain('OUTSIDE THE KNOWLEDGE FOLDER');
    expect(text).toContain('alpha [fresh] — A tiny greeting library.');
    expect(text).toMatch(/gamma \[uncurated\].*outside the knowledge folder/i);
  });

  it('is not followed by the repo-doc resource', async () => {
    if (!linked) return;
    const read = client.readResource({ uri: 'expert://repos/gamma/card' });
    const body = await read.then(
      (r) => JSON.stringify(r.contents),
      (err: unknown) => String(err),
    );
    expect(body).not.toContain('OUTSIDE THE KNOWLEDGE FOLDER');
    expect(body).toMatch(/outside the knowledge folder/i);
  });
});
