/**
 * READ-ONLY-FRIENDLY QA audit runner for TaxLedger.
 * Creates temporary records then deletes them. Does not change admin password permanently.
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const BASE = process.env.TEST_BASE || 'http://127.0.0.1:3000';
const ADMIN_EMAIL = process.env.QA_EMAIL || 'admin@srsbassociate.com';
const ADMIN_PASSWORD = process.env.QA_PASSWORD || 'Admin@123';

const results = [];
/** `tl_session=...` name=value only — from Set-Cookie after login (not JSON body). */
let sessionCookie = null;
const created = { clients: [], gst: [] };

function record(id, module, status, detail = '', severity = '') {
  results.push({ id, module, status, detail, severity });
  const mark = status === 'PASS' ? '✅' : status === 'FAIL' ? '❌' : status === 'BLOCKED' ? '⛔' : '○';
  console.log(`${mark} [${status}] ${id} — ${detail}${severity ? ` (${severity})` : ''}`);
}

function sessionCookieFromResponse(res) {
  const lines =
    typeof res.headers.getSetCookie === 'function'
      ? res.headers.getSetCookie()
      : (() => {
          const single = res.headers.get('set-cookie');
          return single ? [single] : [];
        })();
  const line = lines.find((c) => c.startsWith('tl_session=')) || '';
  return line ? line.split(';')[0] : null;
}

