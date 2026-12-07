/**
 * Strict reading of the JSON bodies of the direct import API (`/api/import/it`, `/api/import/gst`).
 *
 * These routes have no source file to reconcile against, so the guarantees are enforced on the
 * payload itself, and every problem is reported with WHERE it is (record number, identifier,
 * year / month, field) so a caller can fix it. Nothing is repaired silently:
 *
 *  - unreadable / negative amounts, unrecognised years and months, malformed records       → problem
 *  - the same client / company / period twice in one payload (no merge, no "last one wins") → problem
 *  - an invalid PAN that carries money without an explicit `invalidPan` decision             → problem
 *
 * Pure functions (no I/O). The caller rejects the whole request (nothing written) when
 * `problems` is not empty.
 */
import { readAmountCell } from './amounts.ts';
import { readDirectGstFilingFlags, readDirectItFilingFlags } from './directImportFlags.ts';
import { canonicalGstMonthKey, parseAssessmentYear, parseGstMonth } from './periods.ts';
import { clipField, FIELD_LIMITS, isValidPanFormat, normalizePanInput } from '../utils/fieldValidation.ts';

const cap = (v: unknown, max = 200): string => String(v ?? '').trim().slice(0, max);

/** A short, safe label for a value in a message (quotes, no control characters, bounded). */
function show(v: unknown): string {
  const s = String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').trim();
  return `"${s.length > 40 ? `${s.slice(0, 40)}…` : s}"`;
}

/** Read one amount. Blank → 0; anything unreadable or negative is a problem naming its location. */
export function directAmount(raw: unknown, problems: string[], where: string): number {
  if (raw === undefined || raw === null || raw === '') return 0;
  const cell = readAmountCell(raw);
  if (cell.kind === 'value') return cell.value;
  if (cell.kind === 'blank') return 0;
  problems.push(`${where}: ${show(cell.raw)} is not a valid amount (${cell.reason}).`);
  return 0;
}

/* ------------------------------------------------------------------ */
/* IT                                                                  */
/* ------------------------------------------------------------------ */

export type DirectItFiling = {
  filingDate: string;
  fees: number;
  received: number;
  paymentType: string;
  paymentReceiveDate: string;
  mobile?: string;
  reference?: string;
  companyName?: string;
  blankFields?: Array<'fees' | 'received' | 'paymentType'>;
  updateOnly?: true;
};

export type DirectItClient = {
  pan: string;
  name: string;
  phone: string;
  otherMobiles: string;
  nameVariants: string;
  password?: string;
  referenceNumber?: string;
  remark?: string;
  filings: Record<string, DirectItFiling>;
};

export type DirectInvalidPanRow = {
  /** 1-based position of the client in the request. */
  row: number;
  pan: string;
  name: string;
  /** What happened to the record. */
  action: 'excluded' | 'placeholder-assigned';
  assignedPan?: string;
  /** Money the record carried (fees / received), so an exclusion is never invisible. */
  amounts: { fees: number; received: number };
};

export type DirectItResult = {
  incoming: DirectItClient[];
  problems: string[];
  invalidPans: DirectInvalidPanRow[];
};

export type DirectItOptions = {
  /** Explicit decision for records with a missing / invalid PAN. */
  invalidPan?: 'placeholder' | 'exclude';
  /** PANs already in the ledger (a generated placeholder id must never collide with one). */
  existingPans?: ReadonlySet<string>;
};

function makeSynthPan(seed: string, used: Set<string>): string {
  const clean = seed.toUpperCase().replace(/[^A-Z]/g, '') || 'CLIENT';
  const letters =
    (clean[0] || 'X') + (clean[1] || 'X') + (clean[2] || 'X') + 'P' + (clean[3] || 'X');
  let hash = 0;
  for (let i = 0; i < seed.length; i++) hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  let n = 0;
  for (;;) {
    const digits = String((hash + n) % 10000).padStart(4, '0');
    const last = String.fromCharCode(65 + ((hash + n) % 26));
    const candidate = `${letters}${digits}${last}`;
    if (!used.has(candidate)) {
      used.add(candidate);
      return candidate;
    }
    n += 1;
  }
}

