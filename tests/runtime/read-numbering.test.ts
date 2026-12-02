import { it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { createAgentRunner } from '../../src/curator/agent.js';
import { checkCitations } from '../../src/curator/citations.js';
import type { EnvLike } from '../../src/provider.js';
import { makeTempDir } from '../helpers.js';
import { startFakeMessagesApi } from './fake-messages-api.js';

/**
 * How the runtime's Read tool numbers a file's lines, which is what the curator cites. For a
 * file that ends with a newline it numbers one more, empty, line, as editors do: an 8-line
 * file shows a 9, and four eval trials cited a whole file as `path:1-9`. The citation check
 * lets a range end there and no further (src/curator/citations.ts); this pins the reason.
 */

const base = makeTempDir('runtime-read-');
const repo = path.join(base, 'repo');
fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
const EIGHT = Array.from({ length: 8 }, (_, i) => `const line${i + 1} = ${i + 1};`).join('\n');
fs.writeFileSync(path.join(repo, 'src', 'eol.js'), `${EIGHT}\n`);
fs.writeFileSync(path.join(repo, 'src', 'no-eol.js'), EIGHT);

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

it('numbers an empty line after a final newline: the line a cited range may end on', async () => {
  const api = await startFakeMessagesApi(
    ['eol.js', 'no-eol.js'].map((file) => ({
      label: file,
      tool: 'Read',
      input: { file_path: path.join(repo, 'src', file) },
    })),
  );
  try {
    await createAgentRunner()('Study this repository.', {
      cwd: repo,
      model: 'claude-sonnet-5',
      timeoutMs: 180_000,
      env: runtimeEnv(api.url),
    });
  } finally {
    await api.close();
  }
  const lastShown = (file: string): number =>
    Number(/(\d+)\t[^\n]*$/.exec(api.results.get(file)?.text ?? '')?.[1]);
  expect(lastShown('eol.js')).toBe(9);
  expect(lastShown('no-eol.js')).toBe(8);

  // The citation check agrees: a range may end on the last line Read shows, and no further.
  const cited = (citation: string) => checkCitations(repo, { 'map.md': citation }).broken;
  expect(cited('src/eol.js:1-9 and src/no-eol.js:1-8')).toEqual([]);
  expect(cited('src/eol.js:1-10')).toHaveLength(1);
  expect(cited('src/no-eol.js:1-9')).toHaveLength(1);
}, 240_000);
