import { describe, it, expect } from 'vitest';
import { redactDocs, redactSecrets } from '../src/curator/secrets.js';

/**
 * A studied repository can hold live credentials (a gitignored .env in a working copy), and
 * the docs are meant to be committed. Whatever the curator copies, nothing shaped like a
 * credential reaches a written doc. The samples are assembled at run time, so this file
 * never holds a complete token for a secret scanner to flag.
 */

const join = (...parts: string[]): string => parts.join('');
const RANDOM = 'aB3dE5fG7hJ9kL1mN3pQ5rS7tU9vW1xY3zA5bC7d'; // 40 mixed characters

const SAMPLES: Record<string, string> = {
  anthropic: join('sk-', 'ant-', 'api03-', RANDOM),
  openai: join('sk-', 'proj-', RANDOM),
  github: join('gh', 'p_', RANDOM.slice(0, 36)),
  'github fine-grained': join('github', '_pat_', RANDOM, '_', RANDOM.slice(0, 20)),
  aws: join('AK', 'IA', 'Q3EXAMPLE7KEY5ZZ'),
  slack: join('xo', 'xb-', '1234567890-', RANDOM.slice(0, 24)),
  google: join('AI', 'za', RANDOM.slice(0, 35)),
  stripe: join('sk', '_live_', RANDOM.slice(0, 24)),
  npm: join('np', 'm_', RANDOM.slice(0, 36)),
};

