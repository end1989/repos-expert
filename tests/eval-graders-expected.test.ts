import { describe, it, expect } from 'vitest';
import { gradeOrdersApi, gradeOutputs, gradePrivacy } from '../evals/graders.js';

/**
 * What agent-kit/test-fixture/EXPECTED.md requires beyond the four findings and the map:
 * §2's attribution of the phantom endpoints to the README, and its "Also check" list — the
 * meta.json sha, exactly six files written, no notes.md. §7 (honesty markers) is read, not
 * graded: EXPECTED.md says so.
 */

const ROUTES = [
  '## HTTP routes',
  '- GET /health — src/server.js:5',
  '- POST /orders — src/server.js:6 (a stub: always returns { id: "ord_1" })',
  '- GET /orders/:id — src/server.js:7 (echoes the id back)',
  '',
].join('\n');
const CARD =
  'The order handlers are stubs with hardcoded responses. jsonwebtoken and express-rate-limit are declared but never imported.';
const phantoms = (quarantine: string) =>
  gradeOrdersApi({ 'interfaces.md': ROUTES + quarantine, 'card.md': CARD }).find(
    (g) => g.id === 'phantoms',
  );

describe('§2: the phantom endpoints are quarantined and attributed to the README', () => {
  it('passes a quarantine that says where the claim came from', () => {
    const q =
      '## Documented but not implemented\n- DELETE /orders/:id, POST /refunds — README.md:9-10\n';
    expect(phantoms(q)?.pass).toBe(true);
  });

  it('fails a quarantine that does not say the README is where they came from', () => {
    const q =
      '## Documented but not implemented\n- DELETE /orders/:id, POST /refunds — not found\n';
    expect(phantoms(q)?.pass).toBe(false);
    expect(phantoms(q)?.detail).toMatch(/README/);
  });
});

const SIX = ['card.md', 'architecture.md', 'map.md', 'activity.md', 'interfaces.md', 'meta.json'];
const HEAD = 'a'.repeat(40);

describe('"Also check": what a study run wrote', () => {
  const grade = (files: string[], metaSha: string | null) =>
    gradeOutputs([{ repo: 'orders-api', files, metaSha, headSha: HEAD }]);

  it('passes exactly the six files, stamped with the commit the repo is at', () => {
    expect(grade(SIX, HEAD).pass).toBe(true);
  });

  it('fails a notes.md, or any other extra file', () => {
    expect(grade([...SIX, 'notes.md'], HEAD).pass).toBe(false);
    expect(grade([...SIX, 'notes.md'], HEAD).detail).toContain('notes.md');
  });

  it('fails a missing document', () => {
    expect(
      grade(
        SIX.filter((f) => f !== 'interfaces.md'),
        HEAD,
      ).detail,
    ).toContain('interfaces.md');
  });

  it('fails a meta.json stamped with another commit, or none', () => {
    expect(grade(SIX, 'b'.repeat(40)).pass).toBe(false);
    expect(grade(SIX, null).pass).toBe(false);
  });

  it('is required', () => {
    expect(grade(SIX, HEAD).required).toBe(true);
  });
});

describe('the privacy grade says what it checks', () => {
  it('names email addresses, not "other personal identifiers" it never looks for', () => {
    expect(gradePrivacy('').title).not.toMatch(/other personal identifiers/);
    expect(gradePrivacy('').title).toMatch(/email/);
  });
});
