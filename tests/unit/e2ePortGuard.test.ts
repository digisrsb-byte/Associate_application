import { afterEach, describe, expect, it } from 'vitest';
import fs from 'fs';
import net from 'net';
import path from 'path';
import { spawnSync } from 'child_process';
import {
  DEV_SERVER_PORT,
  E2E_PORT,
  occupiedPortMessage,
  probePort,
  requireE2ePort,
  resolveE2ePort,
} from '../../scripts/e2e-port-guard.mjs';

const ROOT = path.resolve(__dirname, '..', '..');

/** Listener on 127.0.0.1 — stands in for "some server is already running". */
function listen(port: number): Promise<net.Server> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer((s) => s.destroy());
    srv.once('error', reject);
    srv.listen({ port, host: '127.0.0.1', exclusive: true }, () => resolve(srv));
  });
}

function close(srv: net.Server): Promise<void> {
  return new Promise((resolve) => srv.close(() => resolve()));
}

/** A currently free port chosen by the OS (never 3000 / 3100). */
async function freePort(): Promise<number> {
  const srv = await listen(0);
  const { port } = srv.address() as net.AddressInfo;
  await close(srv);
  return port;
}

/** Child env without anything that could influence the port or the backends. */
function cleanEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const k of ['E2E_PORT', 'PORT', 'AUTH_BACKEND', 'BUSINESS_DATA_BACKEND', 'DATABASE_URL']) {
    delete env[k];
  }
  return { ...env, ...extra };
}

function runAssert(extra: Record<string, string> = {}) {
  const r = spawnSync(process.execPath, ['scripts/e2e-assert-isolation.mjs'], {
    cwd: ROOT,
    encoding: 'utf8',
    env: cleanEnv(extra),
    timeout: 30_000,
  });
  return { status: r.status, out: `${r.stdout || ''}${r.stderr || ''}` };
}

const open: net.Server[] = [];
afterEach(async () => {
  while (open.length) await close(open.pop() as net.Server);
});

describe('E2E port guard — validation', () => {
  it('defaults to the isolated port 3100 and ignores the generic PORT variable', () => {
    expect(resolveE2ePort({})).toEqual({ port: E2E_PORT, errors: [] });
    expect(resolveE2ePort({ PORT: '3000' })).toEqual({ port: E2E_PORT, errors: [] });
    expect(resolveE2ePort({ E2E_PORT: '3100' })).toEqual({ port: 3100, errors: [] });
    expect(resolveE2ePort({ E2E_PORT: ' 3100 ' }).errors).toEqual([]);
    expect(requireE2ePort({})).toBe(3100);
  });

  it('rejects E2E_PORT=3000 (the development server) with a clear message', () => {
    const { errors } = resolveE2ePort({ E2E_PORT: '3000' });
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatch(/E2E_PORT=3000 is the development server port/);
    expect(errors[0]).toMatch(/never use it/);
    expect(errors[0]).toMatch(/3100/);
    // Leading zeros cannot sneak the dev port through.
    expect(resolveE2ePort({ E2E_PORT: '03000' }).errors[0]).toMatch(/development server port/);
    expect(() => requireE2ePort({ E2E_PORT: '3000' })).toThrow(/\[e2e:port\].*development server port/);
    expect(DEV_SERVER_PORT).toBe(3000);
  });

  it('rejects any other port and non-numeric values', () => {
    expect(resolveE2ePort({ E2E_PORT: '3101' }).errors[0]).toMatch(
      /must be 3100, the isolated E2E port \(got 3101\)/
    );
    expect(resolveE2ePort({ E2E_PORT: '5432' }).errors).toHaveLength(1);
    expect(resolveE2ePort({ E2E_PORT: 'abc' }).errors[0]).toMatch(/must be a whole number, got "abc"/);
    expect(resolveE2ePort({ E2E_PORT: '3100.5' }).errors).toHaveLength(1);
    expect(resolveE2ePort({ E2E_PORT: '3e3' }).errors).toHaveLength(1);
    expect(() => requireE2ePort({ E2E_PORT: '3101' })).toThrow(/3101/);
  });
});

