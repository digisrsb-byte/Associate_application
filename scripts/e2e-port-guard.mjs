/**
 * E2E port safety guard.
 *
 * Automated E2E must run on its own isolated port and must never talk to a server
 * that is already running (for example the development server on port 3000, which
 * uses PostgreSQL). Pure helpers live here so the Playwright config, the launcher
 * and the isolation pre-flight (scripts/e2e-assert-isolation.mjs) share one rule.
 *
 * This module never kills, signals or otherwise touches an existing process. It
 * only reports. Probing a port briefly binds 127.0.0.1:<port> and releases it.
 */
import net from 'net';

/** The only documented E2E port (see RECOVERY_RUNBOOK.md: "Playwright port 3100"). */
export const E2E_PORT = 3100;

/** Port of the normal development server (`npm run dev`). */
export const DEV_SERVER_PORT = 3000;

const HOST = '127.0.0.1';

/**
 * Resolve and validate the E2E port from the environment.
 * Only `E2E_PORT` is read — never `PORT`, which is commonly the dev-server port.
 *
 * @param {NodeJS.ProcessEnv | Record<string, string | undefined>} [env]
 * @returns {{ port: number, errors: string[] }}
 */
export function resolveE2ePort(env = process.env) {
  const raw = String(env.E2E_PORT ?? '').trim();
  /** @type {string[]} */
  const errors = [];
  if (!raw) return { port: E2E_PORT, errors };

  if (!/^\d+$/.test(raw)) {
    errors.push(`E2E_PORT must be a whole number, got "${raw}". Expected ${E2E_PORT}.`);
    return { port: E2E_PORT, errors };
  }
  const n = Number(raw);
  if (n === DEV_SERVER_PORT) {
    errors.push(
      `E2E_PORT=${DEV_SERVER_PORT} is the development server port. E2E must never use it. Unset E2E_PORT or set it to ${E2E_PORT}.`
    );
  } else if (n !== E2E_PORT) {
    errors.push(
      `E2E_PORT must be ${E2E_PORT}, the isolated E2E port (got ${n}). No alternative E2E port is documented.`
    );
  }
  return { port: n, errors };
}

/**
 * Same as resolveE2ePort but throws on any problem (fail closed).
 *
 * @param {NodeJS.ProcessEnv | Record<string, string | undefined>} [env]
 * @returns {number}
 */
export function requireE2ePort(env = process.env) {
  const { port, errors } = resolveE2ePort(env);
  if (errors.length) {
    throw new Error(`[e2e:port] ${errors.join(' ')}`);
  }
  return port;
}

/**
 * @param {number} port
 * @param {string} host
 * @param {number} timeoutMs
 * @returns {Promise<'listening' | 'closed' | 'timeout'>}
 */
function connectProbe(port, host, timeoutMs) {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host });
    let done = false;
    const finish = (v) => {
      if (done) return;
      done = true;
      socket.destroy();
      resolve(v);
    };
    socket.setTimeout(timeoutMs, () => finish('timeout'));
    socket.once('connect', () => finish('listening'));
    socket.once('error', () => finish('closed'));
  });
}

/**
 * @param {number} port
 * @returns {Promise<string | null>} null when 127.0.0.1:<port> can be bound
 */
function bindProbe(port) {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.once('error', (err) => {
      resolve(`cannot bind ${HOST}:${port} (${/** @type {NodeJS.ErrnoException} */ (err).code || 'error'})`);
    });
    srv.listen({ port, host: HOST, exclusive: true }, () => {
      srv.close(() => resolve(null));
    });
  });
}

/**
 * Report whether anything already uses the port. Returns null when the port is free,
 * otherwise a short human-readable reason. Never touches the process that holds it.
 *
 * @param {number} port
 * @param {{ timeoutMs?: number }} [opts]
 * @returns {Promise<string | null>}
 */
export async function probePort(port, opts = {}) {
  const timeoutMs = opts.timeoutMs ?? 1000;
  for (const host of [HOST, '::1']) {
    const r = await connectProbe(port, host, timeoutMs);
    if (r === 'listening') return `a process is already listening on ${host}:${port}`;
    if (r === 'timeout') return `${host}:${port} did not answer in ${timeoutMs}ms (treated as in use)`;
  }
  return bindProbe(port);
}

/**
 * Message printed when the port is occupied. Deliberately never suggests killing it
 * automatically — the owner of the process decides.
 *
 * @param {number} port
 * @param {string} reason
 */
export function occupiedPortMessage(port, reason) {
  return `port ${port} is not free: ${reason}. Stop that process yourself (it is not touched by E2E) or wait for it to exit, then re-run.`;
}
