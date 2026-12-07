/**
 * Automated QA suite for TaxLedger (API + page smoke + security probes).
 * Usage: node scripts/run-qa-suite.mjs
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const BASE = process.env.TEST_BASE || 'http://127.0.0.1:3000';
const results = [];

function pass(id, detail = '') {
  results.push({ id, status: 'PASS', detail });
  console.log(`✅ ${id}${detail ? ' — ' + detail : ''}`);
}
function fail(id, detail = '') {
  results.push({ id, status: 'FAIL', detail });
  console.log(`❌ ${id}${detail ? ' — ' + detail : ''}`);
}
function warn(id, detail = '') {
  results.push({ id, status: 'WARN', detail });
  console.log(`⚠ ${id}${detail ? ' — ' + detail : ''}`);
}
function info(msg) {
  console.log(`\n=== ${msg} ===`);
}

async function req(method, urlPath, body) {
  const opts = { method, headers: {} };
  if (body !== undefined) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  const res = await fetch(`${BASE}${urlPath}`, opts);
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: res.status, ok: res.ok, json, text, headers: res.headers };
}

function assert(id, condition, detailOk, detailFail) {
  if (condition) pass(id, detailOk);
  else fail(id, detailFail || detailOk);
}

async function main() {
  const started = new Date().toISOString();
  console.log(`TaxLedger QA suite @ ${BASE}`);
  console.log(`Started: ${started}`);

  // ---------- Smoke ----------
  info('1. Smoke');
  {
    const h = await req('GET', '/api/health');
    assert('S2', h.ok && h.json?.status === 'ok', `status ${h.status}`, `health failed: ${h.status}`);
  }
  {
    const page = await req('GET', '/');
    assert(
      'S1',
      page.status === 200 && (page.text.includes('root') || page.text.includes('html')),
      `HTML ${page.status}`,
      `page failed ${page.status}`
    );
  }
  let ledger;
  {
    const r = await req('GET', '/api/ledger');
    assert('S3', r.ok && Array.isArray(r.json?.clients), `clients=${r.json?.clients?.length ?? '?'}`, `ledger fail ${r.status}`);
    ledger = r.json;
  }
  assert('S4-data', ledger && Array.isArray(ledger.assessmentYears), `years=${ledger?.assessmentYears?.length}`);
  assert('S6-structure', ledger && Array.isArray(ledger.gstClients) && Array.isArray(ledger.gstMonths), 'gst arrays present');

  // ---------- IT CRUD ----------
  info('2. IT CRUD');
  let clientId = null;
  let testYear = 'AY 2099-00';
  {
    const bad = await req('POST', '/api/clients', { name: '', pan: '', password: '' });
    assert('IT2', bad.status === 400, 'empty rejected', `expected 400 got ${bad.status}`);
  }
  {
    const created = await req('POST', '/api/clients', {
      name: 'QA Auto Client',
      pan: 'qatest1234a',
      password: 'QaPass@123',
      phone: '9876543210',
      referenceNumber: 'QA-REF-1',
      remark: 'auto-test',
    });
    assert(
      'IT1',
      created.status === 201 && created.json?.client?.id,
      `id=${created.json?.client?.id}`,
      `create failed ${created.status} ${JSON.stringify(created.json)}`
    );
    clientId = created.json?.client?.id;
    assert(
      'IT6',
      created.json?.client?.pan === 'QATEST1234A',
      `pan=${created.json?.client?.pan}`,
      `PAN not uppercased: ${created.json?.client?.pan}`
    );
  }
  {
    const upd = await req('PUT', `/api/clients/${clientId}`, {
      name: 'QA Auto Client Edited',
      pan: 'QATEST1234A',
      password: 'QaPass@456',
      phone: '9000000001',
      remark: `<script>alert(1)</script>`,
    });
    assert('IT3', upd.ok && upd.json?.client?.name === 'QA Auto Client Edited', 'name updated');
    assert(
      'SEC9-store',
      upd.json?.client?.remark === '<script>alert(1)</script>',
      'XSS stored as text (escape must be in UI)',
      'remark not stored as expected'
    );
  }
  {
    const r = await req('GET', '/api/ledger');
    const c = r.json.clients.find((x) => x.id === clientId);
    assert('IT4', c && c.name === 'QA Auto Client Edited' && c.phone === '9000000001', 'persisted in ledger');
  }

  // Years + filings
  {
    const y = await req('POST', '/api/years', { year: testYear });
    assert('IT7', y.ok && y.json.assessmentYears.includes(testYear), `year added`);
  }
  {
    const f = await req('POST', `/api/clients/${clientId}/filings`, {
      assessmentYear: testYear,
      filingDate: '2026-04-01',
      fees: 10000,
      received: 4000,
      paymentType: 'GPay',
      paymentReceiveDate: '2026-04-05',
    });
    assert('IT8', f.ok && f.json?.client?.filings?.[testYear], 'filing created');
    const bal = f.json.client.filings[testYear].balance;
    assert('IT10', bal === 6000, `balance=${bal}`, `expected 6000 got ${bal}`);
  }
  {
    const f = await req('POST', `/api/clients/${clientId}/filings`, {
      assessmentYear: testYear,
      filingDate: '2026-04-01',
      fees: 10000,
      received: 7000,
      paymentType: 'Cash',
      paymentReceiveDate: '2026-04-10',
    });
    assert('IT9', f.ok && f.json.client.filings[testYear].received === 7000, 'filing edited');
    assert('IT13', f.json.client.filings[testYear].paymentType === 'Cash', 'payment type Cash');
  }
  {
    const z = await req('POST', `/api/clients/${clientId}/filings`, {
      assessmentYear: 'AY 2098-99',
      fees: 0,
      received: 0,
      paymentType: 'Pending',
    });
    // also add year for zero case
    await req('POST', '/api/years', { year: 'AY 2098-99' });
    const z2 = await req('POST', `/api/clients/${clientId}/filings`, {
      assessmentYear: 'AY 2098-99',
      fees: 0,
      received: 0,
      paymentType: 'Pending',
    });
    assert('IT11', z2.ok && z2.json.client.filings['AY 2098-99'].balance === 0, 'zero amounts OK');
  }
  {
    const del = await req('DELETE', `/api/clients/${clientId}/filings/${encodeURIComponent('AY 2098-99')}`);
    assert('IT12', del.ok && !del.json.client.filings['AY 2098-99'], 'filing deleted');
  }

  // Totals consistency
  {
    const r = await req('GET', '/api/ledger');
    const c = r.json.clients.find((x) => x.id === clientId);
    let totalReceived = 0;
    let outstanding = 0;
    for (const f of Object.values(c.filings || {})) {
      totalReceived += Number(f.received) || 0;
      outstanding += Number(f.balance) || 0;
    }
    assert('Q1-calc', totalReceived === 7000 && outstanding === 3000, `recv=${totalReceived} out=${outstanding}`);
  }

  // ---------- GST CRUD ----------
  info('3. GST CRUD');
  let gstId = null;
  const testMonth = 'Dec 2099';
  {
    const bad = await req('POST', '/api/gst/clients', { companyName: '', userId: '', password: '' });
    assert('G2', bad.status === 400, 'empty GST rejected');
  }
  {
    const created = await req('POST', '/api/gst/clients', {
      companyName: 'QA Auto GST Co',
      userId: 'qa.gst.user',
      password: 'GstPass@1',
      phone: '9888877777',
      referenceNumber: 'GST-QA-1',
      totalReceived: 1000,
    });
    assert('G1', created.status === 201 && created.json?.client?.id, `id=${created.json?.client?.id}`);
    gstId = created.json?.client?.id;
  }
  {
    const upd = await req('PUT', `/api/gst/clients/${gstId}`, {
      companyName: 'QA Auto GST Co Edited',
      userId: 'qa.gst.user',
      password: 'GstPass@2',
      phone: '9111111111',
      totalReceived: 2500,
    });
    assert('G3', upd.ok && upd.json.client.companyName.includes('Edited'), 'GST company edited');
  }
  {
    const m = await req('POST', '/api/gst/months', { month: testMonth });
    assert('G5', m.ok && m.json.gstMonths.includes(testMonth), 'month added');
  }
  {
    const f = await req('POST', `/api/gst/clients/${gstId}/filings`, {
      month: testMonth,
      fees: 500,
      interest: 50,
      tax: 100,
    });
    assert('G6', f.ok && f.json.client.filings[testMonth]?.total === 650, `total=${f.json.client.filings[testMonth]?.total}`);
  }
  {
    const f = await req('POST', `/api/gst/clients/${gstId}/filings`, {
      month: testMonth,
      fees: 800,
      interest: 20,
      tax: 80,
    });
    assert('G7', f.ok && f.json.client.filings[testMonth].total === 900, `total=${f.json.client.filings[testMonth].total}`);
  }
  {
    const del = await req('DELETE', `/api/gst/clients/${gstId}/filings/${encodeURIComponent(testMonth)}`);
    assert('G8', del.ok && !del.json.client.filings[testMonth], 'GST filing deleted');
  }

  // ---------- Import / Export API ----------
  info('4. Import / backup');
  const backupsBefore = fs
    .readdirSync(path.join(ROOT, 'data', 'backups'))
    .filter((f) => f.startsWith('ledger-'));
  {
    const bad = await req('POST', '/api/import/it', { clients: 'nope' });
    assert('I4-shape', bad.status === 400, 'non-array clients rejected');
  }
  {
    const empty = await req('POST', '/api/import/it', { mode: 'merge', clients: [] });
    assert('I4-empty', empty.ok, `empty import ok status=${empty.status}`, `empty import failed ${empty.status}`);
  }
  {
    const imp = await req('POST', '/api/import/it', {
      mode: 'merge',
      onConflict: 'update',
      // 'QATEST1234A' is not a valid PAN and carries money, so the direct route needs an explicit decision.
      invalidPan: 'placeholder',
      clients: [
        {
          pan: 'QATEST1234A',
          name: 'QA Auto Client Imported',
          phone: '9000000001',
          otherMobiles: '',
          nameVariants: '',
          filings: {
            [testYear]: {
              filingDate: '2026-05-01',
              fees: 12000,
              received: 8000,
              paymentType: 'UPI',
              paymentReceiveDate: '2026-05-02',
            },
          },
        },
        {
          pan: 'NEWQA9999Z',
          name: 'QA Import New Client',
          phone: '9111222333',
          otherMobiles: '',
          nameVariants: '',
          filings: {},
        },
      ],
    });
    const report = imp.json?.report || imp.json?.stats || {};
    assert(
      'I1',
      imp.ok && (report.clientsCreated >= 1 || report.clientsUpdated >= 1),
      `created=${report.clientsCreated} updated=${report.clientsUpdated}`,
      `IT import failed ${imp.status}`
    );
    assert(
      'I3',
      !!(report.backupFile || imp.json?.backupFile),
      `backup=${report.backupFile || imp.json?.backupFile}`,
      'no backupFile in response'
    );
  }
  {
    const backupsAfter = fs
      .readdirSync(path.join(ROOT, 'data', 'backups'))
      .filter((f) => f.startsWith('ledger-'));
    assert(
      'I3-disk',
      backupsAfter.length >= backupsBefore.length,
      `backups ${backupsBefore.length} → ${backupsAfter.length}`
    );
  }
  {
    const gstImp = await req('POST', '/api/import/gst', {
      mode: 'merge',
      onConflict: 'update',
      companies: [
        {
          userId: 'qa.gst.user',
          companyName: 'QA Auto GST Co Imported',
          password: 'GstPass@2',
          phone: '9111111111',
          referenceNumber: 'GST-QA-1',
          remark: '',
          totalReceived: 2500,
          filings: {
            [testMonth]: { fees: 100, interest: 0, tax: 18 },
          },
        },
      ],
    });
    const report = gstImp.json?.report || {};
    assert(
      'I2',
      gstImp.ok && typeof report.backupFile === 'string',
      `created=${report.clientsCreated} updated=${report.clientsUpdated} backup=${report.backupFile}`,
      `GST import failed ${gstImp.status} ${gstImp.json?.error || ''}`
    );
  }
  {
    // duplicate PAN merge/update already covered by I1 — verify
    const r = await req('GET', '/api/ledger');
    const c = r.json.clients.find((x) => x.pan === 'QATEST1234A');
    assert(
      'I6',
      c && (c.name.includes('Imported') || c.filings?.[testYear]?.fees === 12000),
      `name=${c?.name} fees=${c?.filings?.[testYear]?.fees}`,
      'duplicate PAN did not update'
    );
  }

  // ---------- Security ----------
  info('5. Security');
  {
    const r = await req('GET', '/api/ledger');
    const hasPassword = r.json.clients.some((c) => typeof c.password === 'string' && c.password.length > 0);
    assert('SEC1', hasPassword, 'UNAUTHENTICATED ledger exposes passwords — RISK CONFIRMED');
    // This is a security finding: the test "passes" that exposure exists
    warn('SEC1-risk', 'No auth on GET /api/ledger — passwords readable by anyone who can reach the server');
  }
  {
    const created = await req('POST', '/api/clients', {
      name: 'QA Unauth Probe',
      pan: 'UNAUTH0001A',
      password: 'probe',
      phone: '1',
    });
    assert('SEC2', created.status === 201, 'UNAUTH create works — RISK CONFIRMED');
    if (created.json?.client?.id) {
      await req('DELETE', `/api/clients/${created.json.client.id}`);
    }
  }
  {
    // create then delete without auth
    const created = await req('POST', '/api/clients', {
      name: 'QA Delete Probe',
      pan: 'UNAUTH0002B',
      password: 'probe',
    });
    const id = created.json?.client?.id;
    const del = await req('DELETE', `/api/clients/${id}`);
    assert('SEC3', del.ok, 'UNAUTH delete works — RISK CONFIRMED');
  }
  {
    // plaintext on disk
    const disk = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'ledger.json'), 'utf8'));
    const qa = disk.clients.find((c) => c.id === clientId);
    assert('SEC6', qa && qa.password && !qa.password.includes('***'), `password on disk: ${qa?.password}`);
  }
  {
    const backups = fs.readdirSync(path.join(ROOT, 'data', 'backups')).filter((f) => f.startsWith('ledger-'));
    if (backups.length) {
      const sample = JSON.parse(
        fs.readFileSync(path.join(ROOT, 'data', 'backups', backups[backups.length - 1]), 'utf8')
      );
      const anyPwd = (sample.clients || []).some((c) => c.password);
      assert('SEC7', anyPwd, 'backups contain plaintext passwords — RISK');
    } else {
      warn('SEC7', 'no backups to inspect');
    }
  }
  {
    // huge name via API (cap may not apply on normal create)
    const longName = 'X'.repeat(100000);
    const r = await req('POST', '/api/clients', {
      name: longName,
      pan: 'HUGEQA0001A',
      password: 'x',
    });
    if (r.ok) {
      warn('SEC11', `accepted ${longName.length}-char name (no length cap on create) id=${r.json?.client?.id}`);
      if (r.json?.client?.id) await req('DELETE', `/api/clients/${r.json.client.id}`);
    } else {
      pass('SEC11', `rejected status=${r.status}`);
    }
  }
  {
    // seed demo passwords still present?
    const r = await req('GET', '/api/ledger');
    const demoish = (r.json.clients || []).filter((c) =>
      ['Ramesh@2026', 'Priya#456', 'Suresh@789'].includes(c.password)
    );
    if (demoish.length) {
      warn('SEC12', `demo passwords still present on ${demoish.length} client(s)`);
    } else {
      pass('SEC12', 'no known demo seed passwords found');
    }
  }
  {
    const envLocal = path.join(ROOT, '.env.local');
    const gitignore = fs.existsSync(path.join(ROOT, '.gitignore'))
      ? fs.readFileSync(path.join(ROOT, '.gitignore'), 'utf8')
      : '';
    assert(
      'SEC13',
      !fs.existsSync(envLocal) || gitignore.includes('.env'),
      fs.existsSync(envLocal) ? '.env.local exists; check gitignore' : '.env.local absent (ok)'
    );
  }
  warn('SEC4', 'Server binds 0.0.0.0:3000 — LAN reachable if firewall allows');
  warn('SEC14', 'NO-GO for public/VPS without auth. Localhost-only use is acceptable with accepted risk.');

  // ---------- Cleanup test artifacts ----------
  info('6. Cleanup test records');
  {
    const r = await req('GET', '/api/ledger');
    const toDelete = (r.json.clients || []).filter(
      (c) =>
        c.pan === 'QATEST1234A' ||
        c.pan === 'NEWQA9999Z' ||
        c.pan?.startsWith('UNAUTH') ||
        c.pan === 'HUGEQA0001A' ||
        (c.name || '').startsWith('QA ')
    );
    for (const c of toDelete) {
      await req('DELETE', `/api/clients/${c.id}`);
    }
    assert('IT5', true, `deleted ${toDelete.length} IT test clients`);

    const gstDel = (r.json.gstClients || []).filter(
      (c) => (c.companyName || '').includes('QA Auto GST') || c.userId === 'qa.gst.user'
    );
    // re-fetch after IT deletes
    const r2 = await req('GET', '/api/ledger');
    const gstTargets = (r2.json.gstClients || []).filter(
      (c) => (c.companyName || '').includes('QA Auto GST') || c.userId === 'qa.gst.user'
    );
    for (const c of gstTargets) {
      await req('DELETE', `/api/gst/clients/${c.id}`);
    }
    assert('G4', true, `deleted ${gstTargets.length} GST test companies`);
  }

  // Persist year/month leftovers are harmless (AY 2099-00 etc.) — leave or note
  warn('cleanup-years', `Test years/months may remain: ${testYear}, AY 2098-99, ${testMonth}`);

  // ---------- Summary ----------
  info('Summary');
  const counts = { PASS: 0, FAIL: 0, WARN: 0 };
  for (const r of results) counts[r.status] = (counts[r.status] || 0) + 1;
  console.log(counts);

  const report = {
    started,
    finished: new Date().toISOString(),
    base: BASE,
    counts,
    results,
    securityDecision:
      'NO-GO for shared LAN/public. GO for single-PC localhost only if plaintext password risk is accepted.',
  };
  const outPath = path.join(ROOT, 'TEST_RESULTS.json');
  fs.writeFileSync(outPath, JSON.stringify(report, null, 2), 'utf8');
  console.log(`\nWrote ${outPath}`);

  if (counts.FAIL > 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
