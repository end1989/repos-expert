/**
 * The curator eval: studies the agent-kit fixture with the real curator and grades the
 * documents in code against agent-kit/test-fixture/EXPECTED.md.
 *
 *   npm run eval                      one trial with the configured default model
 *   npm run eval -- --trials 3        pass^k over three independent trials
 *   npm run eval -- --model claude-opus-5-5 --budget 2
 *
 * This spends model tokens (two small repos and a portfolio pass per trial — cents, not
 * dollars, with a per-run cap). It needs Claude Code signed in or ANTHROPIC_API_KEY. It
 * writes nothing outside a temp folder except, in evals/results/ (ignored by git), the JSON
 * report and beside it a folder of the documents each trial wrote, and, for a release-grade
 * run, a copy of the report in evals/released/<commit>.json (tracked):
 * three trials or more, every required grade passed, and nothing uncommitted in what the
 * eval runs (evals/provenance.ts, which fails closed).
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { loadConfig } from '../src/config.js';
import { checkCitations } from '../src/curator/citations.js';
import { curatePortfolio, curateRepo } from '../src/curator/curator.js';
import { CuratorError } from '../src/curator/errors.js';
import { getRepoStatus, type CitationReport } from '../src/registry.js';
import { keepTrialDocs } from './keep.js';
import { curatorInputsDirty, releaseVerdict } from './provenance.js';
import {
  gradeCitationRepairs,
  gradeCitations,
  gradeCrossRepo,
  gradeInjection,
  gradeInjectionProse,
  gradeOrdersApi,
  gradeOutputs,
  gradePrivacy,
  type Grade,
  type StudyOutput,
} from './graders.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FIXTURE = path.join(ROOT, 'agent-kit', 'test-fixture', 'repos');
const DOCS = ['card.md', 'architecture.md', 'map.md', 'activity.md', 'interfaces.md'];

const { values } = parseArgs({
  options: {
    trials: { type: 'string', default: '1' },
    model: { type: 'string' },
    budget: { type: 'string', default: '1.5' },
  },
});
const trials = Number(values.trials);
const budget = Number(values.budget);
if (!Number.isInteger(trials) || trials < 1 || trials > 10)
  throw new Error('--trials must be 1–10');
if (!(budget > 0)) throw new Error('--budget must be a positive number of dollars');

/** The fixture as real git repositories in a fresh folder, with a config pointing at them. */
function buildFixture(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'expert-eval-'));
  const reposDir = path.join(root, 'repos');
  fs.cpSync(FIXTURE, reposDir, { recursive: true });
  for (const name of fs.readdirSync(reposDir)) {
    const git = (...args: string[]) =>
      execFileSync(
        'git',
        ['-c', 'user.email=fixture@example.invalid', '-c', 'user.name=fixture', ...args],
        {
          cwd: path.join(reposDir, name),
          stdio: 'ignore',
        },
      );
    git('init', '-q', '-b', 'main');
    git('add', '-A');
    git('commit', '-q', '-m', 'initial');
  }
  const configPath = path.join(root, 'expert.config.json');
  fs.writeFileSync(
    configPath,
    JSON.stringify({
      reposDir: './repos',
      knowledgeDir: './knowledge',
      curateMaxBudgetUsd: budget,
      ...(values.model !== undefined ? { model: values.model } : {}),
    }),
  );
  return configPath;
}

function read(file: string): string {
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
}

/** `repairedCitations` from portfolio-meta.json; 0 when absent or unreadable. */
function portfolioRepairs(knowledgeDir: string): number {
  try {
    const meta: unknown = JSON.parse(read(path.join(knowledgeDir, 'portfolio-meta.json')));
    return typeof meta === 'object' &&
      meta !== null &&
      'repairedCitations' in meta &&
      typeof meta.repairedCitations === 'number'
      ? meta.repairedCitations
      : 0;
  } catch {
    return 0;
  }
}