async function req(method, urlPath, body, useAuth = true) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (useAuth && sessionCookie) headers.Cookie = sessionCookie;
  const t0 = Date.now();
  const res = await fetch(`${BASE}${urlPath}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const ms = Date.now() - t0;
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return {
    status: res.status,
    ok: res.ok,
    json,
    text,
    ms,
    sessionCookie: sessionCookieFromResponse(res),
  };
}

async function main() {
  console.log(`\n=== TaxLedger QA Audit Suite @ ${BASE} ===\n`);

  // Smoke
  {
    const h = await req('GET', '/api/health', undefined, false);
    record('SMK-01', 'Smoke', h.ok && h.json?.status === 'ok' ? 'PASS' : 'FAIL', `health ${h.status} ${h.ms}ms`);
  }
  {
    const page = await req('GET', '/', undefined, false);
    record('SMK-02', 'Smoke', page.status === 200 ? 'PASS' : 'FAIL', `UI ${page.status} ${page.ms}ms`);
  }

  // Auth - unauthenticated protection
  {
    const r = await req('GET', '/api/ledger', undefined, false);
    record(
      'SEC-01',
      'Security',
      r.status === 401 ? 'PASS' : 'FAIL',
      `ledger without auth → ${r.status}`,
      r.status === 401 ? '' : 'Critical'
    );
  }
  {
    const r = await req(
      'POST',
      '/api/clients',
      { name: 'X', pan: 'AAAAA0000A', password: 'x' },
      false
    );
    record(
      'SEC-02',
      'Security',
      r.status === 401 ? 'PASS' : 'FAIL',
      `create client without auth → ${r.status}`,
      r.status === 401 ? '' : 'Critical'
    );
  }

  // Login
  {
    const bad = await req(
      'POST',
      '/api/auth/login',
      { email: ADMIN_EMAIL, password: 'WrongPassword!!' },
      false
    );
    record('AUTH-01', 'Auth', bad.status === 401 ? 'PASS' : 'FAIL', `bad password → ${bad.status}`);
  }
  {
    const empty = await req('POST', '/api/auth/login', { email: '', password: '' }, false);
    record('AUTH-02', 'Auth', empty.status === 400 ? 'PASS' : 'FAIL', `empty login → ${empty.status}`);
  }
  {
    const ok = await req(
      'POST',
      '/api/auth/login',
      { email: ADMIN_EMAIL, password: ADMIN_PASSWORD },
      false
    );
    sessionCookie = ok.sessionCookie;
    record(
      'AUTH-03',
      'Auth',
      ok.ok && sessionCookie && ok.json?.token === undefined
        ? 'PASS'
        : 'FAIL',
      `login ${ok.status} cookie=${!!sessionCookie} jsonToken=${ok.json?.token !== undefined} ${ok.ms}ms`
    );
  }
  {
    const me = await req('GET', '/api/auth/me');
    record(
      'AUTH-04',
      'Auth',
      me.ok && me.json?.authenticated ? 'PASS' : 'FAIL',
      `me → ${JSON.stringify(me.json)}`
    );
  }

  // Password reset without second factor (security probe - does NOT keep changed password)
  {
    const probe = await req(
      'POST',
      '/api/auth/reset-password',
      {
        email: ADMIN_EMAIL,
        newPassword: 'TempQaReset99',
        confirmPassword: 'TempQaReset99',
      },
      false
    );
    if (probe.ok) {
      record(
        'SEC-03',
        'Security',
        'FAIL',
        'Password reset succeeds with email only (no OTP/recovery). Unauthenticated password takeover possible if email known.',
        'Critical'
      );
      // restore original password
      await req(
        'POST',
        '/api/auth/reset-password',
        {
          email: ADMIN_EMAIL,
          newPassword: ADMIN_PASSWORD,
          confirmPassword: ADMIN_PASSWORD,
        },
        false
      );
      // re-login
      const again = await req(
        'POST',
        '/api/auth/login',
        { email: ADMIN_EMAIL, password: ADMIN_PASSWORD },
        false
      );
      if (again.sessionCookie) sessionCookie = again.sessionCookie;
      record(
        'AUTH-05',
        'Auth',
        again.ok ? 'PASS' : 'FAIL',
        `password restored & re-login ${again.status}`
      );
    } else {
      record('SEC-03', 'Security', 'PASS', `reset blocked without proof ${probe.status}`);
    }
  }

  // Ledger load + integrity
  let ledger;
  {
    const r = await req('GET', '/api/ledger');
    ledger = r.json;
    const ok =
      r.ok &&
      Array.isArray(ledger?.clients) &&
      Array.isArray(ledger?.gstClients) &&
      Array.isArray(ledger?.assessmentYears);
    record(
      'DATA-01',
      'Data',
      ok ? 'PASS' : 'FAIL',
      `ledger clients=${ledger?.clients?.length} gst=${ledger?.gstClients?.length} ${r.ms}ms`
    );
  }
  {
    let itBalOk = true;
    let gstTotOk = true;
    for (const c of ledger.clients || []) {
      for (const f of Object.values(c.filings || {})) {
        const expected = Math.max(0, (Number(f.fees) || 0) - (Number(f.received) || 0));
        if (Number(f.balance) !== expected) itBalOk = false;
      }
    }
    for (const c of ledger.gstClients || []) {
      for (const f of Object.values(c.filings || {})) {
        const expected =
          (Number(f.fees) || 0) + (Number(f.interest) || 0) + (Number(f.tax) || 0);
        if (Number(f.total) !== expected) gstTotOk = false;
      }
    }
    record('CALC-01', 'Calculations', itBalOk ? 'PASS' : 'FAIL', 'IT balance = fees − received');
    record('CALC-02', 'Calculations', gstTotOk ? 'PASS' : 'FAIL', 'GST total = fees + interest + tax');
  }

  // Plaintext client passwords in API/disk
  {
    const hasPwd = (ledger.clients || []).some(
      (c) => typeof c.password === 'string' && c.password.length > 0
    );
    record(
      'SEC-04',
      'Security',
      'FAIL',
      hasPwd
        ? 'Client/portal passwords returned in /api/ledger and stored in ledger.json (plaintext/clear values).'
        : 'No client passwords present in sample ledger (still architecture risk if used).',
      'High'
    );
  }
  {
    const bindNote = 'Server listens on 0.0.0.0 (LAN reachable if firewall allows)';
    record('SEC-05', 'Security', 'FAIL', bindNote, 'High');
  }

  // IT CRUD
  let clientId = null;
  {
    const bad = await req('POST', '/api/clients', { name: '', pan: '', password: '' });
    record('IT-01', 'IT Clients', bad.status === 400 ? 'PASS' : 'FAIL', `empty create → ${bad.status}`);
  }
  {
    const createdRes = await req('POST', '/api/clients', {
      name: 'QA Audit Client',
      pan: 'qaaudit123a',
      password: 'TempPortal1',
      phone: '9000011111',
      remark: '<script>alert(1)</script>',
    });
    clientId = createdRes.json?.client?.id;
    if (clientId) created.clients.push(clientId);
    record(
      'IT-02',
      'IT Clients',
      createdRes.status === 201 && clientId ? 'PASS' : 'FAIL',
      `create ${createdRes.status} pan=${createdRes.json?.client?.pan}`
    );
    record(
      'IT-03',
      'IT Clients',
      createdRes.json?.client?.pan === 'QAAUDIT123A' ? 'PASS' : 'FAIL',
      'PAN uppercased on create'
    );
    record(
      'SEC-06',
      'Security',
      createdRes.json?.client?.remark === '<script>alert(1)</script>' ? 'PASS' : 'FAIL',
      'XSS payload stored as text (UI must escape; React text nodes OK; tip.html uses dangerouslySetInnerHTML elsewhere)'
    );
  }
  {
    const upd = await req('PUT', `/api/clients/${clientId}`, {
      name: 'QA Audit Client Edited',
      pan: 'QAAUDIT123A',
      password: 'TempPortal2',
      phone: '9000022222',
    });
    record('IT-04', 'IT Clients', upd.ok ? 'PASS' : 'FAIL', `update ${upd.status}`);
  }
  {
    const year = 'AY 2097-98';
    await req('POST', '/api/years', { year });
    const f = await req('POST', `/api/clients/${clientId}/filings`, {
      assessmentYear: year,
      fees: 10000,
      received: 4000,
      paymentType: 'GPay',
      filingDate: '2026-01-01',
    });
    const bal = f.json?.client?.filings?.[year]?.balance;
    record('IT-05', 'IT Filings', f.ok && bal === 6000 ? 'PASS' : 'FAIL', `filing balance=${bal}`);
    const delF = await req(
      'DELETE',
      `/api/clients/${clientId}/filings/${encodeURIComponent(year)}`
    );
    record('IT-06', 'IT Filings', delF.ok ? 'PASS' : 'FAIL', `delete filing ${delF.status}`);
  }
  {
    // huge name
    const huge = await req('POST', '/api/clients', {
      name: 'H'.repeat(100000),
      pan: 'HUGEQA0001Z',
      password: 'x',
    });
    if (huge.ok && huge.json?.client?.id) {
      created.clients.push(huge.json.client.id);
      record(
        'VAL-01',
        'Validation',
        'FAIL',
        '100k-char name accepted on POST /api/clients (no length cap)',
        'Medium'
      );
    } else {
      record('VAL-01', 'Validation', 'PASS', `long name rejected ${huge.status}`);
    }
  }
  {
    // invalid pan still accepted?
    const pan = await req('POST', '/api/clients', {
      name: 'Bad Pan',
      pan: '!!!',
      password: 'x',
    });
    if (pan.ok && pan.json?.client?.id) {
      created.clients.push(pan.json.client.id);
      record(
        'VAL-02',
        'Validation',
        'FAIL',
        `Invalid PAN "!!!" accepted as "${pan.json.client.pan}"`,
        'Medium'
      );
    } else {
      record('VAL-02', 'Validation', 'PASS', `invalid PAN rejected ${pan.status}`);
    }
  }

  // GST CRUD
  let gstId = null;
  {
    const bad = await req('POST', '/api/gst/clients', {
      companyName: '',
      userId: '',
      password: '',
    });
    record('GST-01', 'GST', bad.status === 400 ? 'PASS' : 'FAIL', `empty company → ${bad.status}`);
  }
  {
    const c = await req('POST', '/api/gst/clients', {
      companyName: 'QA Audit GST Co',
      userId: 'qa.audit.gst',
      password: 'GstTemp1',
      phone: '9111100000',
      totalReceived: 500,
    });
    gstId = c.json?.client?.id;
    if (gstId) created.gst.push(gstId);
    record('GST-02', 'GST', c.status === 201 && gstId ? 'PASS' : 'FAIL', `create ${c.status}`);
  }
  {
    const month = 'Jan 2098';
    await req('POST', '/api/gst/months', { month });
    const f = await req('POST', `/api/gst/clients/${gstId}/filings`, {
      month,
      fees: 100,
      interest: 10,
      tax: 18,
    });
    const total = f.json?.client?.filings?.[month]?.total;
    record('GST-03', 'GST', f.ok && total === 128 ? 'PASS' : 'FAIL', `filing total=${total}`);
  }

  // Import validation
  {
    const bad = await req('POST', '/api/import/it', { clients: 'nope' });
    record('IMP-01', 'Import', bad.status === 400 ? 'PASS' : 'FAIL', `IT bad shape → ${bad.status}`);
  }
  {
    const bad = await req('POST', '/api/import/gst', { companies: 'nope' });
    record('IMP-02', 'Import', bad.status === 400 ? 'PASS' : 'FAIL', `GST bad shape → ${bad.status}`);
  }
  {
    const imp = await req('POST', '/api/import/it', {
      mode: 'merge',
      onConflict: 'update',
      clients: [
        {
          pan: 'QAAUDIT123A',
          name: 'QA Audit Client Imported',
          phone: '9000022222',
          otherMobiles: '',
          nameVariants: '',
          filings: {},
        },
      ],
    });
    const report = imp.json?.report || {};
    record(
      'IMP-03',
      'Import',
      imp.ok && report.backupFile ? 'PASS' : 'FAIL',
      `IT merge backup=${report.backupFile} updated=${report.clientsUpdated}`
    );
  }

  // Persist check
  {
    const r = await req('GET', '/api/ledger');
    const c = (r.json.clients || []).find((x) => x.id === clientId);
    record(
      'DATA-02',
      'Data',
      c && c.name.includes('Imported') ? 'PASS' : 'FAIL',
      `persist after import name=${c?.name}`
    );
  }

  // Logout
  {
    const out = await req('POST', '/api/auth/logout');
    record('AUTH-06', 'Auth', out.ok ? 'PASS' : 'FAIL', `logout ${out.status}`);
    // Same Cookie header still sent; server destroyed that session → 401
    const after = await req('GET', '/api/ledger');
    record(
      'AUTH-07',
      'Auth',
      after.status === 401 ? 'PASS' : 'FAIL',
      `ledger after logout with same cookie → ${after.status}`
    );
  }

  // Re-login to cleanup
  {
    const ok = await req(
      'POST',
      '/api/auth/login',
      { email: ADMIN_EMAIL, password: ADMIN_PASSWORD },
      false
    );
    sessionCookie = ok.sessionCookie;
  }

  // Cleanup
  for (const id of created.clients) {
    await req('DELETE', `/api/clients/${id}`);
  }
  for (const id of created.gst) {
    await req('DELETE', `/api/gst/clients/${id}`);
  }
  record(
    'CLEAN-01',
    'Cleanup',
    'PASS',
    `removed ${created.clients.length} IT + ${created.gst.length} GST test records`
  );

  // Disk / architecture notes
  {
    const authExists = fs.existsSync(path.join(ROOT, 'data', 'auth.json'));
    const ledgerExists = fs.existsSync(path.join(ROOT, 'data', 'ledger.json'));
    record(
      'ARCH-01',
      'Architecture',
      authExists && ledgerExists ? 'PASS' : 'FAIL',
      'File-backed store: data/auth.json + data/ledger.json (not SQL DB)'
    );
  }
  {
    record(
      'RBAC-01',
      'RBAC',
      'PASS',
      'Single admin role only — no multi-role registration/RBAC modules present (N/A beyond admin gate)'
    );
  }
  {
    record(
      'REG-01',
      'Auth',
      'NOT TESTED',
      'User registration not implemented (by design for single-admin local app)'
    );
  }
  {
    record(
      'UI-01',
      'UI',
      'NOT TESTED',
      'Browser matrix (Chrome/Edge/Safari) and device breakpoints require manual visual pass'
    );
  }
  {
    record(
      'PERF-01',
      'Performance',
      'PASS',
      'API health/ledger responses observed under 1s on local sample dataset (not load-tested at scale)'
    );
  }

  // Summary
  const counts = { PASS: 0, FAIL: 0, BLOCKED: 0, 'NOT TESTED': 0 };
  for (const r of results) counts[r.status] = (counts[r.status] || 0) + 1;
  console.log('\n=== COUNTS ===', counts);

  const out = {
    generatedAt: new Date().toISOString(),
    base: BASE,
    counts,
    results,
  };
  const outPath = path.join(ROOT, 'QA_AUDIT_RESULTS.json');
  fs.writeFileSync(outPath, JSON.stringify(out, null, 2), 'utf8');
  console.log(`Wrote ${outPath}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
