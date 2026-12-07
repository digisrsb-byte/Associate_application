/**
 * E2E database safety guard — single source of truth.
 *
 * Automated E2E must only ever use the isolated JSON store under data-e2e/.
 * It must never be able to reach the development / live PostgreSQL database,
 * even though `.env` (loaded by dotenv in server.ts and src/db/pool.ts) points
 * at it for normal local development.
 *
 * Enforced in four independent places (see STAGE report / PR notes):
 *   1. scripts/e2e-start-server.mjs  — refuses explicit Postgres settings and
 *      builds a database-free child environment (buildE2eServerEnv).
 *   2. scripts/e2e-assert-isolation.mjs — fails `npm run test:e2e` early.
 *   3. server.ts — refuses to start when E2E_ISOLATION=1 and any Postgres
 *      setting is present after dotenv has run.
 *   4. src/db/pool.ts getPool() — throws under E2E_ISOLATION=1, so no
 *      connection can be opened even if every other layer were bypassed.
 *
 * No secrets are read or logged here; only variable NAMES and backend kinds.
 */

/** @param {NodeJS.ProcessEnv | Record<string, string | undefined>} [env] */
export function isE2eIsolation(env = process.env) {
  const v = String(env.E2E_ISOLATION ?? '')
    .trim()
    .toLowerCase();
  return v === '1' || v === 'true';
}

/** @param {string | undefined} raw */
function isPostgresKind(raw) {
  const v = String(raw ?? '')
    .trim()
    .toLowerCase();
  return v === 'postgres' || v === 'postgresql';
}

/**
 * Settings that explicitly select PostgreSQL as a backend. These are never
 * silently rewritten by the launcher — they make E2E refuse to start.
 *
 * @param {NodeJS.ProcessEnv | Record<string, string | undefined>} [env]
 * @returns {string[]} human-readable violations (names only, no values)
 */
export function findExplicitPostgresBackends(env = process.env) {
  /** @type {string[]} */
  const out = [];
  if (isPostgresKind(env.AUTH_BACKEND)) {
    out.push('AUTH_BACKEND is PostgreSQL');
  }
  if (isPostgresKind(env.BUSINESS_DATA_BACKEND)) {
    out.push('BUSINESS_DATA_BACKEND is PostgreSQL');
  }
  return out;
}

/**
 * Everything that would let the process reach a PostgreSQL database.
 * Used on the environment the server actually sees (i.e. after dotenv).
 *
 * @param {NodeJS.ProcessEnv | Record<string, string | undefined>} [env]
 * @returns {string[]}
 */
export function findE2eDatabaseViolations(env = process.env) {
  const out = findExplicitPostgresBackends(env);
  if (String(env.DATABASE_URL ?? '').trim()) {
    out.push('DATABASE_URL is set');
  }
  return out;
}

/**
 * Throws if the process could reach PostgreSQL while E2E isolation is on.
 *
 * @param {NodeJS.ProcessEnv | Record<string, string | undefined>} [env]
 */
export function assertE2eHasNoDatabase(env = process.env) {
  if (!isE2eIsolation(env)) return;
  const violations = findE2eDatabaseViolations(env);
  if (violations.length) {
    throw new Error(
      `[security] E2E_ISOLATION=1 forbids PostgreSQL access (${violations.join(
        '; '
      )}). E2E uses the isolated JSON store in data-e2e only. Refusing.`
    );
  }
}

/**
 * Child environment for the E2E server. Starts from the caller's environment,
 * then pins storage to the isolated JSON store and blanks every database
 * setting. dotenv never overrides a variable that is already defined (even as
 * an empty string), so `.env` cannot re-introduce the dev database — and the
 * server/pool guards above still refuse if it somehow did.
 *
 * Throws (does NOT silently rewrite) when the caller explicitly selected
 * PostgreSQL.
 *
 * @param {NodeJS.ProcessEnv | Record<string, string | undefined>} base
 * @param {{ dataDir: string }} opts
 * @returns {Record<string, string | undefined>}
 */
export function buildE2eServerEnv(base, opts) {
  const explicit = findExplicitPostgresBackends(base);
  if (explicit.length) {
    throw new Error(
      `E2E refuses to start: ${explicit.join(
        '; '
      )} in the calling environment. E2E must use the isolated JSON store (data-e2e) only.`
    );
  }
  return {
    ...base,
    DATA_DIR: opts.dataDir,
    E2E_ISOLATION: '1',
    AUTH_BACKEND: 'json',
    BUSINESS_DATA_BACKEND: 'json',
    // Defined-but-empty: blocks dotenv from loading the dev DATABASE_URL.
    DATABASE_URL: '',
    AUTH_ORGANIZATION_ID: '',
    PG_AUTH_TEST_DATABASE_URL: '',
    PG_AUTH_TEST_ADMIN_URL: '',
  };
}