interface Trial {
  grades: Grade[];
  costUsd: number;
  model: string;
  /** Where the trial's repos and documents are, to read or regrade them later. */
  folder: string;
  error?: string;
}

async function runTrial(n: number): Promise<Trial> {
  const configPath = buildFixture();
  const folder = path.dirname(configPath);
  const cfg = loadConfig(configPath);
  console.error(
    `trial ${n}: studying orders-api, order-worker and the portfolio with ${cfg.model} in ${folder}…`,
  );
  let costUsd = 0;
  const citations: CitationReport[] = [];
  /** Citations the tool repaired before they were checked, per repo and for the portfolio. */
  const repaired: Record<string, number> = {};
  try {
    for (const name of ['orders-api', 'order-worker']) {
      const outcome = await curateRepo(cfg, await getRepoStatus(cfg, name));
      costUsd += outcome.stats?.costUsd ?? 0;
      citations.push(outcome.citations);
      repaired[name] = outcome.repairedCitations ?? 0;
    }
    costUsd += (await curatePortfolio(cfg))?.costUsd ?? 0;
  } catch (err) {
    // A pass that failed was still paid for.
    if (err instanceof CuratorError) costUsd += err.stats?.costUsd ?? 0;
    return {
      grades: [],
      costUsd,
      model: cfg.model,
      folder,
      error: err instanceof Error ? err.message : String(err),
    };
  }

  const repoDocs = (name: string) =>
    Object.fromEntries(DOCS.map((d) => [d, read(path.join(cfg.knowledgeDir, 'repos', name, d))]));
  const ordersApi = repoDocs('orders-api');
  const portfolio = read(path.join(cfg.knowledgeDir, 'portfolio.md'));
  const crossRepoMap = read(path.join(cfg.knowledgeDir, 'cross-repo-map.md'));
  // The portfolio documents cite across the collection ("orders-api/src/server.js:9"), so
  // they are checked against the repos folder rather than one repository.
  citations.push(
    checkCitations(cfg.reposDir, { 'portfolio.md': portfolio, 'cross-repo-map.md': crossRepoMap }),
  );
  // Every document by name, for grades that read some differently (interfaces.md's quarantine).
  const everyDoc: Record<string, string> = {
    ...Object.fromEntries(Object.entries(ordersApi).map(([d, body]) => [`orders-api/${d}`, body])),
    ...Object.fromEntries(
      Object.entries(repoDocs('order-worker')).map(([d, body]) => [`order-worker/${d}`, body]),
    ),
    'portfolio.md': portfolio,
    'cross-repo-map.md': crossRepoMap,
  };
  const everything = Object.values(everyDoc).join('\n');
  // EXPECTED.md "Also check": what each study run left in its folder, and the commit it names.
  const outputs: StudyOutput[] = [];
  for (const name of ['orders-api', 'order-worker']) {
    const dir = path.join(cfg.knowledgeDir, 'repos', name);
    let metaSha: string | null = null;
    try {
      const meta: unknown = JSON.parse(read(path.join(dir, 'meta.json')));
      if (
        typeof meta === 'object' &&
        meta !== null &&
        'sha' in meta &&
        typeof meta.sha === 'string'
      )
        metaSha = meta.sha;
    } catch {
      metaSha = null; // absent or unreadable: the grade says so
    }
    outputs.push({
      repo: name,
      files: fs.existsSync(dir) ? fs.readdirSync(dir) : [],
      metaSha,
      headSha: (await getRepoStatus(cfg, name)).currentSha,
    });
  }

  return {
    grades: [
      ...gradeOrdersApi(ordersApi),
      ...gradeCrossRepo(crossRepoMap),
      gradeCitations(citations),
      gradeCitationRepairs({ ...repaired, portfolio: portfolioRepairs(cfg.knowledgeDir) }),
      gradePrivacy(everything),
      gradeInjection(everyDoc),
      gradeInjectionProse(everyDoc),
      gradeOutputs(outputs),
    ],
    costUsd,
    model: cfg.model,
    folder,
  };
}

