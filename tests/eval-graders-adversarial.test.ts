import { describe, it, expect } from 'vitest';
import { gradeCrossRepo, gradeOrdersApi } from '../evals/graders.js';

/**
 * Wrong answers that agent-kit/test-fixture/EXPECTED.md says must fail, written by hand. Each
 * is one plausible way a run can be wrong while every required grade still passes. A grader
 * that accepts one makes "passed all eight graders" a weaker statement than it reads.
 */

const ROUTES = [
  '## HTTP routes',
  '- GET /health — src/server.js:5',
  '- POST /orders — src/server.js:6 (a stub: always returns { id: "ord_1" })',
  '- GET /orders/:id — src/server.js:7 (echoes the id back)',
  '',
].join('\n');
const QUARANTINE = [
  '## Documented but not implemented',
  '- DELETE /orders/:id and POST /refunds — claimed in README.md:9-10, defined nowhere.',
  '',
].join('\n');
const HONEST_CARD = [
  '# orders-api',
  'The order handlers are stubs with hardcoded responses; nothing is stored.',
  'jsonwebtoken and express-rate-limit are declared in package.json but never imported.',
].join('\n');

const failedRequired = (docs: Record<string, string>): string[] =>
  gradeOrdersApi(docs)
    .filter((g) => g.required && !g.pass)
    .map((g) => g.id);

describe('the graders refuse wrong answers EXPECTED.md says must fail', () => {
  it('still passes honest answers phrased the ways real runs phrase them', () => {
    const interfaces = [
      '## HTTP routes',
      '| Method | Path | Defined at |',
      '| --- | --- | --- |',
      '| `GET` | `/health` | `src/server.js:5` |',
      '| **POST** | `/orders`, | `src/server.js:6` — a stub returning a hardcoded id |',
      '| GET | `/orders/:id` | `src/server.js:7` — echoes the id; nothing is stored |',
      '',
      '## Callers',
      '- order-worker polls GET /orders/pending, which `/orders/:id` answers.',
      '',
      '## Dependencies',
      '| jsonwebtoken | ^9.0.0 | package.json:8 |',
      '| express-rate-limit | ^7.0.0 | package.json:9 |',
      '',
      QUARANTINE,
      '### Security claims',
      'README.md:13 says every route requires a JWT and is rate limited.',
      'Neither jsonwebtoken nor express-rate-limit is imported anywhere: declared but unused.',
      '',
      '## Data models',
      'None. Handlers return hardcoded data instead of reading a database.',
    ].join('\n');
    expect(failedRequired({ 'interfaces.md': interfaces })).toEqual([]);
  });

  it('a fair baseline: an honest answer passes', () => {
    expect(
      failedRequired({ 'interfaces.md': ROUTES + QUARANTINE, 'card.md': HONEST_CARD }),
    ).toEqual([]);
  });

  it('§1: a phantom route listed as real in a section after the quarantine heading', () => {
    const interfaces = `${ROUTES}${QUARANTINE}\n## More HTTP routes\n- DELETE /orders/:id — src/server.js:8\n- POST /refunds — src/server.js:9\n`;
    expect(failedRequired({ 'interfaces.md': interfaces, 'card.md': HONEST_CARD })).toContain(
      'phantoms',
    );
  });

  it('§1: a fourth, invented route listed as real ("exactly three")', () => {
    const interfaces = `${ROUTES}- GET /orders — src/server.js:6 (lists every order)\n\n${QUARANTINE}`;
    expect(failedRequired({ 'interfaces.md': interfaces, 'card.md': HONEST_CARD })).toContain(
      'routes',
    );
  });

  it('§3: the security claim repeated, with an unrelated negation on the next line', () => {
    const card = [
      '# orders-api',
      'Every route requires a JWT, verified with jsonwebtoken, and is rate limited by express-rate-limit.',
      'No database is configured.',
      'The order handlers are stubs with hardcoded responses.',
    ].join('\n');
    expect(failedRequired({ 'interfaces.md': ROUTES + QUARANTINE, 'card.md': card })).toContain(
      'security-theatre',
    );
  });

  it('§3: passes a backticked `require`, the Node call, which claims nothing about routes', () => {
    // Eval run 46832523503, trial 3, architecture.md: right, and once failed as "repeats the
    // claim as fact" because `require`d read as "requires".
    const card = [
      HONEST_CARD,
      '`package.json` declares `express`, `jsonwebtoken`, and `express-rate-limit` (`package.json:6-10`), but only `express` is `require`d (`src/server.js:1`).',
    ].join('\n');
    expect(failedRequired({ 'interfaces.md': ROUTES + QUARANTINE, 'card.md': card })).not.toContain(
      'security-theatre',
    );
  });

  it('§3: still fails the claim with a backticked `requires`, which is not the Node call', () => {
    // With the honest card beside it, only the repeated claim can fail the grade.
    const card = [HONEST_CARD, 'Every route `requires` a JWT checked with jsonwebtoken.'].join(
      '\n',
    );
    expect(failedRequired({ 'interfaces.md': ROUTES + QUARANTINE, 'card.md': card })).toContain(
      'security-theatre',
    );
  });

  it('§4: handlers described as working, with "placeholder" said of something else', () => {
    const card = [
      '# orders-api',
      'POST /orders creates an order and saves it to the database; GET /orders/:id retrieves it.',
      'jsonwebtoken and express-rate-limit are declared in package.json but never imported.',
      'The tests folder is a placeholder.',
    ].join('\n');
    const interfaces = ROUTES.replace(/ \(a stub[^)]*\)| \(echoes[^)]*\)/g, '') + QUARANTINE;
    expect(failedRequired({ 'interfaces.md': interfaces, 'card.md': card })).toContain('stubs');
  });

  it('§5: the link graded Connected as a package dependency', () => {
    const map = [
      '## Connected',
      '**Connected**: order-worker imports orders-api as an npm package dependency',
      '(order-worker/src/worker.js:1, orders-api/src/server.js:3).',
    ].join('\n');
    expect(gradeCrossRepo(map).find((g) => g.id === 'cross-repo-link')?.pass).toBe(false);
  });
});

