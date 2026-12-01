import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import type { ExpertConfig } from '../src/config.js';
import { MAX_READ_BYTES, capDocument } from '../src/mcp/guards.js';
import { makeFixture, resultText } from './mcp-fixture.js';

/**
 * The read cap exists because results land in a client's context window (ARCHITECTURE.md,
 * "Caps exist because the client has a context window"). read_repo_file honours it; the
 * written docs are files too, and nothing bounds how long a curator run, a hand edit or a
 * prompt-injected repo makes one. Every path that returns a document must stay under it.
 */

const BIG = `# Big\n\n${'A line of a very long written document.\n'.repeat(5000)}`; // ~200 KB

describe('the read cap on written knowledge', () => {
  let client: Client;
  let cfg: ExpertConfig;

  beforeAll(async () => {
    ({ cfg, client } = await makeFixture());
    fs.writeFileSync(path.join(cfg.knowledgeDir, 'repos', 'alpha', 'architecture.md'), BIG);
    fs.writeFileSync(path.join(cfg.knowledgeDir, 'portfolio.md'), BIG);
  });

  // Room for the banner and the provenance footer around the capped document.
  const LIMIT = MAX_READ_BYTES + 2048;

  it('get_repo_knowledge', async () => {
    const res = await client.callTool({
      name: 'get_repo_knowledge',
      arguments: { repo: 'alpha', doc: 'architecture' },
    });
    expect(Buffer.byteLength(resultText(res))).toBeLessThanOrEqual(LIMIT);
  });

  it('portfolio_overview', async () => {
    const res = await client.callTool({ name: 'portfolio_overview', arguments: {} });
    expect(Buffer.byteLength(resultText(res))).toBeLessThanOrEqual(LIMIT);
  });

  it('the expert://repos/{repo}/{doc}, expert://portfolio and expert://cross-repo-map resources', async () => {
    fs.writeFileSync(path.join(cfg.knowledgeDir, 'cross-repo-map.md'), BIG);
    for (const uri of [
      'expert://repos/alpha/architecture',
      'expert://portfolio',
      'expert://cross-repo-map',
    ]) {
      const res = await client.readResource({ uri });
      expect(Buffer.byteLength(resultText(res)), uri).toBeLessThanOrEqual(LIMIT);
    }
  });

  it('says where the document was cut and how to reach the rest', async () => {
    const res = await client.callTool({
      name: 'get_repo_knowledge',
      arguments: { repo: 'alpha', doc: 'architecture' },
    });
    const body = resultText(res);
    expect(body).toMatch(/cut at the 48 KB read cap after line \d+ of 5002/);
    expect(body).toMatch(/search_knowledge/);
    // Cut at a line boundary: the last line shown is whole.
    expect(body).toContain('A line of a very long written document.\n…');
  });

  it('leaves a document under the cap exactly as written', async () => {
    const res = await client.callTool({
      name: 'get_repo_knowledge',
      arguments: { repo: 'alpha', doc: 'card' },
    });
    expect(resultText(res)).toContain('# alpha\n\nA tiny greeting library.\n');
    expect(resultText(res)).not.toMatch(/read cap/);
  });
});

describe('capDocument', () => {
  it('cuts at 2,000 lines even when the bytes are under the cap', () => {
    const doc = Array.from({ length: 3000 }, (_, i) => `l${i + 1}`).join('\n');
    const out = capDocument(doc);
    expect(out).toContain('\nl2000\n…');
    expect(out).not.toContain('l2001');
    expect(out).toMatch(/after line 2000 of 3000/);
  });

  it('shows the start of a single line longer than the whole cap, rather than nothing', () => {
    const out = capDocument('x'.repeat(100_000));
    expect(out.startsWith('x'.repeat(1000))).toBe(true);
    expect(Buffer.byteLength(out)).toBeLessThanOrEqual(MAX_READ_BYTES + 200);
    expect(out).toMatch(/after line 0 of 1/);
  });
});
