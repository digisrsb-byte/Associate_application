/**
 * Final data-integrity check: custom-field operations never touch ledger
 * content. All data is synthetic and lives in an isolated temp directory.
 *
 * "Financial content" here is verified two ways:
 *   1. the ledger file is BYTE-identical (SHA-256) after every operation, and
 *   2. totals recomputed independently from the file (IT fees/received/
 *      outstanding, GST fees/interest/tax/received/outstanding, Others paid/
 *      pending, unallocated amounts) equal the totals taken before.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  T0,
  client,
  gstCompany,
  ledgerOf,
  makeRuntime,
  makeTempDir,
  mutateJson,
  readLedgerFile,
  resolverOf,
  writeLedgerFile,
} from './customFieldsHarness';

const sha = (dir: string) => crypto.createHash('sha256').update(fs.readFileSync(path.join(dir, 'ledger.json'))).digest('hex');

function totals(dir: string) {
  const l = readLedgerFile(dir) as any;
  const it = { fees: 0, received: 0, outstanding: 0 };
  for (const c of l.clients) {
    for (const f of Object.values<any>(c.filings ?? {})) {
      it.fees += f.fees ?? 0;
      it.received += f.received ?? 0;
      it.outstanding += f.balance ?? 0;
    }
  }
  const gst = { fees: 0, interest: 0, tax: 0, received: 0, outstanding: 0, unallocated: 0, payments: 0 };
  for (const g of l.gstClients) {
    for (const f of Object.values<any>(g.filings ?? {})) {
      gst.fees += f.fees ?? 0;
      gst.interest += f.interest ?? 0;
      gst.tax += f.tax ?? 0;
      const paid = (f.payments ?? []).reduce((s: number, p: any) => s + (p.amount ?? 0), 0);
      gst.payments += (f.payments ?? []).length;
      gst.received += paid;
      gst.outstanding += Math.max(0, (f.fees ?? 0) + (f.interest ?? 0) + (f.tax ?? 0) - paid);
    }
    gst.unallocated += g.unallocated ?? 0;
  }
  const others = { paid: 0, pending: 0 };
  for (const o of l.othersWorks) {
    others.paid += o.paymentPaid ?? 0;
    others.pending += o.pending ?? 0;
  }
  return { it, gst, others };
}

let tmp: ReturnType<typeof makeTempDir>;
beforeEach(() => {
  tmp = makeTempDir();
});
afterEach(() => tmp.cleanup());

function seed() {
  const ledger = ledgerOf({
    clients: [
      client('c1', T0, { '2024-25': { assessmentYear: '2024-25', fees: 1000, received: 400, balance: 600 } }),
      client('c2', T0, { '2024-25': { assessmentYear: '2024-25', fees: 500, received: 500, balance: 0 } }),
    ],
    gstClients: [
      {
        ...gstCompany('g1', T0, {
          'April 2024': {
            fees: 1000,
            interest: 50,
            tax: 180,
            payments: [{ id: 'p1', amount: 300, date: '2024-05-01', mode: 'UPI' }],
          },
          'May 2024': { fees: 800, interest: 0, tax: 144, payments: [] },
        }),
        unallocated: 75,
      },
    ],
    othersWorks: [
      { id: 'o1', particular: 'A', phone: '', email: '', date: '', time: '', paymentPaid: 250, pending: 750, createdAt: T0, updatedAt: T0 },
    ],
  });
  writeLedgerFile(tmp.dir, ledger);
}

describe('custom-field operations leave ledger content untouched', () => {
  it('add / edit / archive / restore / write values / clear values on every entity type', async () => {
    seed();
    const rt = await makeRuntime(tmp.dir);
    const beforeHash = sha(tmp.dir);
    const beforeTotals = totals(tmp.dir);
    expect(beforeTotals.gst.received).toBe(300);
    expect(beforeTotals.gst.unallocated).toBe(75);

    const refs = [
      { entityType: 'it_client', parentKey: 'c1' },
      { entityType: 'it_filing', parentKey: 'c1', periodLabel: '2024-25' },
      { entityType: 'gst_company', parentKey: 'g1' },
      { entityType: 'gst_filing', parentKey: 'g1', periodLabel: 'April 2024' },
      { entityType: 'others_work', parentKey: 'o1' },
    ] as const;

    const defs = [];
    for (const r of refs) {
      const d = await rt.service.createDefinition({ entityType: r.entityType, label: `F ${r.entityType}`, fieldType: 'text' });
      defs.push(d);
      expect(sha(tmp.dir)).toBe(beforeHash);
    }
    for (let i = 0; i < refs.length; i++) {
      await rt.service.updateDefinition(defs[i].id, { label: `Renamed ${i}` } as never);
      await rt.service.setRecordValues(refs[i] as never, { [defs[i].id]: `value ${i}` }, resolverOf(tmp.dir));
      await rt.service.setArchived(defs[i].id, true);
      await rt.service.setArchived(defs[i].id, false);
      await rt.service.setRecordValues(refs[i] as never, { [defs[i].id]: '' }, resolverOf(tmp.dir));
      expect(sha(tmp.dir)).toBe(beforeHash);
    }
    expect(totals(tmp.dir)).toEqual(beforeTotals);
  });

  it('a ledger mutation does not alter custom values, and custom writes do not alter financials', async () => {
    seed();
    const rt = await makeRuntime(tmp.dir);
    const d = await rt.service.createDefinition({ entityType: 'gst_filing', label: 'Ref', fieldType: 'text' });
    const ref = { entityType: 'gst_filing', parentKey: 'g1', periodLabel: 'April 2024' } as const;
    await rt.service.setRecordValues(ref as never, { [d.id]: 'keep-me' }, resolverOf(tmp.dir));
    const before = totals(tmp.dir);

    // an ordinary ledger edit (fees only) keeps the custom value
    await mutateJson(rt, tmp.dir, (l) => {
      (l.gstClients as any[])[0].filings['April 2024'].fees = 1200;
      return l;
    });
    expect((await rt.service.getRecordValues(ref as never, resolverOf(tmp.dir)))[0].value).toBe('keep-me');
    const after = totals(tmp.dir);
    expect(after.gst.fees).toBe(before.gst.fees + 200);
    expect(after.gst.received).toBe(before.gst.received);
    expect(after.gst.unallocated).toBe(before.gst.unallocated);
    expect(after.it).toEqual(before.it);
    expect(after.others).toEqual(before.others);
  });
});
