/**
 * Run by release.yml before it publishes: is there a committed, release-grade eval result that
 * covers the commit being released? Exits 1, saying why not and how to make one, if not.
 *
 *   npx tsx evals/release-check.ts [ref]      default HEAD
 */
import { findReleaseEvidence } from './provenance.js';

const ref = process.argv[2] ?? 'HEAD';
const found = findReleaseEvidence(process.cwd(), ref);
if (found.ok) console.log(found.message);
else console.error(found.message);
process.exitCode = found.ok ? 0 : 1;