export function prepareDirectItClients(clientsIn: unknown[], opts: DirectItOptions = {}): DirectItResult {
  const problems: string[] = [];
  const incoming: DirectItClient[] = [];
  const invalidPans: DirectInvalidPanRow[] = [];

  // Pass 1: every valid PAN of the payload (and of the ledger) is reserved, so a generated
  // placeholder can never collide with a real client — in the file or already saved.
  const used = new Set<string>(opts.existingPans ?? []);
  const firstRowOfPan = new Map<string, number>();
  clientsIn.forEach((raw, i) => {
    if (!raw || typeof raw !== 'object') return;
    const pan = normalizePanInput(String((raw as { pan?: unknown }).pan ?? ''));
    if (pan && isValidPanFormat(pan)) {
      used.add(pan);
    }
  });

  clientsIn.forEach((raw, i) => {
    const row = i + 1;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      problems.push(`Client #${row}: not a JSON object, so it cannot be imported.`);
      return;
    }
    const rec = raw as Record<string, unknown>;
    const panRaw = String(rec.pan ?? '');
    const pan = normalizePanInput(panRaw);
    const validPan = Boolean(pan) && isValidPanFormat(pan);
    const name = clipField(rec.name, 'name');
    const phone = clipField(rec.phone, 'phone');
    const label = validPan ? `Client #${row} (${pan})` : `Client #${row} (${show(name || panRaw)})`;

    if (validPan) {
      const first = firstRowOfPan.get(pan);
      if (first !== undefined) {
        problems.push(
          `${label}: PAN ${pan} already appears for client #${first} in this request. ` +
            'Repeated clients are never merged automatically — send each client once.'
        );
        return;
      }
      firstRowOfPan.set(pan, row);
    }

    const filingsRaw =
      rec.filings && typeof rec.filings === 'object' && !Array.isArray(rec.filings)
        ? (rec.filings as Record<string, unknown>)
        : {};
    if (rec.filings !== undefined && rec.filings !== null && filingsRaw !== rec.filings) {
      problems.push(`${label}: "filings" must be an object keyed by assessment year.`);
    }

    const filings: Record<string, DirectItFiling> = {};
    const yearSeenAs = new Map<string, string>();
    for (const [ayRaw, f] of Object.entries(filingsRaw)) {
      const ay = parseAssessmentYear(ayRaw.trim());
      if (!ay.ok) {
        problems.push(`${label}, year ${show(ayRaw)}: not a valid assessment year (${ay.reason}).`);
        continue;
      }
      const year = ay.value;
      if (yearSeenAs.has(year)) {
        problems.push(
          `${label}, ${year}: the same year appears twice (${show(yearSeenAs.get(year))} and ${show(ayRaw)}). ` +
            'Repeated years are never merged automatically.'
        );
        continue;
      }
      yearSeenAs.set(year, ayRaw);
      if (!f || typeof f !== 'object' || Array.isArray(f)) {
        problems.push(`${label}, ${year}: the filing must be an object.`);
        continue;
      }
      const fr = f as Record<string, unknown>;
      const mobile = cap(fr.mobile, 40);
      const reference = cap(fr.reference, FIELD_LIMITS.referenceNumber);
      const companyName = cap(fr.companyName, FIELD_LIMITS.remark);
      filings[year] = {
        filingDate: cap(fr.filingDate, 32),
        fees: directAmount(fr.fees, problems, `${label}, ${year}, fees`),
        received: directAmount(fr.received, problems, `${label}, ${year}, received`),
        paymentType: cap(fr.paymentType, 40),
        paymentReceiveDate: cap(fr.paymentReceiveDate, 32),
        ...(mobile ? { mobile } : {}),
        ...(reference ? { reference } : {}),
        ...(companyName ? { companyName } : {}),
        ...readDirectItFilingFlags(f),
      };
    }

    let finalPan = pan;
    if (!validPan) {
      const amounts = {
        fees: Object.values(filings).reduce((s, f) => s + f.fees, 0),
        received: Object.values(filings).reduce((s, f) => s + f.received, 0),
      };
      const hasMoney = amounts.fees > 0 || amounts.received > 0;
      const choice = opts.invalidPan;
      const why = panRaw.trim() ? `PAN ${show(panRaw)} is not valid` : 'PAN is missing';
      if (!choice && hasMoney) {
        problems.push(
          `${label}: ${why} and the record carries money (fees ${amounts.fees.toFixed(2)}, received ${amounts.received.toFixed(2)}). ` +
            'Send "invalidPan": "placeholder" to import it under a generated id, or "exclude" to leave it out.'
        );
        return;
      }
      if (!choice || choice === 'exclude') {
        invalidPans.push({ row, pan: panRaw.trim(), name, action: 'excluded', amounts });
        return;
      }
      finalPan = makeSynthPan(`${name}|${phone}|${panRaw}|${row}`, used);
      invalidPans.push({
        row,
        pan: panRaw.trim(),
        name,
        action: 'placeholder-assigned',
        assignedPan: finalPan,
        amounts,
      });
    }

    const password = cap(rec.password, 80);
    const referenceNumber = clipField(rec.referenceNumber, 'referenceNumber');
    const remark = clipField(rec.remark, 'remark');
    incoming.push({
      pan: finalPan,
      name: name || finalPan,
      phone,
      otherMobiles: clipField(rec.otherMobiles, 'otherMobiles'),
      nameVariants: clipField(rec.nameVariants, 'nameVariants'),
      password: password || undefined,
      referenceNumber: referenceNumber || undefined,
      remark: remark || undefined,
      filings,
    });
  });

  return { incoming, problems, invalidPans };
}