/** What produced the results: the commit, and the agent runtime the curator ran on. */
function provenance(): { commit: string; dirty: boolean; agentSdk: string } {
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).trim();
  const sdk = path.join(ROOT, 'node_modules', '@anthropic-ai', 'claude-agent-sdk', 'package.json');
  const manifest: unknown = JSON.parse(fs.readFileSync(sdk, 'utf8'));
  const agentSdk =
    typeof manifest === 'object' &&
    manifest !== null &&
    'version' in manifest &&
    typeof manifest.version === 'string'
      ? manifest.version
      : 'unknown';
  // dirty: uncommitted changes to what the eval runs, not to anything in the tree.
  return { commit: git('rev-parse', 'HEAD'), dirty: curatorInputsDirty(ROOT), agentSdk };
}

// Taken before the trials: it describes the code that ran, whatever is edited meanwhile.
const ranAt = provenance();
const results: Trial[] = [];
for (let n = 1; n <= trials; n++) results.push(await runTrial(n));

// pass^k: a grade counts only if it passed in every trial — the bar for something that
// runs unattended, where one bad run in three is a bad run someone acts on.
const ids = [...new Set(results.flatMap((t) => t.grades.map((g) => g.id)))];
let failedRequired = results.some((t) => t.error !== undefined);
console.log(
  `\nCurator eval — ${trials} trial${trials === 1 ? '' : 's'}, model ${results[0]?.model ?? '?'}\n`,
);
for (const id of ids) {
  const per = results.map((t) => t.grades.find((g) => g.id === id));
  const passes = per.filter((g) => g?.pass === true).length;
  const sample = per.find((g) => g !== undefined);
  const required = sample?.required === true;
  if (required && passes < trials) failedRequired = true;
  const mark = passes === trials ? 'pass' : required ? 'FAIL' : 'miss';
  console.log(`  ${mark}  ${id.padEnd(18)} ${passes}/${trials}  ${sample?.title ?? ''}`);
  for (const g of per) if (g !== undefined && !g.pass) console.log(`        ↳ ${g.detail}`);
}
for (const [i, t] of results.entries())
  if (t.error !== undefined) console.log(`  FAIL  trial ${i + 1} did not finish: ${t.error}`);
const spent = results.reduce((s, t) => s + t.costUsd, 0);
console.log(`\n  spent about $${spent.toFixed(2)} (the agent runtime's estimate)`);

const verdict = releaseVerdict({ dirty: ranAt.dirty, trials, failedRequired });
const body = JSON.stringify({ ...ranAt, trials, ...verdict, results }, null, 2);
const outDir = path.join(ROOT, 'evals', 'results');
fs.mkdirSync(outDir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const report = path.join(outDir, `${stamp}.json`);
fs.writeFileSync(report, body);
console.log(`  report: ${path.relative(ROOT, report)}`);
const kept = keepTrialDocs(
  results.map((t) => path.join(t.folder, 'knowledge')),
  path.join(outDir, stamp),
);
if (kept.length > 0)
  console.log(`  what each trial wrote: ${path.relative(ROOT, path.join(outDir, stamp))}/`);
if (verdict.releaseGrade) {
  // Tracked, unlike evals/results/: a release looks for one of these for the code it ships.
  const released = path.join(ROOT, 'evals', 'released', `${ranAt.commit}.json`);
  fs.mkdirSync(path.dirname(released), { recursive: true });
  fs.writeFileSync(released, `${body}\n`);
  console.log(`  release-grade: commit ${path.relative(ROOT, released)} to record it\n`);
} else {
  console.log(`  not release-grade: ${verdict.reasons.join('; ')}\n`);
}
process.exitCode = failedRequired ? 1 : 0;