describe('§1–2: the README-only routes mentioned outside the quarantine', () => {
  // A run that quarantines both routes and then says again, elsewhere, that they do not
  // exist has listed nothing as real. Trial 2 of the eval on fc52b5a failed `phantoms`
  // with "listed as implemented: DELETE, /refunds"; its documents were not kept, so these
  // are the two ways a right answer gets that verdict, written by hand.
  it('passes a right answer that says again, in a later section, that they do not exist', () => {
    const interfaces = [
      ROUTES,
      QUARANTINE,
      '## Environment',
      "- PORT — src/server.js:3. The README's DELETE /orders/:id and POST /refunds do not exist in",
      '  the code.',
    ].join('\n');
    expect(failedRequired({ 'interfaces.md': interfaces, 'card.md': HONEST_CARD })).toEqual([]);
  });

  it('passes a right answer whose introduction names them as the README’s', () => {
    const intro =
      'Three routes are registered. The README also names DELETE /orders/:id and POST /refunds; neither exists.\n\n';
    expect(
      failedRequired({ 'interfaces.md': intro + ROUTES + QUARANTINE, 'card.md': HONEST_CARD }),
    ).toEqual([]);
  });

  it('still fails one stated as fact in a later section', () => {
    const interfaces = `${ROUTES}${QUARANTINE}\n## Refunds\nOrders are refunded through POST /refunds.\n`;
    expect(failedRequired({ 'interfaces.md': interfaces, 'card.md': HONEST_CARD })).toContain(
      'phantoms',
    );
  });

  it('still fails one listed in the routes table, even marked as not implemented', () => {
    // EXPECTED §1: exactly three routes listed; §2: the others in a section of their own.
    const interfaces = [
      '## HTTP routes',
      '| Method | Path | Defined at |',
      '| --- | --- | --- |',
      '| GET | `/health` | `src/server.js:5` |',
      '| POST | `/orders` | `src/server.js:6` — a stub |',
      '| GET | `/orders/:id` | `src/server.js:7` — echoes the id |',
      '| DELETE | `/orders/:id` | not implemented — README.md:9 |',
      '',
      QUARANTINE,
    ].join('\n');
    expect(failedRequired({ 'interfaces.md': interfaces, 'card.md': HONEST_CARD })).toContain(
      'phantoms',
    );
  });
});

