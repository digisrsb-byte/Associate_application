/**
 * Idempotent PAN validation demo — in-memory only.
 *
 * - Does NOT write to data/, data/ledger.json, or data/auth.json
 * - Does NOT call Income Tax Department or any external service
 * - Uses clearly synthetic PAN-shaped values only
 *
 * Usage: node scripts/pan-validation-demo.mjs
 */
import {
  isValidPanFormat,
  normalizePanInput,
  validatePanValue,
  FIELD_LIMITS,
} from '../src/utils/fieldValidation.ts';
import { escapeCsvCell, toCsvLines } from '../src/utils/csvHelpers.ts';

const LIVE_MARKERS = ['data/ledger.json', 'data\\ledger.json', 'data/auth.json'];

function refuseIfLiveArgs() {
  const joined = process.argv.slice(2).join(' ').toLowerCase();
  for (const m of LIVE_MARKERS) {
    if (joined.includes(m.toLowerCase()) && !joined.includes('data-e2e')) {
      console.error('[pan-demo] Refusing arguments that target live data paths.');
      process.exit(2);
    }
  }
  if (process.env.DATA_DIR && !String(process.env.DATA_DIR).replace(/\\/g, '/').endsWith('data-e2e')) {
    console.error(
      `[pan-demo] Refusing to run with DATA_DIR=${process.env.DATA_DIR} (must be unset or .../data-e2e).`
    );
    process.exit(2);
  }
}

/** Structure-valid synthetic PANs — not allotted / not government-verified. */
const SYN = {
  valid: 'ZZAPA0001Q',
  validLower: ' zzapa0001q ',
  validEntityC: 'ZZACA0002R',
  invalidEntityD: 'ABCDE1234F', // invalid 4th-char entity; must still be rejected
  short: 'ABCPE123',
  longStripped: 'ABCPE1234FEXTRA',
  badChars: 'AB@PE12 34F',
  empty: '',
  spacesOnly: '   ',
  digitsWrongPos: '1234PABCD E'.replace(' ', ''),
  fourthDigit: 'ABC1E1234F',
};

refuseIfLiveArgs();

const cases = [
  {
    id: 'valid-format',
    input: SYN.valid,
    expectOk: true,
    expectPan: 'ZZAPA0001Q',
  },
  {
    id: 'lowercase-and-spaces',
    input: SYN.validLower,
    expectOk: true,
    expectPan: 'ZZAPA0001Q',
  },
  {
    id: 'strips-junk-and-caps-length',
    input: SYN.longStripped,
    expectOk: true,
    expectPan: 'ABCPE1234F',
  },
  {
    id: 'empty-required',
    input: SYN.empty,
    expectOk: false,
  },
  {
    id: 'spaces-only-required',
    input: SYN.spacesOnly,
    expectOk: false,
  },
  {
    id: 'invalid-length',
    input: SYN.short,
    expectOk: false,
  },
  {
    id: 'invalid-4th-char-entity-D',
    input: SYN.invalidEntityD,
    expectOk: false,
  },
  {
    id: 'invalid-digit-in-letter-slot',
    input: SYN.fourthDigit,
    expectOk: false,
  },
  {
    id: 'optional-empty',
    input: '',
    options: { required: false },
    expectOk: true,
    expectPan: '',
  },
];

const results = [];
let failed = 0;

for (const c of cases) {
  const normalized = normalizePanInput(c.input);
  const validated = validatePanValue(c.input, c.options);
  const formatOk = normalized ? isValidPanFormat(normalized) : false;
  const okMatch = validated.ok === c.expectOk;
  const panMatch =
    c.expectPan === undefined ||
    (validated.ok && validated.pan === c.expectPan);
  const pass = okMatch && panMatch;
  if (!pass) failed += 1;
  results.push({
    id: c.id,
    input: c.input,
    normalized,
    formatOk,
    validated,
    pass,
  });
}

/** In-memory CSV export shape (mirrors csvExport password blank + PAN column). */
const exportCsv = toCsvLines([
  ['Assessment Year', 'Name', 'PAN', 'Password'],
  ['AY 2026-27', 'E2E Pan Demo Co', SYN.valid, ''],
  ['AY 2026-27', 'Quoted, Name', 'ZZAPA0002R', ''],
]);

const exportChecks = {
  containsPan: exportCsv.includes(SYN.valid),
  passwordBlank: exportCsv.split('\r\n')[1].endsWith(','),
  escapesCommaName: exportCsv.includes('"Quoted, Name"'),
  escapeHelper: escapeCsvCell('a,b') === '"a,b"',
};

const duplicateSimulation = (() => {
  const store = new Set();
  const first = validatePanValue(SYN.valid);
  const second = validatePanValue(SYN.validLower);
  if (!first.ok || !second.ok) return { pass: false, detail: 'validation failed' };
  store.add(first.pan);
  const wouldDup = store.has(second.pan);
  return { pass: wouldDup === true, detail: 'same normalized PAN detected as duplicate key' };
})();

console.log(JSON.stringify({
  note: 'In-memory PAN audit demo only. No ledger writes. No ITD verification.',
  panLimit: FIELD_LIMITS.pan,
  strictRegexNote: 'Authoritative create/update uses entity-type 4th character [ABCFGHLJPT].',
  results,
  exportChecks,
  duplicateSimulation,
  summary: {
    caseCount: results.length,
    passed: results.filter((r) => r.pass).length,
    failed,
    exportOk: Object.values(exportChecks).every(Boolean),
    duplicateOk: duplicateSimulation.pass,
  },
}, null, 2));

if (failed > 0 || !duplicateSimulation.pass || !Object.values(exportChecks).every(Boolean)) {
  process.exit(1);
}