describe('E2E port guard — occupancy probe', () => {
  it('reports a port with nothing listening as free', async () => {
    expect(await probePort(await freePort())).toBeNull();
  });

  it('reports an existing listener and leaves it running', async () => {
    const srv = await listen(0);
    open.push(srv);
    const { port } = srv.address() as net.AddressInfo;

    const reason = await probePort(port);
    expect(reason).toMatch(new RegExp(`already listening on 127\\.0\\.0\\.1:${port}`));
    // Never kills or closes the other process.
    expect(srv.listening).toBe(true);
    expect(await probePort(port)).not.toBeNull();
  });

  it('formats an occupied-port message that does not suggest killing automatically', () => {
    const msg = occupiedPortMessage(3100, 'a process is already listening on 127.0.0.1:3100');
    expect(msg).toMatch(/^port 3100 is not free: a process is already listening/);
    expect(msg).toMatch(/Stop that process yourself/);
    expect(msg).toMatch(/not touched by E2E/);
  });
});

describe('E2E pre-flight script (scripts/e2e-assert-isolation.mjs)', () => {
  it('fails with a clear message when E2E_PORT is accidentally 3000', () => {
    const { status, out } = runAssert({ E2E_PORT: '3000' });
    expect(status).toBe(1);
    expect(out).toMatch(/FAIL — E2E port is the isolated port 3100/);
    expect(out).toMatch(/E2E_PORT=3000 is the development server port/);
    expect(out).toMatch(/skipped the port-occupancy check/);
    expect(out).toMatch(/Isolation assert failed/);
  });

  it('fails for a non-isolated port', () => {
    const { status, out } = runAssert({ E2E_PORT: '3101' });
    expect(status).toBe(1);
    expect(out).toMatch(/must be 3100/);
  });

  it('fails clearly when something already listens on 3100, without touching it', async (ctx) => {
    let srv: net.Server;
    try {
      srv = await listen(E2E_PORT);
    } catch {
      return ctx.skip(); // port 3100 genuinely busy on this machine
    }
    open.push(srv);

    const { status, out } = runAssert();
    expect(status).toBe(1);
    expect(out).toMatch(/FAIL — E2E port 3100 is free \(nothing already listening\)/);
    expect(out).toMatch(/port 3100 is not free: a process is already listening on 127\.0\.0\.1:3100/);
    expect(out).toMatch(/Stop that process yourself/);
    expect(srv.listening).toBe(true);
  });

  it('passes the port checks on the correct isolated port with no listener', async (ctx) => {
    if ((await probePort(E2E_PORT)) !== null) return ctx.skip(); // 3100 busy here

    const { out } = runAssert();
    expect(out).toMatch(/PASS — E2E port is the isolated port 3100[^\n]*: 3100/);
    expect(out).toMatch(/PASS — E2E port 3100 is free \(nothing already listening\)/);
    expect(out).not.toMatch(/FAIL — E2E port/);
  });

  it('keeps the database isolation checks in the same pre-flight', () => {
    const { out } = runAssert({ E2E_PORT: '3000' });
    expect(out).toMatch(/E2E server environment has no PostgreSQL backend and no DATABASE_URL/);
  });
});

describe('E2E launcher and Playwright config', () => {
  it('launcher refuses E2E_PORT=3000 before starting anything', () => {
    const r = spawnSync(process.execPath, ['scripts/e2e-start-server.mjs'], {
      cwd: ROOT,
      encoding: 'utf8',
      env: cleanEnv({ E2E_PORT: '3000' }),
      timeout: 30_000,
    });
    expect(r.status).toBe(1);
    expect(`${r.stdout}${r.stderr}`).toMatch(/E2E_PORT=3000 is the development server port/);
    expect(`${r.stdout}${r.stderr}`).not.toMatch(/Starting with DATA_DIR/);
  });

  it('Playwright config never reuses an existing server', () => {
    const src = fs.readFileSync(path.join(ROOT, 'playwright.config.ts'), 'utf8');
    expect(src).toMatch(/reuseExistingServer:\s*false/);
    expect(src).not.toMatch(/reuseExistingServer:\s*(true|!)/);
    expect(src).toMatch(/requireE2ePort\(process\.env\)/);
  });
});
