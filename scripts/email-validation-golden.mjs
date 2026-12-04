/**
 * Group D golden compatibility: original regex pipeline vs validateOptionalEmail.
 * Read-only vs live data — pure function comparison.
 */
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const EMAIL_LIMIT = 254;

/** Original regex-based implementation (golden oracle). */
function validateOptionalEmailOriginal(raw) {
  const value = String(raw ?? '')
    .trim()
    .toLowerCase();
  if (!value) return { ok: true, value: '' };
  if (value.length > EMAIL_LIMIT) {
    return {
      ok: false,
      error: `Email must be at most ${EMAIL_LIMIT} characters.`,
    };
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
    return { ok: false, error: 'Enter a valid email address.' };
  }
  return { ok: true, value };
}

function sameResult(a, b) {
  if (a.ok !== b.ok) return false;
  if (a.ok) return a.value === b.value;
  return a.error === b.error;
}

const fixtures = [
  { name: 'empty', raw: '' },
  { name: 'whitespace-only', raw: '   ' },
  { name: 'normal', raw: 'a@b.c' },
  { name: 'plus-address', raw: 'user+tag@example.com' },
  { name: 'unicode', raw: '测试@example.com' },
  { name: 'multi-domain-dots', raw: 'a@b.c.d' },
  { name: 'multi-domain-dots-ext', raw: 'a@b.c.d.e' },
  { name: 'dot-in-local', raw: 'a.b@c.d' },
  { name: 'leading-dot-local', raw: '.a@b.c' },
  { name: 'trailing-dot-local', raw: 'a.@b.c' },
  { name: 'consecutive-domain-dots', raw: 'a@b..c' },
  { name: 'uppercase-trim', raw: '  A@B.C  ' },
  { name: 'trailing-newline', raw: 'a@b.c\n' },
  { name: 'trailing-cr', raw: 'a@b.c\r' },
  { name: 'multiple-at', raw: 'a@b@c.d' },
  { name: 'double-at', raw: 'a@@b.c' },
  { name: 'space-in-local', raw: 'a b@c.d' },
  { name: 'space-in-domain', raw: 'a@b c.d' },
  { name: 'leading-space-inside', raw: ' a@b.c' },
  { name: 'no-domain-dot', raw: 'a@b' },
  { name: 'no-at', raw: 'ab.c' },
  { name: 'empty-local', raw: '@b.c' },
  { name: 'empty-domain-left', raw: 'a@.c' },
  { name: 'empty-domain-right', raw: 'a@b.' },
  { name: 'only-at', raw: '@' },
  { name: 'local-only-at', raw: 'a@' },
  { name: 'domain-only', raw: '@a.b' },
  { name: 'not-an-email', raw: 'notanemail' },
  {
    name: '254-boundary-shaped',
    raw: `${'a'.repeat(250)}@b.c`, // 250+1+1+1+1 = 254
  },
  {
    name: '255-boundary',
    raw: 'x'.repeat(255),
  },
  {
    name: 'long-adversarial-no-dot',
    raw: `${'a'.repeat(250)}@`,
  },
  {
    name: 'long-local-ok',
    raw: `${'a'.repeat(200)}@b.c`,
  },
  {
    name: 'long-domain-ok',
    raw: `a@${'b'.repeat(200)}.c`,
  },
  { name: 'null', raw: null },
  { name: 'undefined', raw: undefined },
  { name: 'number', raw: 123 },
];

// Fix 254-boundary: 'a'*250 + '@b.c' = 250+4 = 254 ✓

async function loadValidateOptionalEmail() {
  // Prefer tsx register if available via npx spawn path — dynamic import of .ts
  try {
    const mod = await import(
      pathToFileURL(path.join(ROOT, 'src/utils/fieldValidation.ts')).href
    );
    return mod.validateOptionalEmail;
  } catch (err) {
    // Fallback: transpile-free duplicate of new shape for environments without TS loader
    throw new Error(
      `Unable to import fieldValidation.ts (${err instanceof Error ? err.message : err}). Run with: npx tsx scripts/email-validation-golden.mjs`
    );
  }
}

const validateOptionalEmail = await loadValidateOptionalEmail();

let failed = 0;
const golden = [];

console.log('Group D email golden compatibility\n');

for (const { name, raw } of fixtures) {
  const expected = validateOptionalEmailOriginal(raw);
  golden.push({ name, raw, expected });
  const actual = validateOptionalEmail(raw);
  const pass = sameResult(expected, actual);
  if (!pass) failed += 1;
  const detail = pass
    ? expected.ok
      ? `ok value=${JSON.stringify(expected.value)}`
      : `fail ${JSON.stringify(expected.error)}`
    : `expected ${JSON.stringify(expected)} got ${JSON.stringify(actual)}`;
  console.log(`[${pass ? 'PASS' : 'FAIL'}] ${name} — ${detail}`);
}

console.log(
  `\n${failed === 0 ? 'ALL PASSED' : `${failed} FAILED`} (${fixtures.length} cases)`
);
process.exit(failed === 0 ? 0 : 1);