/* ------------------------------------------------------------------ */
/* GST                                                                 */
/* ------------------------------------------------------------------ */

export type DirectGstFiling = {
  fees: number;
  interest: number;
  tax: number;
  total: number;
  blankFields?: Array<'fees' | 'interest' | 'tax'>;
};

export type DirectGstCompany = {
  userId: string;
  companyName: string;
  password: string;
  phone: string;
  referenceNumber: string;
  remark: string;
  totalReceived: number;
  filings: Record<string, DirectGstFiling>;
};

export type DirectGstResult = { incoming: DirectGstCompany[]; problems: string[] };

export function prepareDirectGstCompanies(companiesIn: unknown[]): DirectGstResult {
  const problems: string[] = [];
  const incoming: DirectGstCompany[] = [];
  const firstRowOfUser = new Map<string, number>();

  companiesIn.forEach((raw, i) => {
    const row = i + 1;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      problems.push(`Company #${row}: not a JSON object, so it cannot be imported.`);
      return;
    }
    const rec = raw as Record<string, unknown>;
    const userId = cap(rec.userId, 80);
    if (!userId) {
      problems.push(`Company #${row}: userId is required.`);
      return;
    }
    const label = `Company #${row} (${userId})`;
    const first = firstRowOfUser.get(userId.toLowerCase());
    if (first !== undefined) {
      problems.push(
        `${label}: userId already appears for company #${first} in this request. ` +
          'Repeated companies are never merged automatically — send each company once.'
      );
      return;
    }
    firstRowOfUser.set(userId.toLowerCase(), row);

    const filingsRaw =
      rec.filings && typeof rec.filings === 'object' && !Array.isArray(rec.filings)
        ? (rec.filings as Record<string, unknown>)
        : {};
    if (rec.filings !== undefined && rec.filings !== null && filingsRaw !== rec.filings) {
      problems.push(`${label}: "filings" must be an object keyed by month.`);
    }

    const filings: Record<string, DirectGstFiling> = {};
    const seenAs = new Map<string, string>();
    for (const [monthRaw, f] of Object.entries(filingsRaw)) {
      // Month keys are stored in ONE canonical spelling ("Apr 2024") so dashboards find them.
      const mp = parseGstMonth(monthRaw.trim());
      if (!mp.ok) {
        problems.push(`${label}, month ${show(monthRaw)}: not a recognised month (${mp.reason}).`);
        continue;
      }
      const m = mp.value;
      if (seenAs.has(m)) {
        problems.push(
          `${label}, ${m}: the same month appears twice (${show(seenAs.get(m))} and ${show(monthRaw)}). ` +
            'Repeated months are never merged automatically.'
        );
        continue;
      }
      seenAs.set(m, monthRaw);
      if (!f || typeof f !== 'object' || Array.isArray(f)) {
        problems.push(`${label}, ${m}: the filing must be an object.`);
        continue;
      }
      const fr = f as Record<string, unknown>;
      const where = `${label}, ${m}`;
      let fees = directAmount(fr.fees, problems, `${where}, fees`);
      const interest = directAmount(fr.interest, problems, `${where}, interest`);
      const tax = directAmount(fr.tax, problems, `${where}, tax`);
      const totalIn = directAmount(fr.total, problems, `${where}, total`);
      const flags = readDirectGstFilingFlags(f);
      if (fees + interest + tax === 0 && totalIn > 0) {
        // Only a Total was supplied: keep it as the billed amount (under Fees).
        fees = totalIn;
      } else if (totalIn > 0 && Math.abs(totalIn - (fees + interest + tax)) > 0.005) {
        problems.push(
          `${where}, total: ${totalIn.toFixed(2)} differs from fees + interest + tax (${(fees + interest + tax).toFixed(2)}).`
        );
      }
      filings[m] = { fees, interest, tax, total: fees + interest + tax, ...flags };
    }

    incoming.push({
      userId,
      companyName: cap(rec.companyName) || userId,
      password: cap(rec.password, 80),
      phone: cap(rec.phone, 40),
      referenceNumber: cap(rec.referenceNumber),
      remark: cap(rec.remark),
      totalReceived: directAmount(rec.totalReceived, problems, `${label}, total received`),
      filings,
    });
  });

  return { incoming, problems };
}

/** Exposed for tests / callers that need the same canonical month. */
export { canonicalGstMonthKey };
