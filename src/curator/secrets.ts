/**
 * The last line of defence against a credential in the written docs. The curator can read a
 * gitignored `.env` in a working copy, and the docs are meant to be committed; the prompt
 * says never to copy a secret, and this makes sure nothing shaped like one is written
 * whatever the model did. It knows shapes, not secrets: a credential in no known format
 * passes, and any value under a secret-sounding name is taken for one unless it is plainly a
 * placeholder or a reference to where the secret is kept.
 */

const REDACTED = '[redacted]';

/** Formats with a recognisable prefix. The private-key block goes first: it holds the rest. */
const SHAPES: readonly RegExp[] = [
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g,
  /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,}/g, // Anthropic, OpenAI
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}/g, // GitHub
  /\bgithub_pat_[A-Za-z0-9_]{30,}/g,
  /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g, // AWS access key id
  /\bxox[abposr]-[A-Za-z0-9-]{10,}/g, // Slack
  /\bAIza[0-9A-Za-z_-]{35}\b/g, // Google
  /\b[rs]k_(?:live|test)_[A-Za-z0-9]{16,}/g, // Stripe
  /\bnpm_[A-Za-z0-9]{36}\b/g,
];

/**
 * `JWT_SECRET=…`, `DB_PASSWORD: "…"`: an environment-style name, then a value. The name's
 * repeats are bounded: the text is model output a studied repository can shape, and an
 * unbounded name backtracks over a long line of capitals. The value's is not, so a long
 * secret is redacted whole; a single repeat at the end cannot backtrack.
 */
const ASSIGNED =
  /\b([A-Z0-9_]{0,40}(?:KEY|SECRET|TOKEN|PASSWORD|PASSWD|PWD)[A-Z0-9_]{0,40})(["']?\s{0,3}[:=]\s{0,3}["']?)([^\s"'`,;]{8,})/g;

/**
 * The password in `scheme://user:password@host`, whatever its length. The user part stops
 * at the first colon, so neither repeat can backtrack into the other.
 */
const URL_PASSWORD = /\b([a-z][a-z0-9+.-]{0,20}:\/\/[^\s:/@]+:)([^\s@/]+)(@)/g;

/** A value that names where the secret comes from rather than holding it. */
const REFERENCE = /^(?:[$<{%]|process\.env\b|os\.environ\b|env\.|ENV\[|config\.|settings\.)/i;

/** A placeholder: "changeme…", "your-…", "example…", a run of x or *. */
const PLACEHOLDER =
  /^(?:change[-_]?me|your[-_]|example|placeholder|dummy|replace[-_]?(?:me|with)|redacted|todo\b)|^(?:x+|\*+|\.+)$/i;

/**
 * Fails closed: a value under a secret-sounding name is redacted unless it plainly is not
 * one. Getting that wrong costs a word in a doc; the other way costs a credential.
 */
const holdsSecret = (name: string, value: string): boolean =>
  !value.includes(name) && !REFERENCE.test(value) && !PLACEHOLDER.test(value);

export function redactSecrets(text: string): { text: string; redacted: number } {
  let redacted = 0;
  let out = text;
  for (const shape of SHAPES) {
    out = out.replace(shape, () => {
      redacted++;
      return REDACTED;
    });
  }
  out = out.replace(ASSIGNED, (whole, name: string, between: string, value: string) => {
    if (!holdsSecret(name, value)) return whole;
    redacted++;
    return `${name}${between}${REDACTED}`;
  });
  out = out.replace(URL_PASSWORD, (_whole, before: string, _password: string, at: string) => {
    redacted++;
    return `${before}${REDACTED}${at}`;
  });
  return { text: out, redacted };
}

/** Every document redacted, and how many values were taken out across them. */
export function redactDocs(docs: Readonly<Record<string, string>>): {
  docs: Record<string, string>;
  redacted: number;
} {
  let redacted = 0;
  const out: Record<string, string> = {};
  for (const [file, body] of Object.entries(docs)) {
    const result = redactSecrets(body);
    out[file] = result.text;
    redacted += result.redacted;
  }
  return { docs: out, redacted };
}