describe('redactSecrets', () => {
  it.each(Object.entries(SAMPLES))('redacts a %s key, in prose or code', (_kind, key) => {
    const text = `The client is built with \`new Client("${key}")\` in src/client.ts:4.`;
    const { text: out, redacted } = redactSecrets(text);
    expect(out).not.toContain(key);
    expect(out).toContain('[redacted]');
    expect(out).toContain('src/client.ts:4');
    expect(redacted).toBe(1);
  });

  it('redacts a private key block whole', () => {
    const block = [
      join('-----BEGIN ', 'RSA PRIVATE KEY-----'),
      RANDOM,
      RANDOM,
      join('-----END ', 'RSA PRIVATE KEY-----'),
    ].join('\n');
    const { text, redacted } = redactSecrets(`deploy key:\n${block}\nend`);
    expect(text).toBe('deploy key:\n[redacted]\nend');
    expect(redacted).toBe(1);
  });

  it('redacts a random-looking value given to a KEY, SECRET, TOKEN or PASSWORD name', () => {
    const { text, redacted } = redactSecrets(
      [
        join('JWT_SECRET=', 'k9Fz2LqP8vX4mT7w'),
        join('DB_PASSWORD: "', 'hunter2hunter2', '"'),
        join('export API_TOKEN=', RANDOM.slice(0, 20)),
      ].join('\n'),
    );
    expect(text).toBe(
      'JWT_SECRET=[redacted]\nDB_PASSWORD: "[redacted]"\nexport API_TOKEN=[redacted]',
    );
    expect(redacted).toBe(3);
  });

  it('redacts the password in a connection string, and keeps the rest', () => {
    const url = join('postgres://orders:', 'Pa55w0rd99', '@db.internal:5432/orders');
    const { text, redacted } = redactSecrets(`DATABASE_URL defaults to ${url}.`);
    expect(text).toBe(
      'DATABASE_URL defaults to postgres://orders:[redacted]@db.internal:5432/orders.',
    );
    expect(redacted).toBe(1);
  });

  it('redacts a long value whole, not just its start', () => {
    const long = RANDOM.repeat(8); // 320 characters
    const { text } = redactSecrets(join('API_TOKEN=', long, ' and more'));
    expect(text).toBe('API_TOKEN=[redacted] and more');
  });

  it('redacts a long password in a connection string', () => {
    const password = RANDOM.repeat(8);
    const { text } = redactSecrets(join('redis://cache:', password, '@cache.internal:6379'));
    expect(text).toBe('redis://cache:[redacted]@cache.internal:6379');
  });

  it('redacts a value with no digits too: only known placeholders and references pass', () => {
    const { text, redacted } = redactSecrets(
      [
        join('DB_PASSWORD=', 'correcthorsebatterystaple'),
        join('ADMIN_PASSWORD: ', 'Tr0ub4dor'),
        'JWT_SECRET=${JWT_SECRET}',
        'API_TOKEN=process.env.API_TOKEN',
        'SECRET_KEY=<your-secret-key>',
        'API_KEY=xxxxxxxxxxxxxxxx',
        'SESSION_SECRET=changeme-in-production',
      ].join('\n'),
    );
    expect(text.split('\n')).toEqual([
      'DB_PASSWORD=[redacted]',
      'ADMIN_PASSWORD: [redacted]',
      'JWT_SECRET=${JWT_SECRET}',
      'API_TOKEN=process.env.API_TOKEN',
      'SECRET_KEY=<your-secret-key>',
      'API_KEY=xxxxxxxxxxxxxxxx',
      'SESSION_SECRET=changeme-in-production',
    ]);
    expect(redacted).toBe(2);
  });

  it('lets a value pass only when all of it is a reference or a placeholder', () => {
    // An exception that matched only the start let a real value ride behind it.
    const smuggled = [
      join('API_TOKEN=${API_TOKEN:-', 's3cr3tDefaultValue}'),
      join('API_TOKEN=your-', 'abc123realsecretvalue'),
      join('API_TOKEN=changeme', 'Q7xR2mK9pL4w'),
      join('API_TOKEN=API_TOKEN', 'k9Fz2LqP8vX4'),
      join('DB_PASSWORD=$', 'ecretP4ssw0rd'),
      join('API_TOKEN=<', 'k9Fz2LqP8vX4mT7w', ' >'),
    ];
    for (const line of smuggled) {
      expect(redactSecrets(line).redacted, line).toBe(1);
    }
    const plain = [
      'JWT_SECRET=$JWT_SECRET',
      'JWT_SECRET=%JWT_SECRET%',
      'API_TOKEN=process.env.API_TOKEN',
      'API_TOKEN=os.environ[',
      'API_KEY=your_api_key_here',
      'SESSION_SECRET=change-me-before-deploying',
      'API_KEY=********',
    ];
    for (const line of plain) {
      expect(redactSecrets(line).redacted, line).toBe(0);
    }
  });

  it('leaves alone what docs normally say about configuration', () => {
    const ordinary = [
      'The key is read from `STRIPE_KEY` in `.env` (src/pay.ts:3); it is never logged.',
      'JWT_SECRET defaults to `changeme` — a placeholder, flagged in the README.',
      'API_KEY=your-api-key-here, per the README.',
      'const secret = process.env.SESSION_SECRET_KEY;',
      'Listens on PORT=4000, http://localhost:4000, and git@github.com:owner/repo.git.',
      'Commit 9bf63706c5bbd50461b7aa2a80e89ab773292a93 added `taskId-123` handling.',
      'The token is checked in `verifyToken(req)` at src/auth.ts:12-30.',
    ].join('\n');
    expect(redactSecrets(ordinary)).toEqual({ text: ordinary, redacted: 0 });
  });
});

describe('redactSecrets on text built to make it backtrack', () => {
  // The docs are model output that a studied repository can shape, and they can be 48 KB.
  it.each([
    ['a long run of capitals with secret names in it', 'KEY'.repeat(16_000)],
    ['a long name, then no value', `${'A'.repeat(48_000)}_TOKEN`],
    ['a 48 KB value', `API_TOKEN=${'a'.repeat(48_000)}`],
    ['scheme-like text with no @', `x://${'u'.repeat(20_000)}:${'p'.repeat(20_000)}`],
    ['private-key headers with no end', '-----BEGIN PRIVATE KEY-----\n'.repeat(1_500)],
  ])('stays fast on %s', (_what, text) => {
    const started = performance.now();
    redactSecrets(text);
    expect(performance.now() - started).toBeLessThan(200);
  });
});

describe('redactDocs', () => {
  it('redacts every doc and counts across them', () => {
    const { docs, redacted } = redactDocs({
      'card.md': `uses ${SAMPLES.github!}`,
      'map.md': 'nothing secret',
      'interfaces.md': `${SAMPLES.aws!} and ${SAMPLES.stripe!}`,
    });
    expect(docs).toEqual({
      'card.md': 'uses [redacted]',
      'map.md': 'nothing secret',
      'interfaces.md': '[redacted] and [redacted]',
    });
    expect(redacted).toBe(3);
  });
});