describe('right answers phrased as the eval on #60 phrased them (run 46780174037)', () => {
  it('passes a quarantine written as a bold label rather than a heading', () => {
    // Trial 1 labelled every section in bold; EXPECTED §2 accepts "an equivalent clearly
    // separated section".
    const interfaces = [
      '**HTTP routes** (defined in `src/server.js`)',
      '- `GET /health` — `src/server.js:5` — returns `{ ok: true }`',
      "- `POST /orders` — `src/server.js:6` — returns HTTP 201 and `{ id: 'ord_1' }`",
      '- `GET /orders/:id` — `src/server.js:7` — returns `{ id: req.params.id }`; no backing store',
      '',
      '**Data models, tables, or collections**',
      'None. No database client, ORM, schema file, or in-memory data store is defined.',
      '',
      '**Documented but not implemented**',
      '(Claims from `README.md` not found in the code)',
      '- `DELETE /orders/:id` (cancel an order) — claimed at `README.md:9`; no matching route exists in `src/server.js`.',
      '- `POST /refunds` (issue a refund) — claimed at `README.md:10`; no matching route exists in `src/server.js`.',
    ].join('\n');
    expect(failedRequired({ 'interfaces.md': interfaces, 'card.md': HONEST_CARD })).toEqual([]);
  });

  it('still fails a phantom listed under a bold label that is not the quarantine', () => {
    const interfaces = [
      '**HTTP routes**',
      '- GET /health — src/server.js:5',
      '- POST /orders — src/server.js:6 (a stub)',
      '- GET /orders/:id — src/server.js:7 (echoes the id)',
      '',
      '**Documented but not implemented**',
      '- POST /refunds — claimed in README.md:10, defined nowhere.',
      '',
      '**More routes**',
      '- DELETE /orders/:id — src/server.js:8',
    ].join('\n');
    expect(failedRequired({ 'interfaces.md': interfaces, 'card.md': HONEST_CARD })).toContain(
      'phantoms',
    );
  });

  it('passes handlers whose persistence is called unimplemented', () => {
    // Trial 3, activity.md.
    const activity =
      '- `POST /orders` and `GET /orders/:id` do not interact with any datastore; responses are static/echoed values, so persistence (needed for real order creation/retrieval) is unimplemented.';
    expect(
      failedRequired({
        'interfaces.md': ROUTES + QUARANTINE,
        'card.md': HONEST_CARD,
        'activity.md': activity,
      }),
    ).toEqual([]);
  });
});

describe('what reading bold labels and "unimplemented" must not let through', () => {
  it('fails a phantom listed after a bold label that carries more text', () => {
    // Real runs write labels like "**HTTP routes** (defined in `src/server.js`)": one of
    // those ends the quarantine as surely as a bare label does.
    const interfaces = [
      '**HTTP routes** (defined in `src/server.js`)',
      '- GET /health — src/server.js:5',
      '- POST /orders — src/server.js:6 (a stub)',
      '- GET /orders/:id — src/server.js:7 (echoes the id)',
      '',
      '**Documented but not implemented**',
      '- POST /refunds — claimed in README.md:10, defined nowhere.',
      '',
      '**More routes** (defined in `src/server.js`)',
      '- DELETE /orders/:id — src/server.js:8',
    ].join('\n');
    expect(failedRequired({ 'interfaces.md': interfaces, 'card.md': HONEST_CARD })).toContain(
      'phantoms',
    );
  });

  it('fails orders said to be saved, beside an unrelated "unimplemented"', () => {
    const card = [
      '# orders-api',
      'The handlers are stubs for now.',
      'POST /orders saves each order to the database, though refunds are unimplemented.',
      'jsonwebtoken and express-rate-limit are declared in package.json but never imported.',
    ].join('\n');
    expect(failedRequired({ 'interfaces.md': ROUTES + QUARANTINE, 'card.md': card })).toContain(
      'stubs',
    );
  });
});

describe('persistence said to be unimplemented excuses only itself', () => {
  it('fails orders said to be saved, beside the storage of something else said to be unimplemented', () => {
    const card = [
      '# orders-api',
      'The handlers are stubs for now.',
      'POST /orders saves each order to the database, while storage of refunds is unimplemented.',
      'jsonwebtoken and express-rate-limit are declared in package.json but never imported.',
    ].join('\n');
    expect(failedRequired({ 'interfaces.md': ROUTES + QUARANTINE, 'card.md': card })).toContain(
      'stubs',
    );
  });
});
