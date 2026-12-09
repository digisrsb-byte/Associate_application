import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import type {
  ClientRecord,
  ExpenseRecord,
  FilingRecord,
  GstClientRecord,
  GstMonthlyFiling,
  GstPaymentEntry,
  LedgerState,
  OthersWorkParticular,
  OthersWorkRecord,
} from './src/types/ledger.ts';
import { isValidExpenseDate } from './src/utils/expenses.ts';
import { PAYMENT_TYPES } from './src/types/ledger.ts';
import {
  computeGstFilingOutstanding,
  computeGstFilingReceived,
  getGstUnallocatedReceived,
  gstClientUsesPaymentAccounting,
  sumGstClientPaymentLines,
} from './src/utils/ledgerUtils.ts';
import { sanitizeGstFilingCharges } from './src/utils/gstFilingSanitize.ts';
import {
  decryptPortalPassword,
  encryptPortalPassword,
  isEncryptedPortalPassword,
  isUnsetPortalPassword,
  loadPortalEncryptionKey,
  recordHasPortalPassword,
} from './portalCrypto.ts';
import {
  BACKUP_FILE_SUFFIX,
  ensureBackupKeyFile,
  isRegularBackupFile,
  loadBackupEncryptionKey,
  parseAndValidateLedgerJson,
  restrictKeyFileAccess,
  verifyEncryptedBackupFile,
} from './backupCrypto.ts';
import {
  CUSTOM_FIELDS_FILE_NAME,
  CustomFieldError,
  CustomFieldsNotReadyError,
  CustomFieldsRuntime,
  diffRemoved,
  extractLedgerRefs,
  mutateJsonLedger,
  validateCustomFieldsFileText,
  type ImportApplyOutcome,
  type LedgerMutationContext,
  type RemovedRef,
  type ReplacedRecord,
} from './src/customFields/index.ts';
import { createCustomFieldsRouter } from './src/customFields/httpRoutes.ts';
import {
  CompanionError,
  companionNameFor,
  readVerifiedCompanion,
} from './src/customFields/backupPair.ts';
import {
  performPairedRestore,
  recoverRestoreJournal,
  type RestorePaths,
} from './src/customFields/restoreJournal.ts';
import { sha256Hex } from './src/customFields/removalLifecycle.ts';
import { createPairedLedgerBackup, isBackupArtifactName } from './src/customFields/ledgerBackup.ts';
import { hashSecret, verifySecret } from './authCrypto.ts';
import { validatePasswordPolicy } from './passwordPolicy.ts';
import { createSecurityHeadersMiddleware } from './securityHeaders.ts';
import {
  resolveAuthBackend,
  SESSION_TTL_MS,
  type ResolvedAuthBackend,
} from './src/auth/authBackend.ts';
import {
  clearExpiredLocalResetTokenFile,
  clearLocalResetTokenFile,
  jsonResetTokenPath,
  postgresResetTokenPath,
  writeLocalResetTokenFile,
} from './src/auth/resetTokenDelivery.ts';
import { findOwnerByEmail } from './src/db/authUsers.ts';
import { getPool } from './src/db/pool.ts';
import { assertE2eHasNoDatabase } from './scripts/e2e-db-guard.mjs';
import {
  createPasswordResetChallenge,
  consumePasswordResetChallenge,
  invalidatePasswordResetChallenges,
  PasswordResetStoreError,
} from './src/db/passwordResetStore.ts';
import {
  createPgSession,
  getPgSessionByRawToken,
  revokePgSessionByRawToken,
} from './src/db/sessionStore.ts';
import { normalizeMobileE164, maskMobileE164 } from './src/auth/mobileNormalize.ts';
import {
  getSmsProvider,
  smsRecoveryStatus,
} from './src/auth/smsProvider.ts';
import { consumeOtpSendAllowance } from './src/auth/otpSendLimits.ts';
import {
  clearPendingMobile,
  readPendingMobile,
  writePendingMobile,
} from './src/auth/pendingMobileStore.ts';
import {
  findOwnerByVerifiedMobile,
  getOwnerMobileStatus,
  setVerifiedOwnerMobile,
  DuplicateMobileError,
} from './src/db/ownerMobileStore.ts';
import {
  createOtpChallenge,
  verifyOtpChallenge,
  createRecoveryTicket,
  consumeRecoveryTicket,
  invalidateUnconsumedOtpChallenges,
  getPendingMobileForChallenge,
  OtpStoreError,
  RECOVERY_TICKET_TTL_MS,
} from './src/db/otpChallengeStore.ts';
import { changeOwnerPassword, ChangePasswordError } from './src/db/changePassword.ts';
import { recordAuthAuditEvent } from './src/db/authAuditStore.ts';
import {
  resolveBusinessDataBackend,
  type ResolvedBusinessDataBackend,
} from './src/business/businessDataBackend.ts';
import {
  LedgerConflictError,
  loadLedgerForOrganization,
  loadLedgerSnapshot,
  mutateLedgerForOrganization,
  saveLedgerForOrganization,
} from './src/business/pgLedgerRepository.ts';
import {
  clipField,
  FIELD_LIMITS,
  isPlausibleEmailAddress,
  isValidPanFormat,
  normalizePanInput,
  validateOptionalPhone,
  validateOptionalText,
  validatePanValue,
  validatePaymentDate,
  validateRequiredPhone,
  validateRequiredText,
} from './src/utils/fieldValidation.ts';
import {
  applyGstImportToLedger,
  applyItImportToLedger,
} from './src/import/applyImportToLedger.ts';
import {
  anonymizeGstPreview,
  anonymizeItPreview,
  publicIssues,
} from './src/import/anonymizePreview.ts';
import {
  mappingFingerprint,
  suggestColumnMapping,
  validateMapping,
  type ColumnMapping,
} from './src/import/columnMapping.ts';
import { MAX_IMPORT_FILE_BYTES } from './src/import/excelCells.ts';
import { fieldsForDomain, type ImportDomain } from './src/import/fieldCatalog.ts';
import {
  isSupportedSpreadsheetFilename,
  SPREADSHEET_EXTENSIONS,
} from './src/import/spreadsheetFormats.ts';
import {
  createImportSession,
  deleteImportSession,
  getImportSession,
  markSessionCommitted,
  readSessionBuffer,
  updateImportSession,
  withOrgImportLock,
} from './src/import/importSessionStore.ts';
import {
  canCommit,
  validateGstImport,
  validateItImport,
  type ImportPolicies,
} from './src/import/validateImport.ts';
import { inspectWorkbookBuffer } from './src/import/workbookInspect.ts';
import {
  analyzeWorkbook,
  parseGstSelection,
  parseItSelection,
  type SheetAnalysis,
  type SheetSelection,
} from './src/import/workbookAnalyze.ts';
import {
  actualGstTotals,
  actualItTotals,
  compareTotals,
  expectedGstTotals,
  expectedItTotals,
  snapshotGstProtected,
  verifyGstProtected,
} from './src/import/commitVerify.ts';
import {
  DUPLICATE_CLASSES,
  DUPLICATE_MODES,
  type DuplicateClass,
  type ImportResolution,
} from './src/import/reconcile.ts';
import { parseAssessmentYear } from './src/import/periods.ts';
import {
  prepareDirectGstCompanies,
  prepareDirectItClients,
} from './src/import/directPayload.ts';
import { findGstAliasConflicts, withoutConflictedMonths } from './src/import/gstAliasConflicts.ts';
import {
  buildCustomImportDraft,
  CUSTOM_IMPORT_MAX_COLUMNS,
  detectUnknownAcrossSheets,
  draftPreview,
  isColumnDecision,
  profileColumns,
  type ColumnDecision,
  type CustomImportDraft,
  type CustomImportRow,
} from './src/import/customColumnImport.ts';
import { resolveImportPlan } from './src/import/customColumnPlan.ts';
import {
  evaluateCustomImportChecks,
  gstImportTargets,
  itImportTargets,
} from './src/import/customImportChecks.ts';
import { summarizeImportIssues, type ImportCheckResult, type ImportTarget } from './src/import/customRequiredCheck.ts';
import { maskName } from './src/import/anonymizePreview.ts';
import {
  sortAssessmentYears,
  sortGstMonths,
} from './src/utils/ledgerUtils.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/** Default live application data directory (unchanged behaviour when DATA_DIR unset). */
const DEFAULT_DATA_DIR = path.resolve(__dirname, 'data');

/**
 * Resolve storage directory.
 * - Unset DATA_DIR → DEFAULT_DATA_DIR (./data next to server)
 * - DATA_DIR set → path.resolve(DATA_DIR) (absolute, or relative to process cwd)
 * When E2E_ISOLATION=1, DATA_DIR must resolve to a .../data-e2e directory and must not
 * equal the live default data directory (fail closed — no silent fallback to ./data).
 */
function resolveDataDir(): string {
  const raw = (process.env.DATA_DIR || '').trim();
  const e2eIsolation =
    process.env.E2E_ISOLATION === '1' ||
    String(process.env.E2E_ISOLATION || '').toLowerCase() === 'true';

  if (e2eIsolation) {
    if (!raw) {
      console.error(
        '[security] E2E_ISOLATION=1 requires DATA_DIR to point at an isolated data-e2e directory. Refusing to start.'
      );
      process.exit(1);
    }
    const resolved = path.resolve(raw);
    const base = path.basename(resolved).toLowerCase();
    if (base !== 'data-e2e') {
      console.error(
        `[security] E2E_ISOLATION=1 requires DATA_DIR basename data-e2e (got ${base}). Refusing to start.`
      );
      process.exit(1);
    }
    if (path.resolve(resolved) === path.resolve(DEFAULT_DATA_DIR)) {
      console.error(
        '[security] E2E_ISOLATION=1 refuses to use the live application data directory. Refusing to start.'
      );
      process.exit(1);
    }
    return resolved;
  }

  if (!raw) return DEFAULT_DATA_DIR;
  return path.resolve(raw);
}

const DATA_DIR = resolveDataDir();
const DATA_FILE = path.join(DATA_DIR, 'ledger.json');
const AUTH_FILE = path.join(DATA_DIR, 'auth.json');
/** Lazy — secure recovery dir must not block ordinary login startup. */
function getJsonResetTokenFile(): string {
  return jsonResetTokenPath(DATA_DIR);
}
const PORT = Number(process.env.PORT) || 3000;
/** Local UAT default: loopback only. Override with HOST (never silently defaults to 0.0.0.0). */
const HOST = (process.env.HOST || '127.0.0.1').trim() || '127.0.0.1';

const SESSION_COOKIE = 'tl_session';
const RECOVERY_COOKIE = 'tl_recovery';
const RESET_TOKEN_TTL_MS = 15 * 60 * 1000; // 15 minutes (JSON path; PG store has its own TTL)
const sessions = new Map<string, { email: string; expiresAt: number }>();
/** Set when auth.json exists but cannot be parsed — never auto-overwrite with defaults. */
let authFileCorrupt = false;

/**
 * E2E isolation must never reach PostgreSQL. This runs after dotenv has loaded `.env`,
 * so it also catches a dev DATABASE_URL / AUTH_BACKEND=postgres leaking in from there.
 */
try {
  assertE2eHasNoDatabase(process.env);
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
}

/** Resolved at process start — fail closed for invalid postgres config. */
let AUTH_BACKEND: ResolvedAuthBackend;
try {
  AUTH_BACKEND = resolveAuthBackend();
} catch (err) {
  console.error(
    `[security] ${err instanceof Error ? err.message : String(err)}`
  );
  process.exit(1);
}

/** Business data backend — default JSON; postgres fail-closed (Phase 4). */
let BUSINESS_DATA_BACKEND: ResolvedBusinessDataBackend;
try {
  BUSINESS_DATA_BACKEND = resolveBusinessDataBackend(process.env, AUTH_BACKEND);
} catch (err) {
  console.error(
    `[security] ${err instanceof Error ? err.message : String(err)}`
  );
  process.exit(1);
}

/**
 * Cookie Secure flag (Phase 6 / F-02).
 * COOKIE_SECURE=true|false|auto (default auto).
 * TRUST_PROXY=1 only when behind a known local/private reverse proxy — never blind header trust.
 */
const COOKIE_SECURE_MODE = (process.env.COOKIE_SECURE || 'auto').trim().toLowerCase();
const TRUST_PROXY = process.env.TRUST_PROXY === '1';

function isLoopbackHost(host: string): boolean {
  const h = host.toLowerCase();
  return h === '127.0.0.1' || h === 'localhost' || h === '::1';
}

/** Resolve whether Set-Cookie should include Secure for this response. */
function shouldUseSecureCookie(req?: express.Request): boolean {
  if (COOKIE_SECURE_MODE === 'true') return true;
  if (COOKIE_SECURE_MODE === 'false') return false;
  // auto
  if (process.env.NODE_ENV === 'production') {
    if (TRUST_PROXY && req) {
      // Only honour Express req.secure after trust proxy is limited to loopback/private.
      return Boolean(req.secure);
    }
    // Production without trusted proxy: prefer Secure (HTTPS expected at edge).
    return true;
  }
  // Non-production: Secure only if explicitly requested via true mode (handled above).
  // Isolated HTTP localhost UAT stays Secure=false.
  if (isLoopbackHost(HOST)) return false;
  // Non-loopback non-production: fail closed to Secure when not clearly local HTTP.
  return true;
}

function buildSessionCookieHeader(
  token: string | null,
  maxAge: number,
  secure: boolean
): string {
  const value = token === null ? '' : encodeURIComponent(token);
  let header = `${SESSION_COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}`;
  if (secure) header += '; Secure';
  return header;
}

/** Simple in-memory rate limiter: key → timestamps of recent attempts */
const rateLimitBuckets = new Map<string, number[]>();

type AuthResetState = {
  tokenSalt: string;
  tokenHash: string;
  expiresAt: string;
};

type AuthRecord = {
  email: string;
  passwordSalt: string;
  passwordHash: string;
  recoverySalt: string;
  recoveryHash: string;
  updatedAt: string;
  passwordReset?: AuthResetState | null;
};

function ensureDataDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function authFilePresent(): boolean {
  return fs.existsSync(AUTH_FILE);
}

/**
 * Read existing administrator record. Never creates default credentials.
 * Returns null when missing (bootstrap required) or unreadable/corrupt.
 */
function readAuth(): AuthRecord | null {
  ensureDataDir();
  authFileCorrupt = false;
  if (!fs.existsSync(AUTH_FILE)) {
    return null;
  }
  try {
    const raw = JSON.parse(fs.readFileSync(AUTH_FILE, 'utf-8')) as Partial<AuthRecord>;
    if (
      !raw.email ||
      !raw.passwordSalt ||
      !raw.passwordHash ||
      !raw.recoverySalt ||
      !raw.recoveryHash
    ) {
      authFileCorrupt = true;
      console.warn(
        '[security] auth.json is incomplete. Refusing to overwrite. Restore from data/backups/ or repair manually.'
      );
      return null;
    }
    const record: AuthRecord = {
      email: String(raw.email).trim().toLowerCase(),
      passwordSalt: String(raw.passwordSalt),
      passwordHash: String(raw.passwordHash),
      recoverySalt: String(raw.recoverySalt),
      recoveryHash: String(raw.recoveryHash),
      updatedAt: String(raw.updatedAt || new Date().toISOString()),
      passwordReset: null,
    };
    const pr = raw.passwordReset;
    if (
      pr &&
      typeof pr === 'object' &&
      typeof (pr as AuthResetState).tokenSalt === 'string' &&
      typeof (pr as AuthResetState).tokenHash === 'string' &&
      typeof (pr as AuthResetState).expiresAt === 'string'
    ) {
      record.passwordReset = {
        tokenSalt: String((pr as AuthResetState).tokenSalt),
        tokenHash: String((pr as AuthResetState).tokenHash),
        expiresAt: String((pr as AuthResetState).expiresAt),
      };
    }
    return record;
  } catch {
    authFileCorrupt = true;
    console.warn(
      '[security] auth.json could not be parsed. Refusing to overwrite. Restore from data/backups/.'
    );
    return null;
  }
}

function bootstrapRequired(): boolean {
  return !authFilePresent() && !authFileCorrupt;
}

function writeAuth(auth: AuthRecord): void {
  ensureDataDir();
  const tmp = `${AUTH_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(auth, null, 2), 'utf-8');
  fs.renameSync(tmp, AUTH_FILE);
}

function clearAllSessions(): void {
  sessions.clear();
}

/**
 * Client IP for rate limiting.
 * Honour X-Forwarded-For only when TRUST_PROXY=1 (explicit opt-in).
 * Otherwise use the direct socket address — never blind header trust.
 */
function requestClientIp(req: express.Request): string {
  if (TRUST_PROXY) {
    const forwarded = String(req.headers['x-forwarded-for'] || '')
      .split(',')[0]
      .trim();
    if (forwarded) return forwarded;
    if (req.ip) return req.ip;
  }
  return req.socket.remoteAddress || 'unknown';
}

function clientKey(req: express.Request, action: string): string {
  return `${action}:${requestClientIp(req)}`;
}

/** Login rate limits (env-overridable for isolated E2E window tests). */
const LOGIN_IP_MAX = Math.max(1, Number(process.env.LOGIN_RATE_IP_MAX) || 20);
const LOGIN_ACCOUNT_MAX = Math.max(
  1,
  Number(process.env.LOGIN_RATE_ACCOUNT_MAX) || 10
);
const LOGIN_RATE_WINDOW_MS = Math.max(
  1000,
  Number(process.env.LOGIN_RATE_WINDOW_MS) || 15 * 60 * 1000
);

/** Returns true if allowed; false if rate limited. Records the attempt when allowed. */
function allowRateLimit(
  key: string,
  maxAttempts: number,
  windowMs: number
): boolean {
  const now = Date.now();
  const prev = rateLimitBuckets.get(key) || [];
  const recent = prev.filter((t) => now - t < windowMs);
  if (recent.length >= maxAttempts) {
    rateLimitBuckets.set(key, recent);
    return false;
  }
  recent.push(now);
  rateLimitBuckets.set(key, recent);
  return true;
}

/** Peek without recording — used by login (record only on failed auth). */
function isRateLimited(
  key: string,
  maxAttempts: number,
  windowMs: number
): boolean {
  const now = Date.now();
  const recent = (rateLimitBuckets.get(key) || []).filter(
    (t) => now - t < windowMs
  );
  rateLimitBuckets.set(key, recent);
  return recent.length >= maxAttempts;
}

function recordRateLimitAttempt(key: string, windowMs: number): void {
  const now = Date.now();
  const recent = (rateLimitBuckets.get(key) || []).filter(
    (t) => now - t < windowMs
  );
  recent.push(now);
  rateLimitBuckets.set(key, recent);
}

function clearRateLimitKey(key: string): void {
  rateLimitBuckets.delete(key);
}

function rateLimitRetryAfterSec(key: string, windowMs: number): number {
  const now = Date.now();
  const recent = (rateLimitBuckets.get(key) || []).filter(
    (t) => now - t < windowMs
  );
  if (recent.length === 0) return Math.ceil(windowMs / 1000);
  const oldest = Math.min(...recent);
  return Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
}

function clearResetTokenFile(): void {
  try {
    clearLocalResetTokenFile(getJsonResetTokenFile());
  } catch {
    // ignore
  }
}

function writeResetTokenFile(token: string, expiresAt: Date): void {
  ensureDataDir();
  writeLocalResetTokenFile(getJsonResetTokenFile(), token, expiresAt);
}

function writePostgresResetTokenFile(
  email: string,
  token: string,
  expiresAt: Date
): void {
  ensureDataDir();
  const filePath = postgresResetTokenPath(DATA_DIR, email);
  clearExpiredLocalResetTokenFile(filePath, expiresAt);
  writeLocalResetTokenFile(filePath, token, expiresAt);
}

function clearPostgresResetTokenFile(email: string): void {
  try {
    clearLocalResetTokenFile(postgresResetTokenPath(DATA_DIR, email));
  } catch {
    // ignore path resolution failures during cleanup
  }
}

/** Cookie payload binds owner id to the single-use ticket (no email disclosure). */
function encodeRecoveryCookieValue(userId: string, rawTicket: string): string {
  return `${userId}.${rawTicket}`;
}

function parseRecoveryCookieValue(
  raw: string
): { userId: string; ticket: string } | null {
  const s = String(raw || '').trim();
  const dot = s.indexOf('.');
  if (dot <= 0) return null;
  const userId = s.slice(0, dot);
  const ticket = s.slice(dot + 1);
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      userId
    ) ||
    !ticket
  ) {
    return null;
  }
  return { userId, ticket };
}

function setRecoveryCookie(
  res: express.Response,
  userId: string,
  rawTicket: string,
  req?: express.Request
): void {
  const maxAge = Math.floor(RECOVERY_TICKET_TTL_MS / 1000);
  const secure = shouldUseSecureCookie(req);
  const value = encodeURIComponent(
    encodeRecoveryCookieValue(userId, rawTicket)
  );
  let header = `${RECOVERY_COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}`;
  if (secure) header += '; Secure';
  res.append('Set-Cookie', header);
}

function clearRecoveryCookie(res: express.Response, req?: express.Request): void {
  const secure = shouldUseSecureCookie(req);
  let header = `${RECOVERY_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
  if (secure) header += '; Secure';
  res.append('Set-Cookie', header);
}

function readRecoveryCookieRaw(req: express.Request): string {
  const cookies = parseCookies(req.headers.cookie);
  if (cookies[RECOVERY_COOKIE]) return cookies[RECOVERY_COOKIE];
  // Body fallback for non-browser test clients that cannot set cookies.
  return String(req.body?.recoveryTicket || '').trim();
}

async function resolveDurablePendingMobile(
  pool: ReturnType<typeof getPool>,
  userId: string
): Promise<string | null> {
  const fromDb = await getPendingMobileForChallenge(pool, userId);
  if (fromDb) return fromDb;
  return readPendingMobile(DATA_DIR, userId);
}

const GENERIC_FORGOT_MESSAGE =
  'If an account exists for that email, a password reset token has been issued. Use the Reset password screen with the token from your local out-of-band delivery channel.';
const GENERIC_RESET_ERROR = 'Invalid or expired reset request.';

function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    if (key) out[key] = decodeURIComponent(value);
  }
  return out;
}

function pruneSessions(): void {
  const now = Date.now();
  for (const [token, session] of sessions) {
    if (session.expiresAt <= now) sessions.delete(token);
  }
}

function createSession(email: string): string {
  pruneSessions();
  const token = crypto.randomBytes(32).toString('hex');
  sessions.set(token, { email, expiresAt: Date.now() + SESSION_TTL_MS });
  return token;
}

function destroySession(token: string | null | undefined): void {
  if (token) sessions.delete(token);
}

function readSessionToken(req: express.Request): string | null {
  const cookies = parseCookies(req.headers.cookie);
  if (cookies[SESSION_COOKIE]) return cookies[SESSION_COOKIE];
  const auth = String(req.headers.authorization || '');
  if (auth.toLowerCase().startsWith('bearer ')) {
    const token = auth.slice(7).trim();
    return token || null;
  }
  return null;
}

function getJsonSession(
  req: express.Request
): { email: string; token: string } | null {
  const token = readSessionToken(req);
  if (!token) return null;
  const session = sessions.get(token);
  if (!session) return null;
  if (session.expiresAt <= Date.now()) {
    sessions.delete(token);
    return null;
  }
  return { email: session.email, token };
}

type ResolvedSession = {
  email: string;
  token: string;
  userId?: string;
};

async function resolveSession(
  req: express.Request
): Promise<ResolvedSession | null> {
  const token = readSessionToken(req);
  if (!token) return null;

  if (AUTH_BACKEND.kind === 'postgres') {
    const orgId = AUTH_BACKEND.organizationId!;
    const pool = getPool();
    const pgSession = await getPgSessionByRawToken(pool, orgId, token);
    if (!pgSession) return null;
    return {
      email: pgSession.email,
      token,
      userId: pgSession.userId,
    };
  }

  const jsonSession = getJsonSession(req);
  return jsonSession;
}

/** Sync JSON-only helper retained for call sites that only run under json backend. */
function getSession(
  req: express.Request
): { email: string; token: string } | null {
  return getJsonSession(req);
}

function setSessionCookie(
  res: express.Response,
  token: string,
  req?: express.Request
): void {
  const maxAge = Math.floor(SESSION_TTL_MS / 1000);
  const secure = shouldUseSecureCookie(req);
  res.setHeader('Set-Cookie', buildSessionCookieHeader(token, maxAge, secure));
}

function clearSessionCookie(res: express.Response, req?: express.Request): void {
  const secure = shouldUseSecureCookie(req);
  res.setHeader('Set-Cookie', buildSessionCookieHeader(null, 0, secure));
}

async function requireAuth(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction
): Promise<void> {
  try {
    const session = await resolveSession(req);
    if (!session) {
      res.status(401).json({ error: 'Unauthorized. Please log in.' });
      return;
    }
    // Preserve separate owner identity for audit and authenticated mutations.
    res.locals.authSession = session;
    next();
  } catch (err) {
    next(err);
  }
}

/** Read the authenticated owner attached by requireAuth (for future mutation audits). */
export function getAuthSessionFromLocals(
  res: express.Response
): ResolvedSession | null {
  const s = res.locals?.authSession as ResolvedSession | undefined;
  return s || null;
}

/** Shared AY / GST month ordering — single implementation in ledgerUtils. */
const sortYears = sortAssessmentYears;
const sortMonths = sortGstMonths;

const BASELINE_ASSESSMENT_YEARS = [
  'AY 2019-20',
  'AY 2020-21',
  'AY 2021-22',
  'AY 2022-23',
  'AY 2023-24',
  'AY 2024-25',
  'AY 2025-26',
  'AY 2026-27',
];

const BASELINE_GST_MONTHS = [
  'Apr 2026',
  'May 2026',
  'Jun 2026',
  'Jul 2026',
  'Aug 2026',
  'Sep 2026',
  'Oct 2026',
  'Nov 2026',
  'Dec 2026',
  'Jan 2027',
  'Feb 2027',
  'Mar 2027',
];



/** Empty ledger for fresh installs — no demo clients, filings, or portal passwords. */
function createInitialLedger(): LedgerState {
  return {
    assessmentYears: [...BASELINE_ASSESSMENT_YEARS],
    clients: [],
    gstMonths: [...BASELINE_GST_MONTHS],
    gstClients: [],
    othersWorks: [],
    expenses: [],
  };
}

function sanitizeExpenseParticulars(value: unknown): string | null {
  const raw = String(value || '').trim().replace(/\s+/g, ' ');
  if (!raw || raw.length > 200) return null;
  return raw;
}

function sanitizeExpenseReason(value: unknown): string | null {
  const raw = String(value || '').trim();
  if (!raw || raw.length > 2000) return null;
  return raw;
}

function sanitizeExpenseAmount(value: unknown): number | null {
  const n = typeof value === 'number' ? value : Number(String(value ?? '').trim());
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.round(n * 100) / 100;
}

function sanitizeExpenseRecord(
  input: Partial<ExpenseRecord> & { id?: string },
  existing?: ExpenseRecord,
  actorEmail?: string
): ExpenseRecord {
  const particulars =
    sanitizeExpenseParticulars(input.particulars) ||
    sanitizeExpenseParticulars(existing?.particulars) ||
    null;
  if (!particulars) {
    throw new BusinessRouteError(400, 'Enter particulars (max 200 characters).');
  }
  const reason =
    sanitizeExpenseReason(input.reason) ||
    sanitizeExpenseReason(existing?.reason) ||
    null;
  if (!reason) {
    throw new BusinessRouteError(400, 'Enter a reason (max 2000 characters).');
  }
  const dateRaw = String(input.date ?? existing?.date ?? '').trim();
  if (!isValidExpenseDate(dateRaw)) {
    throw new BusinessRouteError(400, 'Enter a valid date (YYYY-MM-DD).');
  }
  const amount =
    input.amount !== undefined
      ? sanitizeExpenseAmount(input.amount)
      : existing
        ? sanitizeExpenseAmount(existing.amount)
        : null;
  if (amount == null) {
    throw new BusinessRouteError(400, 'Amount must be a positive number.');
  }
  const now = new Date().toISOString();
  const actor = String(actorEmail || '').trim().toLowerCase();
  const record: ExpenseRecord = {
    id: existing?.id || input.id || `exp-${crypto.randomUUID().slice(0, 8)}`,
    particulars,
    date: dateRaw,
    amount,
    reason,
    createdAt: existing?.createdAt || now,
    updatedAt: now,
  };
  if (existing?.createdByEmail) {
    record.createdByEmail = existing.createdByEmail;
  } else if (actor) {
    record.createdByEmail = actor;
  }
  if (actor) {
    record.updatedByEmail = actor;
  } else if (existing?.updatedByEmail) {
    record.updatedByEmail = existing.updatedByEmail;
  }
  return record;
}

function normalizeExpenses(raw: unknown): ExpenseRecord[] {
  if (!Array.isArray(raw)) return [];
  const out: ExpenseRecord[] = [];
  for (const row of raw) {
    if (!row || typeof row !== 'object') continue;
    const rec = row as Partial<ExpenseRecord>;
    const id = String(rec.id || '').trim();
    const particulars = sanitizeExpenseParticulars(rec.particulars);
    const reason = sanitizeExpenseReason(rec.reason);
    const date = String(rec.date || '').trim();
    const amount = sanitizeExpenseAmount(rec.amount);
    if (!id || !particulars || !reason || !isValidExpenseDate(date) || amount == null) {
      continue;
    }
    const entry: ExpenseRecord = {
      id,
      particulars,
      date,
      amount,
      reason,
      createdAt: String(rec.createdAt || rec.updatedAt || '1970-01-01T00:00:00.000Z'),
      updatedAt: String(rec.updatedAt || rec.createdAt || '1970-01-01T00:00:00.000Z'),
    };
    const createdBy = String(rec.createdByEmail || '').trim();
    const updatedBy = String(rec.updatedByEmail || '').trim();
    if (createdBy) entry.createdByEmail = createdBy;
    if (updatedBy) entry.updatedByEmail = updatedBy;
    out.push(entry);
  }
  return out;
}

function sanitizeOthersWorkParticular(value: unknown): OthersWorkParticular | null {
  const raw = String(value || '').trim().replace(/\s+/g, ' ');
  if (!raw || raw.length > 120) return null;
  return raw;
}

function sanitizeOthersWorkRecord(
  input: Partial<OthersWorkRecord> & { id?: string },
  existing?: OthersWorkRecord
): OthersWorkRecord {
  const particular =
    sanitizeOthersWorkParticular(input.particular) ||
    sanitizeOthersWorkParticular(existing?.particular) ||
    null;
  if (!particular) {
    throw new BusinessRouteError(400, 'Enter a particular (max 120 characters).');
  }
  const phone = String(input.phone ?? existing?.phone ?? '').trim();
  const email = String(input.email ?? existing?.email ?? '').trim().toLowerCase();
  if (email && !isPlausibleEmailAddress(email)) {
    throw new BusinessRouteError(400, 'Enter a valid email address.');
  }
  const date = String(input.date ?? existing?.date ?? '').trim();
  const time = String(input.time ?? existing?.time ?? '').trim();
  const paymentPaid = Math.max(
    0,
    Number(input.paymentPaid ?? existing?.paymentPaid ?? 0) || 0
  );
  const pending = Math.max(
    0,
    Number(input.pending ?? existing?.pending ?? 0) || 0
  );
  const now = new Date().toISOString();
  return {
    id: existing?.id || input.id || `ow-${crypto.randomUUID().slice(0, 8)}`,
    particular,
    phone,
    email,
    date,
    time,
    paymentPaid,
    pending,
    createdAt: existing?.createdAt || now,
    updatedAt: now,
  };
}

const LEGACY_OTHERS_WORK_CREATED_AT = '1970-01-01T00:00:00.000Z';

function normalizeOthersWorks(raw: unknown): OthersWorkRecord[] {
  if (!Array.isArray(raw)) return [];
  const out: OthersWorkRecord[] = [];
  for (const row of raw) {
    if (!row || typeof row !== 'object') continue;
    const rec = row as Partial<OthersWorkRecord>;
    const particular = sanitizeOthersWorkParticular(rec.particular);
    const id = String(rec.id || '').trim();
    if (!particular || !id) continue;
    out.push({
      id,
      particular,
      phone: String(rec.phone || '').trim(),
      email: String(rec.email || '').trim().toLowerCase(),
      date: String(rec.date || '').trim(),
      time: String(rec.time || '').trim(),
      paymentPaid: Math.max(0, Number(rec.paymentPaid) || 0),
      pending: Math.max(0, Number(rec.pending) || 0),
      // Legacy rows may lack createdAt. Never use "now": the value is the
      // custom-field instance witness and must be identical on every load.
      createdAt: String(rec.createdAt || rec.updatedAt || LEGACY_OTHERS_WORK_CREATED_AT),
      updatedAt: String(rec.updatedAt || rec.createdAt || LEGACY_OTHERS_WORK_CREATED_AT),
    });
  }
  return out;
}

function readLedger(): LedgerState {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(DATA_FILE)) {
    const initial = createInitialLedger();
    migratePortalPasswordsInState(initial);
    writeLedger(initial);
    return initial;
  }
  try {
    const raw = fs.readFileSync(DATA_FILE, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<LedgerState>;
    const allYears = new Set<string>([
      ...BASELINE_ASSESSMENT_YEARS,
      ...(parsed.assessmentYears || []),
    ]);
    for (const c of parsed.clients || []) {
      for (const y of Object.keys(c.filings || {})) {
        allYears.add(y);
      }
    }

    const needsGstSeed = parsed.gstClients === undefined;
    const gstClients = Array.isArray(parsed.gstClients) ? parsed.gstClients : [];

    const allMonths = new Set<string>([
      ...BASELINE_GST_MONTHS,
      ...(parsed.gstMonths || []),
    ]);
    for (const gc of gstClients) {
      for (const m of Object.keys(gc.filings || {})) {
        allMonths.add(m);
      }
    }

    const normalizedGstClients: GstClientRecord[] = gstClients.map((gc) => ({
      ...gc,
      phone: String((gc as GstClientRecord).phone || ''),
    }));

    const state: LedgerState = {
      assessmentYears: sortYears([...allYears]),
      clients: Array.isArray(parsed.clients) ? parsed.clients : [],
      gstMonths: sortMonths([...allMonths]),
      gstClients: normalizedGstClients,
      othersWorks: normalizeOthersWorks(parsed.othersWorks),
      expenses: normalizeExpenses(parsed.expenses),
    };

    const migrateStats = migratePortalPasswordsInState(state);
    if (needsGstSeed || migrateStats.changed) {
      if (migrateStats.changed) {
        migrateStats.backupFile = backupLedgerFile('pre-portal-encrypt');
        console.info(
          `[security] Portal password migration: IT ${migrateStats.clientsMigrated}/${migrateStats.clientsTotal}, GST ${migrateStats.gstMigrated}/${migrateStats.gstTotal}, unset cleared ${migrateStats.skippedUnset}, backup=${migrateStats.backupFile}`
        );
      }
      writeLedger(state);
    }
    return state;
  } catch {
    const initial = createInitialLedger();
    migratePortalPasswordsInState(initial);
    writeLedger(initial);
    return initial;
  }
}

// ---------------------------------------------------------------------------
// Custom fields storage foundation (Phase 1): runtime, restore paths, recovery.
// Values are informational only and never feed financial calculations.
// ---------------------------------------------------------------------------
let customFieldsRuntime: CustomFieldsRuntime | null = null;

function restorePathsFor(dir: string, ledgerPath: string): RestorePaths {
  return {
    ledgerPath,
    storePath: path.join(dir, CUSTOM_FIELDS_FILE_NAME),
    journalPath: path.join(dir, 'restore-journal.json'),
  };
}

/** Strict read-only snapshot for recovery — never creates or rewrites ledger.json. */
async function readLedgerSnapshotForCustomFields(): Promise<{
  hash: string;
  index: ReturnType<typeof extractLedgerRefs>;
  ledger?: LedgerState;
} | null> {
  try {
    if (BUSINESS_DATA_BACKEND.kind === 'postgres') {
      const orgId = BUSINESS_DATA_BACKEND.organizationId;
      if (!orgId) return null;
      const ledger = await loadLedgerForOrganization(getPool(), orgId);
      return { hash: '', index: extractLedgerRefs(ledger), ledger };
    }
    if (!fs.existsSync(DATA_FILE)) return null;
    const text = fs.readFileSync(DATA_FILE, 'utf-8');
    const parsed = JSON.parse(text) as LedgerState;
    return { hash: sha256Hex(text), index: extractLedgerRefs(parsed), ledger: parsed };
  } catch {
    return null;
  }
}

function getCustomFieldsRuntime(): CustomFieldsRuntime {
  if (!customFieldsRuntime) {
    const isPg = BUSINESS_DATA_BACKEND.kind === 'postgres';
    customFieldsRuntime = new CustomFieldsRuntime({
      backend: isPg ? 'postgres' : 'json',
      dataDir: DATA_DIR,
      ...(isPg
        ? { pool: getPool(), organizationId: BUSINESS_DATA_BACKEND.organizationId }
        : {}),
      readLedgerSnapshot: readLedgerSnapshotForCustomFields,
    });
  }
  return customFieldsRuntime;
}

/** Default key file lives beside ledger — never inside backups/. */
function defaultBackupKeyFilePath(): string {
  return path.join(DATA_DIR, 'BACKUP_ENCRYPTION_KEY');
}

function requireBackupEncryptionKey(): Buffer {
  // Prefer env / explicit file; for E2E isolation only, ensure key file under DATA_DIR.
  let status = loadBackupEncryptionKey({
    keyFilePath: process.env.BACKUP_ENCRYPTION_KEY_FILE || defaultBackupKeyFilePath(),
  });
  if (!status.ok && process.env.E2E_ISOLATION === '1') {
    ensureBackupKeyFile(defaultBackupKeyFilePath());
    status = loadBackupEncryptionKey({
      keyFilePath: defaultBackupKeyFilePath(),
    });
  }
  if (!status.ok) {
    throw new Error(
      'BACKUP_ENCRYPTION_KEY is missing or invalid. Cannot create encrypted backups (no plaintext fallback).'
    );
  }
  if (status.source === 'file') {
    restrictKeyFileAccess(
      process.env.BACKUP_ENCRYPTION_KEY_FILE || defaultBackupKeyFilePath()
    );
  }
  return status.key;
}

/**
 * Create an AES-256-GCM encrypted ledger backup under DATA_DIR/backups.
 * Never writes plaintext ledger JSON into the backups directory.
 */
/**
 * JSON-backend pre-mutation backup. Skipped for postgres business data
 * (DB transaction / revision locking is the safety net; JSON .enc backups N/A).
 */
function maybeBackupLedgerFile(label = ''): string {
  if (BUSINESS_DATA_BACKEND.kind === 'postgres') return '';
  return backupLedgerFile(label);
}

/**
 * Callers must hold the ledger lock (every mutation does; restore does) so the
 * ledger and its custom-fields companion are read as ONE consistent state.
 */
function backupLedgerFile(label = ''): string {
  const key = requireBackupEncryptionKey();
  return createPairedLedgerBackup({
    backupDir: path.join(DATA_DIR, 'backups'),
    ledgerPath: DATA_FILE,
    storeFilePath: path.join(DATA_DIR, CUSTOM_FIELDS_FILE_NAME),
    key,
    label,
    ledgerFallbackText: () => {
      const initial = createInitialLedger();
      migratePortalPasswordsInState(initial);
      return JSON.stringify(initial, null, 2);
    },
    companion: BUSINESS_DATA_BACKEND.kind !== 'postgres',
  }).backupFile;
}

/**
 * Restore an encrypted backup into targetLedgerPath after verification.
 * Never overwrites target until decrypt + JSON shape validation succeed.
 * Creates an encrypted pre-restore backup of the current target when present.
 * Does not delete existing backup artifacts.
 */
/** Restore refused for a reason the caller can act on (mapped to HTTP 409). */
class RestoreRefusedError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'RestoreRefusedError';
    this.code = code;
  }
}

async function restoreEncryptedLedgerBackup(options: {
  backupFileName: string;
  targetLedgerPath: string;
  /** Allow restoring a backup that has no custom-fields companion (custom data is emptied). */
  confirmEmptyCustomFields?: boolean;
}): Promise<{ ok: true; preRestoreBackup: string | null; clients: number }> {
  const key = requireBackupEncryptionKey();
  const backupDir = path.join(DATA_DIR, 'backups');
  const base = path.basename(options.backupFileName);
  if (base !== options.backupFileName || !isBackupArtifactName(base)) {
    throw new Error('Invalid backup file name.');
  }
  if (!base.endsWith(BACKUP_FILE_SUFFIX)) {
    throw new Error('Only encrypted .json.enc backups can be restored via this path.');
  }
  const backupPath = path.join(backupDir, base);
  // Resolve and ensure path stays under backupDir (before any read)
  const resolvedBackup = path.resolve(backupPath);
  if (!resolvedBackup.startsWith(path.resolve(backupDir) + path.sep)) {
    throw new Error('Backup path escapes backups directory.');
  }
  // Single path read + decrypt + shape check (lstat inside verify). Do not re-read path.
  // Windows TOCTOU between lstat and read is NOT eliminated by this refactor.
  const verified = verifyEncryptedBackupFile(resolvedBackup, key);
  const decryptedUtf8 = verified.plaintextUtf8;

  let preRestoreBackup: string | null = null;
  const target = path.resolve(options.targetLedgerPath);
  // Safety: refuse restore into live ./data when E2E isolation is on
  const liveLedger = path.resolve(path.join(DEFAULT_DATA_DIR, 'ledger.json'));
  if (process.env.E2E_ISOLATION === '1' && target === liveLedger) {
    throw new Error('Refusing to restore into live data/ under E2E isolation.');
  }

  // Paired custom-fields companion: verify BEFORE touching any live file.
  let storeText: string | null = null;
  try {
    const companion = readVerifiedCompanion(
      backupDir,
      base,
      decryptedUtf8,
      key,
      (p) => (isRegularBackupFile(p) ? fs.readFileSync(p) : null)
    );
    storeText = companion.storeText;
  } catch (err) {
    if (err instanceof CompanionError && err.code === 'MISSING') {
      if (!options.confirmEmptyCustomFields) {
        throw new RestoreRefusedError(
          'CUSTOM_FIELDS_COMPANION_MISSING',
          'This backup has no custom-fields companion. Restoring it will leave custom fields empty (the current custom fields are kept in a pre-restore copy). Confirm with confirmEmptyCustomFields: true to proceed.'
        );
      }
    } else if (err instanceof CompanionError) {
      throw new RestoreRefusedError('CUSTOM_FIELDS_COMPANION_INVALID', err.message);
    } else {
      throw err;
    }
  }
  if (storeText !== null) validateCustomFieldsFileText(storeText);

  const runtime = getCustomFieldsRuntime();
  const paths: RestorePaths = restorePathsFor(path.dirname(target), target);

  runtime.beginRestore();
  let failedHard = false;
  try {
    if (fs.existsSync(target)) {
      // Preserve recoverable copy of current ledger + custom fields before replace
      preRestoreBackup = backupLedgerFile('pre-restore');
    }
    const run = () =>
      performPairedRestore({
        paths,
        ledgerText: decryptedUtf8,
        storeText,
        validateLedger: (t) => {
          parseAndValidateLedgerJson(t);
        },
        validateStore: (t) => validateCustomFieldsFileText(t),
      });
    const js = runtime.jsonStorage;
    try {
      // Hold the custom-fields lock so no writer races the file replacement.
      if (js) await js.runExclusive(run);
      else await run();
    } catch (err) {
      // Roll the journal forward if the failure happened after it was written.
      const rec = await recoverRestoreJournal(paths);
      if (rec.status === 'failed') {
        failedHard = true;
        runtime.failHard(rec.reason);
        throw err;
      }
      if (rec.status === 'none') throw err;
      // 'completed' → recovery finished the restore; treat as success.
    }
  } finally {
    if (!failedHard) await runtime.endRestore();
  }

  return {
    ok: true,
    preRestoreBackup,
    clients: Array.isArray(verified.ledger.clients)
      ? verified.ledger.clients.length
      : 0,
  };
}

function stripPublicSecrets<T extends ClientRecord | GstClientRecord>(
  record: T
): Omit<T, 'password' | 'passwordEnc'> & { hasPortalPassword: boolean } {
  const { password: _p, passwordEnc: _e, ...rest } = record as T & {
    password?: string;
    passwordEnc?: string;
  };
  return {
    ...(rest as Omit<T, 'password' | 'passwordEnc'>),
    hasPortalPassword: recordHasPortalPassword(record),
  };
}

function sanitizeLedgerForClient(state: LedgerState): LedgerState {
  return {
    assessmentYears: state.assessmentYears,
    clients: state.clients.map((c) => stripPublicSecrets(c) as ClientRecord),
    gstMonths: state.gstMonths,
    gstClients: state.gstClients.map((c) => stripPublicSecrets(c) as GstClientRecord),
    othersWorks: Array.isArray(state.othersWorks) ? state.othersWorks : [],
    expenses: Array.isArray(state.expenses) ? state.expenses : [],
  };
}

function persistPasswordFields(
  plaintext: string | undefined,
  existing: { password?: string; passwordEnc?: string },
  opts: { required: boolean }
): { passwordEnc?: string } {
  const keyStatus = loadPortalEncryptionKey();
  const incoming =
    plaintext !== undefined ? String(plaintext).trim() : undefined;

  if (incoming !== undefined && incoming.length > 0 && !isUnsetPortalPassword(incoming)) {
    if (!keyStatus.ok) {
      throw new Error(
        'PORTAL_PASSWORD_ENCRYPTION_KEY is missing or invalid. Cannot store portal passwords.'
      );
    }
    return { passwordEnc: encryptPortalPassword(incoming, keyStatus.key) };
  }

  if (existing.passwordEnc && isEncryptedPortalPassword(existing.passwordEnc)) {
    return { passwordEnc: existing.passwordEnc };
  }

  if (existing.password && !isUnsetPortalPassword(existing.password)) {
    if (isEncryptedPortalPassword(existing.password)) {
      return { passwordEnc: existing.password };
    }
    if (!keyStatus.ok) {
      throw new Error(
        'PORTAL_PASSWORD_ENCRYPTION_KEY is missing or invalid. Cannot migrate portal passwords.'
      );
    }
    return { passwordEnc: encryptPortalPassword(existing.password, keyStatus.key) };
  }

  if (opts.required) {
    throw new Error('Portal password is required.');
  }
  return {};
}

function resolvePortalPasswordPlaintext(record: {
  password?: string;
  passwordEnc?: string;
}): string | null {
  const keyStatus = loadPortalEncryptionKey();
  if (record.passwordEnc && isEncryptedPortalPassword(record.passwordEnc)) {
    if (!keyStatus.ok) {
      throw new Error(
        'PORTAL_PASSWORD_ENCRYPTION_KEY is missing or invalid. Cannot decrypt portal passwords.'
      );
    }
    return decryptPortalPassword(record.passwordEnc, keyStatus.key);
  }
  if (record.password && isEncryptedPortalPassword(record.password)) {
    if (!keyStatus.ok) {
      throw new Error(
        'PORTAL_PASSWORD_ENCRYPTION_KEY is missing or invalid. Cannot decrypt portal passwords.'
      );
    }
    return decryptPortalPassword(record.password, keyStatus.key);
  }
  if (record.password && !isUnsetPortalPassword(record.password)) {
    return record.password;
  }
  return null;
}

type PortalMigrateStats = {
  clientsTotal: number;
  gstTotal: number;
  clientsMigrated: number;
  gstMigrated: number;
  skippedUnset: number;
  backupFile: string | null;
  changed: boolean;
};

function migratePortalPasswordsInState(state: LedgerState): PortalMigrateStats {
  const keyStatus = loadPortalEncryptionKey();
  const stats: PortalMigrateStats = {
    clientsTotal: state.clients.length,
    gstTotal: state.gstClients.length,
    clientsMigrated: 0,
    gstMigrated: 0,
    skippedUnset: 0,
    backupFile: null,
    changed: false,
  };

  if (!keyStatus.ok) {
    console.warn(
      '[security] PORTAL_PASSWORD_ENCRYPTION_KEY missing/invalid — portal password migration deferred; credentials left unchanged on disk.'
    );
    return stats;
  }

  const migrateOne = <T extends ClientRecord | GstClientRecord>(rec: T): T => {
    const next = { ...rec } as T & { password?: string; passwordEnc?: string };
    delete (next as { hasPortalPassword?: boolean }).hasPortalPassword;

    if (next.passwordEnc && isEncryptedPortalPassword(next.passwordEnc)) {
      if ('password' in next) delete next.password;
      return next;
    }

    if (next.password && isEncryptedPortalPassword(next.password)) {
      next.passwordEnc = next.password;
      delete next.password;
      stats.changed = true;
      return next;
    }

    if (!next.password || isUnsetPortalPassword(next.password)) {
      stats.skippedUnset += 1;
      if ('password' in next) delete next.password;
      if ('passwordEnc' in next) delete next.passwordEnc;
      if (rec.password && isUnsetPortalPassword(rec.password)) {
        stats.changed = true;
      }
      return next;
    }

    next.passwordEnc = encryptPortalPassword(next.password, keyStatus.key);
    delete next.password;
    stats.changed = true;
    return next;
  };

  state.clients = state.clients.map((c) => {
    const before = c.passwordEnc || c.password;
    const after = migrateOne(c);
    if (
      after.passwordEnc &&
      after.passwordEnc !== before &&
      isEncryptedPortalPassword(after.passwordEnc)
    ) {
      stats.clientsMigrated += 1;
    }
    return after;
  });

  state.gstClients = state.gstClients.map((c) => {
    const before = c.passwordEnc || c.password;
    const after = migrateOne(c);
    if (
      after.passwordEnc &&
      after.passwordEnc !== before &&
      isEncryptedPortalPassword(after.passwordEnc)
    ) {
      stats.gstMigrated += 1;
    }
    return after;
  });

  return stats;
}

/** Normalize ledger for persistence (JSON file or PostgreSQL). */
function normalizeLedgerForPersist(state: LedgerState): LedgerState {
  const allYears = new Set<string>(state.assessmentYears || []);
  for (const c of state.clients) {
    for (const y of Object.keys(c.filings || {})) {
      allYears.add(y);
    }
  }

  const allMonths = new Set<string>(state.gstMonths || []);
  for (const gc of state.gstClients || []) {
    for (const m of Object.keys(gc.filings || {})) {
      allMonths.add(m);
    }
  }

  const persistClient = (c: ClientRecord): ClientRecord => {
    const next: ClientRecord = { ...c };
    delete next.hasPortalPassword;
    if (next.passwordEnc && isEncryptedPortalPassword(next.passwordEnc)) {
      delete next.password;
    }
    return next;
  };
  const persistGst = (c: GstClientRecord): GstClientRecord => {
    const next: GstClientRecord = { ...c };
    delete next.hasPortalPassword;
    if (next.passwordEnc && isEncryptedPortalPassword(next.passwordEnc)) {
      delete next.password;
    }
    return next;
  };

  return {
    assessmentYears: sortYears([...allYears]),
    clients: state.clients.map(persistClient),
    gstMonths: sortMonths([...allMonths]),
    gstClients: (state.gstClients || []).map(persistGst),
    othersWorks: Array.isArray(state.othersWorks) ? state.othersWorks : [],
    expenses: Array.isArray(state.expenses) ? state.expenses : [],
  };
}

function writeLedger(state: LedgerState): LedgerState {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  const normalized = normalizeLedgerForPersist(state);
  const tmpFile = `${DATA_FILE}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(normalized, null, 2), 'utf-8');
  fs.renameSync(tmpFile, DATA_FILE);
  // Return sanitized view for API callers; disk keeps ciphertext only.
  return sanitizeLedgerForClient(normalized);
}

/**
 * Load shared business ledger for the active backend.
 * Postgres path is always scoped to AUTH_ORGANIZATION_ID (never a browser-supplied org).
 */
async function loadBusinessLedger(): Promise<LedgerState> {
  if (BUSINESS_DATA_BACKEND.kind === 'postgres') {
    const orgId = BUSINESS_DATA_BACKEND.organizationId;
    if (!orgId) {
      throw new Error('PostgreSQL business data requires AUTH_ORGANIZATION_ID.');
    }
    return loadLedgerForOrganization(getPool(), orgId);
  }
  return readLedger();
}

/**
 * Persist shared business ledger. Does not fall back to JSON on PostgreSQL errors.
 * Prefer mutateBusinessLedger for RMW routes (optimistic concurrency + retry).
 */
async function saveBusinessLedger(
  state: LedgerState,
  expectedRevision?: string
): Promise<LedgerState> {
  if (BUSINESS_DATA_BACKEND.kind === 'postgres') {
    const orgId = BUSINESS_DATA_BACKEND.organizationId;
    if (!orgId) {
      throw new Error('PostgreSQL business data requires AUTH_ORGANIZATION_ID.');
    }
    const normalized = normalizeLedgerForPersist(state);
    let revision = expectedRevision;
    if (revision === undefined) {
      const snap = await loadLedgerSnapshot(getPool(), orgId);
      revision = snap.revision;
    }
    await saveLedgerForOrganization(getPool(), orgId, normalized, {
      expectedRevision: revision,
    });
    return sanitizeLedgerForClient(normalized);
  }
  return writeLedger(state);
}

/** Early-exit control for mutateBusinessLedger callbacks (maps to HTTP status). */
class BusinessRouteError extends Error {
  status: number;
  payload: Record<string, unknown>;
  constructor(
    status: number,
    error: string,
    payload: Record<string, unknown> = {}
  ) {
    super(error);
    this.name = 'BusinessRouteError';
    this.status = status;
    this.payload = { error, ...payload };
  }
}

/**
 * Read-modify-write with conflict retry (postgres). JSON path remains a single RMW.
 * Mutator always receives a fresh clone so concurrent independent edits can both land.
 */
async function mutateBusinessLedger(
  mutator: (state: LedgerState, ctx: LedgerMutationContext) => LedgerState | Promise<LedgerState>
): Promise<LedgerState> {
  return (await mutateBusinessLedgerEx(mutator)).saved;
}

/** Smart-import custom values that must commit together with the ledger change. */
interface CustomImportRequestInput {
  draft: CustomImportDraft;
  /** Read AFTER the mutator ran (the mutator fills it). */
  keptFilings: Set<string>;
}

type CustomApplyOutcome =
  | ({ applied: true } & Omit<Extract<ImportApplyOutcome, { applied: true }>, 'applied'>)
  | Extract<ImportApplyOutcome, { applied: false }>;

/**
 * Same as `mutateBusinessLedger`, optionally committing smart-import custom values with the
 * ledger change:
 *  - JSON: durable journal entry first, ledger write, then ONE atomic store write applies the
 *    values and deletes the entry; a crash in between is resolved by recovery (roll back / forward).
 *  - PostgreSQL: the values are written inside the ledger transaction (all-or-nothing).
 * The JSON path runs under the ledger lock so backups / restore / other mutations can never
 * observe (or interleave with) the middle of the protocol.
 */
async function mutateBusinessLedgerEx(
  mutator: (state: LedgerState, ctx: LedgerMutationContext) => LedgerState | Promise<LedgerState>,
  opts: { customImport?: CustomImportRequestInput } = {}
): Promise<{ saved: LedgerState; custom?: CustomApplyOutcome }> {
  const cf = getCustomFieldsRuntime();
  if (BUSINESS_DATA_BACKEND.kind === 'postgres') {
    const orgId = BUSINESS_DATA_BACKEND.organizationId;
    if (!orgId) {
      throw new Error('PostgreSQL business data requires AUTH_ORGANIZATION_ID.');
    }
    // Recomputed on every optimistic-concurrency attempt (the mutator re-runs).
    let removed: RemovedRef[] = [];
    let pgPlan: ReturnType<typeof resolveImportPlan> | null = null;
    let pgLedger: LedgerState | null = null;
    let pgApplied: Awaited<ReturnType<CustomFieldsRuntime['pgApplyImport']>> | null = null;
    const snap = await mutateLedgerForOrganization(
      getPool(),
      orgId,
      async (draft) => {
        const before = extractLedgerRefs(draft);
        const replaced: ReplacedRecord[] = [];
        const normalized = normalizeLedgerForPersist(
          await mutator(draft, { replaced: (ref) => void replaced.push({ ...ref }) })
        );
        removed = diffRemoved(before, extractLedgerRefs(normalized), replaced);
        cf.assertRemovalAllowed(removed); // fail before writing anything
        pgLedger = normalized;
        pgPlan = opts.customImport
          ? resolveImportPlan({
              draft: opts.customImport.draft,
              saved: normalized,
              keptFilings: opts.customImport.keptFilings,
            })
          : null;
        return normalized;
      },
      {
        // Custom-field generation bump AND import values commit atomically with the ledger save.
        inTransaction: async (client) => {
          const hook = cf.pgRemovalHook(removed);
          if (hook) await hook(client);
          if (pgPlan && pgLedger) {
            pgApplied = await cf.pgApplyImport(client, pgPlan.plan, pgLedger);
          }
        },
      }
    );
    const plan = pgPlan as ReturnType<typeof resolveImportPlan> | null;
    const applied = pgApplied as Awaited<ReturnType<CustomFieldsRuntime['pgApplyImport']>> | null;
    return {
      saved: sanitizeLedgerForClient(snap.ledger),
      ...(plan && applied
        ? {
            custom: {
              applied: true as const,
              definitionsCreated: applied.definitionsCreated,
              recordsWritten: applied.recordsWritten,
              valuesWritten: applied.valuesWritten,
              skipped: plan.skipped,
            },
          }
        : {}),
    };
  }
  const out = await mutateJsonLedger<LedgerState>({
    runtime: cf,
    readLedger: readLedger,
    readCurrentText: () => (fs.existsSync(DATA_FILE) ? fs.readFileSync(DATA_FILE, 'utf-8') : ''),
    normalize: normalizeLedgerForPersist,
    mutator,
    write: (next) => writeLedger(next),
    ...(opts.customImport
      ? {
          customImport: {
            draft: opts.customImport.draft,
            // Lazily evaluated: the mutator fills it before the journal entry is written.
            get keptFilings() {
              return opts.customImport!.keptFilings;
            },
          },
        }
      : {}),
  });
  return { saved: out.ledger, ...(out.custom ? { custom: out.custom as CustomApplyOutcome } : {}) };
}

function sanitizeFiling(year: string, input: Partial<FilingRecord>): FilingRecord {
  const fees = Math.max(0, Number(input.fees) || 0);
  const received = Math.max(0, Number(input.received) || 0);
  // Always recompute — never trust client-supplied balance (mirrors GST total).
  const balance = Math.max(0, fees - received);
  const mobile = String(input.mobile || '').trim().slice(0, 40);
  const reference = String(input.reference || '').trim().slice(0, FIELD_LIMITS.referenceNumber);
  const companyName = String(input.companyName || '').trim().slice(0, FIELD_LIMITS.remark);
  return {
    assessmentYear: year.trim(),
    filingDate: String(input.filingDate || '').trim(),
    fees,
    received,
    balance,
    paymentType: String(input.paymentType || '').trim(),
    paymentReceiveDate: String(input.paymentReceiveDate || '').trim(),
    ...(mobile ? { mobile } : {}),
    ...(reference ? { reference } : {}),
    ...(companyName ? { companyName } : {}),
  };
}

const SUPPORTED_PAYMENT_MODES = PAYMENT_TYPES as readonly string[];

function sanitizeGstPaymentEntry(
  input: Partial<GstPaymentEntry> & { idempotencyKey?: string },
  existing?: GstPaymentEntry
): GstPaymentEntry {
  const amount = Number(input.amount);
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new BusinessRouteError(400, 'Payment amount must be a positive number.');
  }
  let paymentDate: string;
  if (existing && input.paymentDate === undefined) {
    // Preserve historical date strings on amount/mode-only edits.
    paymentDate = String(existing.paymentDate || '').trim();
    if (!paymentDate) {
      throw new BusinessRouteError(400, 'Payment date is required.');
    }
  } else {
    const dateRes = validatePaymentDate(
      input.paymentDate !== undefined ? input.paymentDate : existing?.paymentDate
    );
    if (!dateRes.ok) {
      throw new BusinessRouteError(400, dateRes.error);
    }
    paymentDate = dateRes.value;
  }
  const paymentMode = String(input.paymentMode ?? existing?.paymentMode ?? '')
    .trim()
    .slice(0, FIELD_LIMITS.paymentType);
  if (!paymentMode) {
    throw new BusinessRouteError(400, 'Payment mode is required.');
  }
  const modeAllowed =
    SUPPORTED_PAYMENT_MODES.includes(paymentMode) ||
    (!!existing && paymentMode === existing.paymentMode);
  if (!modeAllowed) {
    throw new BusinessRouteError(
      400,
      `Unsupported payment mode. Use one of: ${SUPPORTED_PAYMENT_MODES.join(', ')}.`
    );
  }
  const referenceRaw = input.reference !== undefined
    ? String(input.reference || '').trim()
    : existing?.reference || '';
  const reference = referenceRaw.slice(0, FIELD_LIMITS.referenceNumber);
  const idempotencyKey = String(
    input.idempotencyKey ?? existing?.idempotencyKey ?? ''
  )
    .trim()
    .slice(0, 80);
  const now = new Date().toISOString();
  return {
    id: existing?.id || `gstpay-${crypto.randomUUID().slice(0, 8)}`,
    amount,
    paymentDate,
    paymentMode,
    ...(reference ? { reference } : {}),
    ...(idempotencyKey ? { idempotencyKey } : {}),
    createdAt: existing?.createdAt || now,
    updatedAt: now,
  };
}

function withGstFilingReceived(filing: GstMonthlyFiling): GstMonthlyFiling {
  const payments = Array.isArray(filing.payments) ? filing.payments : [];
  return {
    ...filing,
    payments,
    received: computeGstFilingReceived({ payments }),
  };
}

/**
 * Capture legacy company-level totalReceived into unallocatedReceived when first
 * entering payment-line accounting. Never auto-allocates across months.
 */
function preserveLegacyReceiptsOnPaymentTransition(
  company: GstClientRecord
): number {
  if (gstClientUsesPaymentAccounting(company)) {
    return getGstUnallocatedReceived(company);
  }
  const existingUnalloc = getGstUnallocatedReceived(company);
  if (existingUnalloc > 0) return existingUnalloc;
  return Math.max(0, Number(company.totalReceived) || 0);
}

/**
 * When payment-line accounting is active:
 * totalReceived = allocated payments + unallocatedReceived.
 * Legacy companies without a payments array keep their stored pool.
 * Never clears unallocatedReceived when payments are edited/deleted.
 */
function syncGstCompanyTotalReceived(client: GstClientRecord): void {
  if (!gstClientUsesPaymentAccounting(client)) return;
  const allocated = sumGstClientPaymentLines(client);
  const unallocated = getGstUnallocatedReceived(client);
  client.totalReceived = allocated + unallocated;
}

/** Charge-line sanitizer — shared implementation (preserves payments[] or legacy received). */
function sanitizeGstFiling(
  month: string,
  input: Partial<GstMonthlyFiling>,
  existing?: GstMonthlyFiling
): GstMonthlyFiling {
  return sanitizeGstFilingCharges(month, input, existing);
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  // Only enable proxy trust when explicitly opted in. Never use trust proxy = true (blind).
  if (TRUST_PROXY) {
    app.set('trust proxy', 'loopback');
  }
  // M1 — security headers on all responses (API, static, errors). Before body parser.
  app.use(
    createSecurityHeadersMiddleware({
      nodeEnv: process.env.NODE_ENV || 'development',
      e2eIsolation:
        process.env.E2E_ISOLATION === '1' ||
        String(process.env.E2E_ISOLATION || '').toLowerCase() === 'true',
      cookieSecureMode: COOKIE_SECURE_MODE,
      trustProxy: TRUST_PROXY,
      host: HOST,
    })
  );
  app.use(express.json({ limit: '20mb' }));

  app.use(
    (
      err: unknown,
      _req: express.Request,
      res: express.Response,
      next: express.NextFunction
    ) => {
      if (!err) {
        next();
        return;
      }
      const e = err as { type?: string; status?: number; message?: string };
      if (e.type === 'entity.too.large' || e.status === 413) {
        res.status(413).json({
          error: 'Import payload is too large. Try fewer sheets or a smaller file.',
        });
        return;
      }
      if (e instanceof SyntaxError || e.status === 400) {
        res.status(400).json({ error: 'Invalid JSON body.' });
        return;
      }
      next(err);
    }
  );

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

  /** Public setup probe — no secrets. */
  app.get('/api/auth/setup-status', (_req, res) => {
    if (AUTH_BACKEND.kind === 'postgres') {
      res.json({
        configured: true,
        bootstrapRequired: false,
        authFileCorrupt: false,
        authBackend: 'postgres',
      });
      return;
    }
    const auth = readAuth();
    res.json({
      configured: !!auth,
      bootstrapRequired: bootstrapRequired(),
      authFileCorrupt,
      authBackend: 'json',
    });
  });

  /**
   * One-time administrator bootstrap when auth.json is missing.
   * Cannot run after successful setup. Never logs or returns the password.
   * Disabled when AUTH_BACKEND=postgres (owners are provisioned in PostgreSQL).
   */
  app.post('/api/auth/bootstrap', (req, res) => {
    if (AUTH_BACKEND.kind === 'postgres') {
      res.status(409).json({
        error:
          'PostgreSQL authentication is enabled. Administrator bootstrap via auth.json is disabled.',
        authBackend: 'postgres',
      });
      return;
    }

    if (!allowRateLimit(clientKey(req, 'bootstrap'), 5, 15 * 60 * 1000)) {
      res.status(429).json({
        error: 'Too many setup attempts. Please try again later.',
      });
      return;
    }

    if (authFilePresent()) {
      // Re-validate readability without creating defaults
      readAuth();
      res.status(409).json({
        error: authFileCorrupt
          ? 'Authentication file exists but is unreadable. Restore from data/backups/ — bootstrap is disabled.'
          : 'Administrator is already configured. Bootstrap is no longer available.',
      });
      return;
    }

    const email = String(req.body?.email || '')
      .trim()
      .toLowerCase();
    const password = String(req.body?.password || '');
    const confirmPassword = String(req.body?.confirmPassword || '');

    if (!email || !email.includes('@')) {
      res.status(400).json({ error: 'A valid administrator email is required.' });
      return;
    }
    if (!password || !confirmPassword) {
      res.status(400).json({
        error: 'Password and confirm password are required.',
      });
      return;
    }
    if (password !== confirmPassword) {
      res.status(400).json({
        error: 'Password and confirm password do not match.',
      });
      return;
    }
    const policy = validatePasswordPolicy(password, { email });
    if (!policy.ok) {
      res.status(400).json({ error: policy.error });
      return;
    }

    // Legacy recovery fields retained for auth.json shape compatibility; random, unused for reset.
    const passwordHashed = hashSecret(password);
    const recoveryHashed = hashSecret(crypto.randomBytes(32).toString('base64url'));
    const record: AuthRecord = {
      email,
      passwordSalt: passwordHashed.salt,
      passwordHash: passwordHashed.hash,
      recoverySalt: recoveryHashed.salt,
      recoveryHash: recoveryHashed.hash,
      updatedAt: new Date().toISOString(),
      passwordReset: null,
    };
    writeAuth(record);
    authFileCorrupt = false;
    // Intentionally do not log email beyond generic message / do not log password.
    console.info('[security] Administrator bootstrap completed. Bootstrap endpoint is now closed.');

    res.status(201).json({
      ok: true,
      message: 'Administrator account created. You can sign in now.',
      email,
    });
  });

  app.post('/api/auth/login', async (req, res, next) => {
    try {
      const email = String(req.body?.email || '')
        .trim()
        .toLowerCase();
      const password = String(req.body?.password || '');

      if (!email || !password) {
        res.status(400).json({ error: 'Email and password are required.' });
        return;
      }

      // Dual-key temporary limits (failed attempts only). No permanent lockout.
      const ipKey = `login-ip:${requestClientIp(req)}`;
      const accountKey = `login-account:${email}`;
      if (
        isRateLimited(ipKey, LOGIN_IP_MAX, LOGIN_RATE_WINDOW_MS) ||
        isRateLimited(accountKey, LOGIN_ACCOUNT_MAX, LOGIN_RATE_WINDOW_MS)
      ) {
        const retryAfterSec = Math.max(
          rateLimitRetryAfterSec(ipKey, LOGIN_RATE_WINDOW_MS),
          rateLimitRetryAfterSec(accountKey, LOGIN_RATE_WINDOW_MS)
        );
        res.setHeader('Retry-After', String(retryAfterSec));
        res.status(429).json({
          error: 'Too many login attempts. Please try again later.',
          retryAfterSec,
        });
        return;
      }

      if (AUTH_BACKEND.kind === 'postgres') {
        const pool = getPool();
        const orgId = AUTH_BACKEND.organizationId!;
        const user = await findOwnerByEmail(pool, orgId, email);
        const passwordOk =
          !!user &&
          verifySecret(password, user.passwordSalt, user.passwordHash);
        if (!user || !passwordOk) {
          recordRateLimitAttempt(ipKey, LOGIN_RATE_WINDOW_MS);
          recordRateLimitAttempt(accountKey, LOGIN_RATE_WINDOW_MS);
          await recordAuthAuditEvent(pool, {
            organizationId: orgId,
            userId: user?.id || null,
            actorEmail: email,
            eventType: 'login_failure',
            ip: requestClientIp(req),
          });
          res.status(401).json({ error: 'Invalid email or password.' });
          return;
        }
        clearRateLimitKey(accountKey);
        const created = await createPgSession(pool, user.id, user.email);
        setSessionCookie(res, created.rawToken, req);
        await recordAuthAuditEvent(pool, {
          organizationId: orgId,
          userId: user.id,
          actorEmail: user.email,
          eventType: 'login_success',
          ip: requestClientIp(req),
        });
        res.json({
          ok: true,
          email: user.email,
          userId: user.id,
          expiresInMs: SESSION_TTL_MS,
        });
        return;
      }

      const auth = readAuth();
      if (!auth) {
        res.status(503).json({
          error: bootstrapRequired()
            ? 'Administrator is not configured yet. Complete first-time setup.'
            : 'Authentication store is unavailable. Restore auth.json from backup.',
          bootstrapRequired: bootstrapRequired(),
        });
        return;
      }

      const emailOk = email === auth.email;
      const passwordOk = verifySecret(
        password,
        auth.passwordSalt,
        auth.passwordHash
      );
      if (!emailOk || !passwordOk) {
        recordRateLimitAttempt(ipKey, LOGIN_RATE_WINDOW_MS);
        recordRateLimitAttempt(accountKey, LOGIN_RATE_WINDOW_MS);
        // Generic error — no account enumeration
        res.status(401).json({ error: 'Invalid email or password.' });
        return;
      }

      // Successful login clears account failures so a typo burst cannot soft-lock the admin.
      clearRateLimitKey(accountKey);

      const token = createSession(email);
      setSessionCookie(res, token, req);
      // Session is HttpOnly cookie only — do not return raw token in JSON (XSS-resistant).
      res.json({
        ok: true,
        email,
        expiresInMs: SESSION_TTL_MS,
      });
    } catch (err) {
      next(err);
    }
  });

  /**
   * Step 1: request a single-use reset token.
   * Always returns the same message (no email enumeration).
   * Token is never returned in the HTTP response (local file only).
   */
  app.post('/api/auth/forgot-password', async (req, res, next) => {
    try {
      if (!allowRateLimit(clientKey(req, 'forgot'), 5, 15 * 60 * 1000)) {
        res.status(429).json({
          error: 'Too many reset requests. Please try again later.',
        });
        return;
      }

      const email = String(req.body?.email || '')
        .trim()
        .toLowerCase();

      if (AUTH_BACKEND.kind === 'postgres') {
        if (email.length > 0) {
          const pool = getPool();
          const user = await findOwnerByEmail(
            pool,
            AUTH_BACKEND.organizationId!,
            email
          );
          if (user) {
            const rawToken = crypto.randomBytes(32).toString('base64url');
            const created = await createPasswordResetChallenge(
              pool,
              user.id,
              rawToken
            );
            try {
              writePostgresResetTokenFile(
                user.email,
                rawToken,
                created.expiresAt
              );
              await recordAuthAuditEvent(pool, {
                organizationId: AUTH_BACKEND.organizationId,
                userId: user.id,
                actorEmail: user.email,
                eventType: 'recovery_offline_issued',
                ip: requestClientIp(req),
              });
            } catch {
              // Fail closed: no usable challenge without secure out-of-band delivery.
              await invalidatePasswordResetChallenges(pool, user.id);
              console.error(
                '[security] Unable to write offline recovery token to secure storage.'
              );
            }
            // Intentionally do not log the token.
          }
        }
        res.json({
          ok: true,
          message: GENERIC_FORGOT_MESSAGE,
        });
        return;
      }

      const auth = readAuth();
      const emailMatches = !!(auth && email.length > 0 && email === auth.email);

      if (auth && emailMatches) {
        const rawToken = crypto.randomBytes(32).toString('base64url');
        const hashed = hashSecret(rawToken);
        const expiresAt = new Date(Date.now() + RESET_TOKEN_TTL_MS);
        writeAuth({
          ...auth,
          passwordReset: {
            tokenSalt: hashed.salt,
            tokenHash: hashed.hash,
            expiresAt: expiresAt.toISOString(),
          },
          updatedAt: new Date().toISOString(),
        });
        try {
          writeResetTokenFile(rawToken, expiresAt);
        } catch {
          console.error(
            '[security] Unable to write offline recovery token to secure storage.'
          );
        }
        // Intentionally do not log the token.
      }

      res.json({
        ok: true,
        message: GENERIC_FORGOT_MESSAGE,
      });
    } catch (err) {
      next(err);
    }
  });

  /**
   * Step 2: reset password using email + single-use token.
   * Email alone is never sufficient.
   */
  app.post('/api/auth/reset-password', async (req, res, next) => {
    try {
      if (!allowRateLimit(clientKey(req, 'reset'), 10, 15 * 60 * 1000)) {
        res.status(429).json({
          error: 'Too many reset attempts. Please try again later.',
        });
        return;
      }

      const email = String(req.body?.email || '')
        .trim()
        .toLowerCase();
      const token = String(req.body?.token || '').trim();
      const newPassword = String(req.body?.newPassword || '');
      const confirmPassword = String(req.body?.confirmPassword || '');

      if (!email || !token || !newPassword || !confirmPassword) {
        res.status(400).json({
          error: 'Email, reset token, and new password are required.',
        });
        return;
      }
      if (newPassword !== confirmPassword) {
        res.status(400).json({
          error: 'New password and confirm password do not match.',
        });
        return;
      }
      const policy = validatePasswordPolicy(newPassword, { email });
      if (!policy.ok) {
        res.status(400).json({ error: policy.error });
        return;
      }

      if (AUTH_BACKEND.kind === 'postgres') {
        const pool = getPool();
        const user = await findOwnerByEmail(
          pool,
          AUTH_BACKEND.organizationId!,
          email
        );
        if (!user) {
          res.status(401).json({ error: GENERIC_RESET_ERROR });
          return;
        }
        try {
          await consumePasswordResetChallenge(pool, {
            userId: user.id,
            rawToken: token,
            newPassword,
          });
        } catch (err) {
          if (err instanceof PasswordResetStoreError) {
            res.status(401).json({ error: GENERIC_RESET_ERROR });
            return;
          }
          throw err;
        }
        clearPostgresResetTokenFile(user.email);
        await recordAuthAuditEvent(pool, {
          organizationId: AUTH_BACKEND.organizationId,
          userId: user.id,
          actorEmail: user.email,
          eventType: 'password_reset',
          ip: requestClientIp(req),
          detail: 'offline_token',
        });
        clearSessionCookie(res, req);
        clearRecoveryCookie(res, req);
        res.json({
          ok: true,
          message: 'Password updated. Please sign in with your new password.',
        });
        return;
      }

      const auth = readAuth();
      if (!auth) {
        res.status(503).json({
          error: 'Authentication store is unavailable.',
          bootstrapRequired: bootstrapRequired(),
        });
        return;
      }

      const reset = auth.passwordReset;
      const emailOk = email === auth.email;
      const hasReset = !!(
        reset?.tokenSalt &&
        reset?.tokenHash &&
        reset?.expiresAt
      );
      const notExpired =
        hasReset && new Date(reset!.expiresAt).getTime() > Date.now();
      const tokenOk =
        hasReset &&
        notExpired &&
        verifySecret(token, reset!.tokenSalt, reset!.tokenHash);

      if (!emailOk || !tokenOk) {
        res.status(401).json({ error: GENERIC_RESET_ERROR });
        return;
      }

      const nextPassword = hashSecret(newPassword);
      writeAuth({
        ...auth,
        passwordSalt: nextPassword.salt,
        passwordHash: nextPassword.hash,
        passwordReset: null,
        updatedAt: new Date().toISOString(),
      });
      clearResetTokenFile();
      clearAllSessions();
      clearSessionCookie(res, req);

      res.json({
        ok: true,
        message: 'Password updated. Please sign in with your new password.',
      });
    } catch (err) {
      next(err);
    }
  });

  /**
   * Authenticated password change. Keeps the current session; revokes others.
   * Owners cannot change each other's passwords (bound to the caller's session).
   */
  app.post('/api/auth/change-password', async (req, res, next) => {
    try {
      const session = await resolveSession(req);
      if (!session) {
        res.status(401).json({ error: 'Unauthorized. Please log in.' });
        return;
      }
      const currentPassword = String(req.body?.currentPassword || '');
      const newPassword = String(req.body?.newPassword || '');
      const confirmPassword = String(req.body?.confirmPassword || '');
      if (!currentPassword || !newPassword || !confirmPassword) {
        res.status(400).json({
          error: 'Current password and new password confirmation are required.',
        });
        return;
      }

      if (AUTH_BACKEND.kind === 'postgres') {
        if (!session.userId) {
          res.status(401).json({ error: 'Unauthorized. Please log in.' });
          return;
        }
        const pool = getPool();
        try {
          await changeOwnerPassword(pool, {
            userId: session.userId,
            email: session.email,
            currentPassword,
            newPassword,
            confirmPassword,
            keepRawSessionToken: session.token,
          });
        } catch (err) {
          if (err instanceof ChangePasswordError) {
            if (err.code === 'invalid_current') {
              res.status(401).json({ error: 'Current password is incorrect.' });
              return;
            }
            if (err.code === 'mismatch') {
              res.status(400).json({
                error: 'New password and confirm password do not match.',
              });
              return;
            }
            if (err.code === 'policy') {
              const policy = validatePasswordPolicy(newPassword, {
                email: session.email,
              });
              res.status(400).json({
                error: policy.ok
                  ? 'Password does not meet requirements.'
                  : policy.error,
              });
              return;
            }
            res.status(400).json({ error: 'Unable to change password.' });
            return;
          }
          throw err;
        }
        await recordAuthAuditEvent(pool, {
          organizationId: AUTH_BACKEND.organizationId,
          userId: session.userId,
          actorEmail: session.email,
          eventType: 'password_change',
          ip: requestClientIp(req),
        });
        res.json({ ok: true, message: 'Password updated.' });
        return;
      }

      // JSON single-admin path
      const auth = readAuth();
      if (!auth || session.email !== auth.email) {
        res.status(401).json({ error: 'Unauthorized. Please log in.' });
        return;
      }
      if (!verifySecret(currentPassword, auth.passwordSalt, auth.passwordHash)) {
        res.status(401).json({ error: 'Current password is incorrect.' });
        return;
      }
      if (newPassword !== confirmPassword) {
        res.status(400).json({
          error: 'New password and confirm password do not match.',
        });
        return;
      }
      const policy = validatePasswordPolicy(newPassword, { email: auth.email });
      if (!policy.ok) {
        res.status(400).json({ error: policy.error });
        return;
      }
      const nextPassword = hashSecret(newPassword);
      writeAuth({
        ...auth,
        passwordSalt: nextPassword.salt,
        passwordHash: nextPassword.hash,
        passwordReset: null,
        updatedAt: new Date().toISOString(),
      });
      // Keep only the current JSON session.
      for (const [tok, sess] of [...sessions.entries()]) {
        if (tok !== session.token) sessions.delete(tok);
        else void sess;
      }
      res.json({ ok: true, message: 'Password updated.' });
    } catch (err) {
      next(err);
    }
  });

  /** Public recovery capability probe — does not reveal accounts. */
  app.get('/api/auth/recovery/status', (_req, res) => {
    const status = smsRecoveryStatus(process.env);
    res.json({
      smsConfigured: status.smsConfigured,
      provider: status.provider,
      offlineRecoveryAvailable: status.offlineRecoveryAvailable,
      authBackend: AUTH_BACKEND.kind,
    });
  });

  /**
   * Request an SMS OTP for password recovery by registered mobile.
   * Generic responses only. Refuses pretend-send when SMS is not configured.
   */
  app.post('/api/auth/recovery/request-otp', async (req, res, next) => {
    try {
      if (AUTH_BACKEND.kind !== 'postgres') {
        res.status(503).json({
          ok: false,
          code: 'SMS_NOT_CONFIGURED',
          error:
            'SMS recovery requires PostgreSQL authentication. Use offline administrator recovery on this server.',
          offlineRecoveryAvailable: true,
        });
        return;
      }

      const sms = getSmsProvider();
      if (!sms.configured) {
        res.status(503).json({
          ok: false,
          code: 'SMS_NOT_CONFIGURED',
          error:
            'SMS recovery is not configured. Use offline administrator recovery, or ask an administrator to configure the SMS provider.',
          offlineRecoveryAvailable: true,
        });
        return;
      }

      const normalized = normalizeMobileE164(String(req.body?.mobile || ''));
      // Always return a generic success shape when the number format is valid,
      // whether or not it matches an owner — no account enumeration.
      const generic = {
        ok: true,
        message:
          'If that mobile number is registered for an owner account, a one-time code has been sent.',
      };
      if (!normalized.ok) {
        res.status(400).json({ error: normalized.error });
        return;
      }

      const pool = getPool();
      const orgId = AUTH_BACKEND.organizationId!;
      const user = await findOwnerByVerifiedMobile(
        pool,
        orgId,
        normalized.e164
      );

      // Apply mobile (+ IP / owner) limits even when no owner matches — anti-enumeration.
      const limit = consumeOtpSendAllowance(rateLimitBuckets, {
        ip: requestClientIp(req),
        mobileE164: normalized.e164,
        ownerUserId: user?.id || null,
        purpose: 'password_recovery',
      });
      if (!limit.ok) {
        res.status(429).json({
          error: 'Too many recovery requests. Please try again later.',
          retryAfterSec: limit.retryAfterSec,
        });
        return;
      }

      if (user) {
        const created = await createOtpChallenge(
          pool,
          user.id,
          'password_recovery'
        );
        const sendResult = await sms.send({
          toE164: normalized.e164,
          purpose: 'password_recovery',
          body: `ASSOCIATE recovery code: ${created.otp}. Valid for 10 minutes. Do not share.`,
        });
        if (!sendResult.ok) {
          await invalidateUnconsumedOtpChallenges(
            pool,
            user.id,
            'password_recovery'
          );
          // Generic shape — do not claim an SMS was sent.
          res.status(503).json({
            ok: false,
            code: sendResult.code,
            error:
              'Unable to deliver a recovery code right now. Try again later or use offline administrator recovery.',
            offlineRecoveryAvailable: true,
          });
          return;
        }
        await recordAuthAuditEvent(pool, {
          organizationId: orgId,
          userId: user.id,
          actorEmail: user.email,
          eventType: 'otp_request',
          ip: requestClientIp(req),
          detail: `mobile=${maskMobileE164(normalized.e164)}`,
        });
      }
      res.json(generic);
    } catch (err) {
      next(err);
    }
  });

  /**
   * Verify recovery OTP and issue a short-lived HttpOnly recovery cookie.
   * Does not return the ticket or owner email in JSON.
   */
  app.post('/api/auth/recovery/verify-otp', async (req, res, next) => {
    try {
      if (!allowRateLimit(clientKey(req, 'otp-verify'), 20, 15 * 60 * 1000)) {
        res.status(429).json({
          error: 'Too many verification attempts. Please try again later.',
        });
        return;
      }
      if (AUTH_BACKEND.kind !== 'postgres') {
        res.status(401).json({ error: 'Invalid or expired code.' });
        return;
      }

      const normalized = normalizeMobileE164(String(req.body?.mobile || ''));
      const otp = String(req.body?.otp || '').trim();
      if (!normalized.ok || !/^\d{6}$/.test(otp)) {
        res.status(401).json({ error: 'Invalid or expired code.' });
        return;
      }

      const pool = getPool();
      const orgId = AUTH_BACKEND.organizationId!;
      const user = await findOwnerByVerifiedMobile(
        pool,
        orgId,
        normalized.e164
      );
      if (!user) {
        res.status(401).json({ error: 'Invalid or expired code.' });
        return;
      }

      try {
        await verifyOtpChallenge(pool, user.id, 'password_recovery', otp);
      } catch (err) {
        await recordAuthAuditEvent(pool, {
          organizationId: orgId,
          userId: user.id,
          actorEmail: user.email,
          eventType: 'otp_verify_failure',
          ip: requestClientIp(req),
        });
        if (err instanceof OtpStoreError) {
          res.status(401).json({ error: 'Invalid or expired code.' });
          return;
        }
        throw err;
      }

      const ticket = await createRecoveryTicket(pool, user.id);
      await recordAuthAuditEvent(pool, {
        organizationId: orgId,
        userId: user.id,
        actorEmail: user.email,
        eventType: 'otp_verify_success',
        ip: requestClientIp(req),
      });
      setRecoveryCookie(res, user.id, ticket.rawTicket, req);
      res.json({
        ok: true,
        expiresAt: ticket.expiresAt.toISOString(),
      });
    } catch (err) {
      next(err);
    }
  });

  /**
   * Complete password reset after OTP verification (recovery cookie / ticket).
   * Invalidates that owner's sessions. Owner binding comes from the cookie.
   */
  app.post('/api/auth/recovery/reset-password', async (req, res, next) => {
    try {
      if (!allowRateLimit(clientKey(req, 'otp-reset'), 10, 15 * 60 * 1000)) {
        res.status(429).json({
          error: 'Too many reset attempts. Please try again later.',
        });
        return;
      }
      if (AUTH_BACKEND.kind !== 'postgres') {
        res.status(401).json({ error: 'Unable to reset password.' });
        return;
      }

      const parsed = parseRecoveryCookieValue(readRecoveryCookieRaw(req));
      const newPassword = String(req.body?.newPassword || '');
      const confirmPassword = String(req.body?.confirmPassword || '');
      if (!parsed || !newPassword || !confirmPassword) {
        res.status(400).json({
          error: 'Recovery session and new password confirmation are required.',
        });
        return;
      }
      if (newPassword !== confirmPassword) {
        res.status(400).json({
          error: 'New password and confirm password do not match.',
        });
        return;
      }
      const policy = validatePasswordPolicy(newPassword);
      if (!policy.ok) {
        res.status(400).json({ error: policy.error });
        return;
      }

      const pool = getPool();
      const orgId = AUTH_BACKEND.organizationId!;
      // Optional email in body must match the cookie-bound owner when provided
      // (legacy test clients); never required for the browser cookie flow.
      const emailHint = String(req.body?.email || '')
        .trim()
        .toLowerCase();
      if (emailHint) {
        const byEmail = await findOwnerByEmail(pool, orgId, emailHint);
        if (!byEmail || byEmail.id !== parsed.userId) {
          res.status(401).json({ error: 'Unable to reset password.' });
          return;
        }
      }

      const nextPassword = hashSecret(newPassword);
      try {
        await consumeRecoveryTicket(
          pool,
          parsed.userId,
          parsed.ticket,
          nextPassword
        );
      } catch (err) {
        if (err instanceof OtpStoreError) {
          res.status(401).json({ error: 'Unable to reset password.' });
          return;
        }
        throw err;
      }

      await recordAuthAuditEvent(pool, {
        organizationId: orgId,
        userId: parsed.userId,
        actorEmail: emailHint || null,
        eventType: 'password_reset',
        ip: requestClientIp(req),
        detail: 'otp_recovery',
      });
      clearSessionCookie(res, req);
      clearRecoveryCookie(res, req);
      res.json({
        ok: true,
        message: 'Password updated. Please sign in with your new password.',
      });
    } catch (err) {
      next(err);
    }
  });

  /**
   * Register / verify a recovery mobile for the logged-in owner (OTP required when SMS configured).
   * Step 1: request verification OTP to the new mobile.
   */
  app.post('/api/auth/mobile/request-verify', async (req, res, next) => {
    try {
      const session = await resolveSession(req);
      if (!session?.userId || AUTH_BACKEND.kind !== 'postgres') {
        res.status(401).json({ error: 'Unauthorized. Please log in.' });
        return;
      }
      const sms = getSmsProvider();
      if (!sms.configured) {
        res.status(503).json({
          code: 'SMS_NOT_CONFIGURED',
          error:
            'SMS is not configured. A verified mobile cannot be registered until an SMS provider is configured.',
        });
        return;
      }
      const normalized = normalizeMobileE164(String(req.body?.mobile || ''));
      if (!normalized.ok) {
        res.status(400).json({ error: normalized.error });
        return;
      }

      const limit = consumeOtpSendAllowance(rateLimitBuckets, {
        ip: requestClientIp(req),
        mobileE164: normalized.e164,
        ownerUserId: session.userId,
        purpose: 'mobile_verify',
      });
      if (!limit.ok) {
        res.status(429).json({
          error: 'Too many requests. Please try again later.',
          retryAfterSec: limit.retryAfterSec,
        });
        return;
      }

      const pool = getPool();
      const created = await createOtpChallenge(
        pool,
        session.userId,
        'mobile_verify',
        normalized.e164
      );
      try {
        writePendingMobile(
          DATA_DIR,
          session.userId,
          normalized.e164,
          created.expiresAt
        );
      } catch {
        await invalidateUnconsumedOtpChallenges(
          pool,
          session.userId,
          'mobile_verify'
        );
        res.status(503).json({
          error: 'Unable to store mobile verification state securely.',
        });
        return;
      }

      const sendResult = await sms.send({
        toE164: normalized.e164,
        purpose: 'mobile_verify',
        body: `ASSOCIATE mobile verification code: ${created.otp}. Valid for 10 minutes.`,
      });
      if (!sendResult.ok) {
        await invalidateUnconsumedOtpChallenges(
          pool,
          session.userId,
          'mobile_verify'
        );
        clearPendingMobile(DATA_DIR, session.userId);
        res.status(503).json({
          code: sendResult.code,
          error: 'Unable to deliver a verification code right now.',
        });
        return;
      }
      res.json({
        ok: true,
        message: 'If the number can receive SMS, a verification code was sent.',
        maskedMobile: maskMobileE164(normalized.e164),
      });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/auth/mobile/confirm-verify', async (req, res, next) => {
    try {
      const session = await resolveSession(req);
      if (!session?.userId || AUTH_BACKEND.kind !== 'postgres') {
        res.status(401).json({ error: 'Unauthorized. Please log in.' });
        return;
      }
      const otp = String(req.body?.otp || '').trim();
      const pool = getPool();
      const pending = await resolveDurablePendingMobile(pool, session.userId);
      if (!pending || !/^\d{6}$/.test(otp)) {
        res.status(401).json({ error: 'Invalid or expired code.' });
        return;
      }
      try {
        await verifyOtpChallenge(pool, session.userId, 'mobile_verify', otp);
      } catch {
        res.status(401).json({ error: 'Invalid or expired code.' });
        return;
      }
      try {
        await setVerifiedOwnerMobile(pool, session.userId, pending);
      } catch (err) {
        clearPendingMobile(DATA_DIR, session.userId);
        if (err instanceof DuplicateMobileError) {
          res.status(409).json({
            error:
              'That mobile number cannot be registered for this account.',
          });
          return;
        }
        throw err;
      }
      clearPendingMobile(DATA_DIR, session.userId);
      await recordAuthAuditEvent(pool, {
        organizationId: AUTH_BACKEND.organizationId,
        userId: session.userId,
        actorEmail: session.email,
        eventType: 'mobile_verified',
        ip: requestClientIp(req),
        detail: `mobile=${maskMobileE164(pending)}`,
      });
      res.json({
        ok: true,
        message: 'Mobile number verified for password recovery.',
        maskedMobile: maskMobileE164(pending),
      });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/auth/mobile/status', async (req, res, next) => {
    try {
      const session = await resolveSession(req);
      if (!session?.userId || AUTH_BACKEND.kind !== 'postgres') {
        res.status(401).json({ error: 'Unauthorized. Please log in.' });
        return;
      }
      const status = await getOwnerMobileStatus(getPool(), session.userId);
      res.json({
        verified: status.verified,
        maskedMobile: status.mobileE164
          ? maskMobileE164(status.mobileE164)
          : null,
      });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/auth/logout', async (req, res, next) => {
    try {
      const session = await resolveSession(req);
      const token = readSessionToken(req);
      if (AUTH_BACKEND.kind === 'postgres') {
        const pool = getPool();
        await revokePgSessionByRawToken(pool, token);
        if (session) {
          await recordAuthAuditEvent(pool, {
            organizationId: AUTH_BACKEND.organizationId,
            userId: session.userId || null,
            actorEmail: session.email,
            eventType: 'logout',
            ip: requestClientIp(req),
          });
        }
      } else {
        destroySession(token);
      }
      clearSessionCookie(res, req);
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/auth/me', async (req, res, next) => {
    try {
      const session = await resolveSession(req);
      if (!session) {
        res.status(401).json({ authenticated: false });
        return;
      }
      res.json({
        authenticated: true,
        email: session.email,
        userId: session.userId || null,
      });
    } catch (err) {
      next(err);
    }
  });

  // Protect all ledger / mutation APIs (auth routes + health stay public)
  app.use('/api', (req, res, next) => {
    if (req.path === '/health' || req.path.startsWith('/auth/')) {
      next();
      return;
    }
    void requireAuth(req, res, next);
  });

  app.get('/api/ledger', async (_req, res, next) => {
  try {
    res.json(sanitizeLedgerForClient(await loadBusinessLedger()));
  } catch (err) { next(err); }
  });

  // Custom Fields (definitions, values, bulk read). Auth is applied by the /api guard above.
  app.use(
    '/api/custom-fields',
    createCustomFieldsRouter({
      getRuntime: getCustomFieldsRuntime,
      loadLedger: loadBusinessLedger,
    })
  );

  /** List backup artifacts under DATA_DIR/backups (names only). */
  app.get('/api/backups', async (_req, res, next) => {
  try {
    if (BUSINESS_DATA_BACKEND.kind === 'postgres') {
      res.status(409).json({
        error:
          'JSON ledger backups are unavailable while BUSINESS_DATA_BACKEND=postgres. Use database backups for PostgreSQL business data.',
        businessDataBackend: 'postgres',
      });
      return;
    }
    const backupDir = path.join(DATA_DIR, 'backups');
    if (!fs.existsSync(backupDir)) {
      res.json({ backups: [] });
      return;
    }
    const backups = fs
      .readdirSync(backupDir)
      .filter((f) => isBackupArtifactName(f))
      .filter((f) => isRegularBackupFile(path.join(backupDir, f)))
      .map((f) => {
        const p = path.join(backupDir, f);
        // lstat: never follow symlinks/junctions when listing
        const st = fs.lstatSync(p);
        return {
          file: f,
          encrypted: f.endsWith(BACKUP_FILE_SUFFIX),
          size: st.size,
          mtimeMs: st.mtimeMs,
          hasCustomFieldsCompanion: isRegularBackupFile(
            path.join(backupDir, companionNameFor(f))
          ),
        };
      })
      .sort((a, b) => b.mtimeMs - a.mtimeMs);
    res.json({ backups });
  } catch (err) { next(err); }
  });

  /**
   * Verify + restore an encrypted backup into the current DATA_DIR ledger.
   * Creates an encrypted pre-restore backup first. Never restores into live ./data
   * when E2E_ISOLATION=1.
   */
  app.post('/api/backups/restore', async (req, res, next) => {
  try {
    if (BUSINESS_DATA_BACKEND.kind === 'postgres') {
      res.status(409).json({
        error:
          'JSON ledger restore is disabled while BUSINESS_DATA_BACKEND=postgres. Refusing to overwrite PostgreSQL business data from a JSON backup.',
        businessDataBackend: 'postgres',
      });
      return;
    }
    const file = String(req.body?.file || '').trim();
    const confirm = req.body?.confirm === true;
    if (!file || !confirm) {
      res.status(400).json({
        error: 'Provide { file, confirm: true } to restore an encrypted backup.',
      });
      return;
    }
    try {
      // The ledger lock makes restore wait for any in-flight mutation and keeps new
      // ones (and backups) out until the paired files are fully in place.
      const result = await getCustomFieldsRuntime().ledgerLock.run(() =>
        restoreEncryptedLedgerBackup({
          backupFileName: file,
          targetLedgerPath: DATA_FILE,
          confirmEmptyCustomFields: req.body?.confirmEmptyCustomFields === true,
        })
      );
      const saved = sanitizeLedgerForClient(await loadBusinessLedger());
      res.json({
        ok: true,
        preRestoreBackup: result.preRestoreBackup,
        clients: result.clients,
        ledger: saved,
      });
    } catch (err) {
      if (err instanceof RestoreRefusedError) {
        res.status(409).json({
          error: err.message,
          code: err.code,
          ...(err.code === 'CUSTOM_FIELDS_COMPANION_MISSING'
            ? { requires: 'confirmEmptyCustomFields' }
            : {}),
        });
        return;
      }
      if (err instanceof CustomFieldError) {
        next(err);
        return;
      }
      const message = err instanceof Error ? err.message : 'Restore failed.';
      res.status(400).json({ error: message });
    }
  } catch (err) { next(err); }
  });

  /** Report historical PAN format issues without modifying records. */
  app.get('/api/clients/pan-validation-report', async (_req, res, next) => {
  try {
    const state = await loadBusinessLedger();
    const invalid = state.clients
      .filter((c) => !isValidPanFormat(normalizePanInput(c.pan || '')))
      .map((c) => ({
        id: c.id,
        name: c.name,
        pan: c.pan,
        reason: !c.pan?.trim()
          ? 'Missing PAN'
          : 'PAN does not match Indian format pattern (structure check only; not verified with Income Tax Department).',
      }));
    res.json({
      totalClients: state.clients.length,
      invalidCount: invalid.length,
      invalid,
      note: 'Existing records are not modified. Correct PANs via client edit when ready.',
    });
  } catch (err) { next(err); }
  });

  /** Session-authenticated single-record reveal (not included in ordinary ledger payloads). */
  app.post('/api/clients/:id/reveal-portal-password', async (req, res, next) => {
  try {
    try {
      const state = await loadBusinessLedger();
      const client = state.clients.find((c) => c.id === req.params.id);
      if (!client) {
        res.status(404).json({ error: 'Client not found.' });
        return;
      }
      const password = resolvePortalPasswordPlaintext(client);
      if (!password) {
        res.status(404).json({ error: 'No portal password stored for this client.' });
        return;
      }
      res.json({ ok: true, password });
    } catch (err) {
      res.status(503).json({
        error: err instanceof Error ? err.message : 'Unable to reveal portal password.',
      });
    }
  } catch (err) { next(err); }
  });

  app.post('/api/gst/clients/:id/reveal-portal-password', async (req, res, next) => {
  try {
    try {
      const state = await loadBusinessLedger();
      const client = state.gstClients.find((c) => c.id === req.params.id);
      if (!client) {
        res.status(404).json({ error: 'GST company not found.' });
        return;
      }
      const password = resolvePortalPasswordPlaintext(client);
      if (!password) {
        res.status(404).json({ error: 'No portal password stored for this company.' });
        return;
      }
      res.json({ ok: true, password });
    } catch (err) {
      res.status(503).json({
        error: err instanceof Error ? err.message : 'Unable to reveal portal password.',
      });
    }
  } catch (err) { next(err); }
  });

  // ---------- IT Routes ----------

  app.post('/api/years', async (req, res, next) => {
  try {
    const year = String(req.body?.year || '').trim();
    if (!year) {
      res.status(400).json({ error: 'Year is required.' });
      return;
    }
    const saved = await mutateBusinessLedger((state) => {
    state.assessmentYears = sortYears([...state.assessmentYears, year]);
      return state;
    });
    res.json(saved);
  } catch (err) { next(err); }
  });

  app.post('/api/clients', async (req, res, next) => {
  try {
    const nameRes = validateRequiredText(req.body?.name, 'Name', 'name');
    const panRes = validatePanValue(String(req.body?.pan || ''), { required: true });
    const password = String(req.body?.password || '').trim();
    const phoneRes = validateOptionalPhone(req.body?.phone);
    const refRes = validateOptionalText(
      req.body?.referenceNumber,
      'Reference number',
      'referenceNumber'
    );
    const remarkRes = validateOptionalText(req.body?.remark, 'Remark', 'remark');
    const otherMobilesRes = validateOptionalText(
      req.body?.otherMobiles,
      'Other Mobile(s)',
      'otherMobiles'
    );

    if (!nameRes.ok) {
      res.status(400).json({ error: nameRes.error });
      return;
    }
    if (!panRes.ok) {
      res.status(400).json({ error: panRes.error });
      return;
    }
    if (!password) {
      res.status(400).json({ error: 'Name, PAN, and Password are mandatory.' });
      return;
    }
    if (!phoneRes.ok) {
      res.status(400).json({ error: phoneRes.error });
      return;
    }
    if (!refRes.ok) {
      res.status(400).json({ error: refRes.error });
      return;
    }
    if (!remarkRes.ok) {
      res.status(400).json({ error: remarkRes.error });
      return;
    }
    if (!otherMobilesRes.ok) {
      res.status(400).json({ error: otherMobilesRes.error });
      return;
    }

    let passwordFields: { passwordEnc?: string };
    try {
      passwordFields = persistPasswordFields(password, {}, { required: true });
    } catch (err) {
      res.status(503).json({
        error: err instanceof Error ? err.message : 'Unable to store portal password.',
      });
      return;
    }

    let createdClient: ClientRecord | null = null;
    const saved = await mutateBusinessLedger((state) => {
      const dup = state.clients.find(
        (c) => c.pan.toUpperCase() === panRes.pan
      );
      if (dup) {
        throw new BusinessRouteError(
          409,
          `A client with PAN ${panRes.pan} already exists.`
        );
      }

    const now = new Date().toISOString();

    const filings: Record<string, FilingRecord> = {};
    if (req.body?.filings && typeof req.body.filings === 'object') {
      for (const [yr, f] of Object.entries(req.body.filings as Record<string, Partial<FilingRecord>>)) {
        if (yr.trim()) {
          filings[yr.trim()] = sanitizeFiling(yr.trim(), f);
        }
      }
    }

    const newClient: ClientRecord = {
      id: `cli-${crypto.randomUUID().slice(0, 8)}`,
        name: nameRes.value,
        pan: panRes.pan,
        ...passwordFields,
        phone: phoneRes.value,
        referenceNumber: refRes.value,
        remark: remarkRes.value,
        ...(otherMobilesRes.value
          ? { otherMobiles: otherMobilesRes.value }
          : {}),
      filings,
      createdAt: now,
      updatedAt: now,
    };

    state.clients.push(newClient);
      createdClient = newClient;
      return state;
    });
    res.status(201).json({
      client: stripPublicSecrets(createdClient!),
      ledger: saved,
    });
  } catch (err) { next(err); }
  });

  app.put('/api/clients/:id', async (req, res, next) => {
  try {
    const { id } = req.params;
    let updatedClient: ClientRecord | null = null;
    const saved = await mutateBusinessLedger((state) => {
    const index = state.clients.findIndex((c) => c.id === id);
    if (index === -1) {
        throw new BusinessRouteError(404, 'Client not found.');
    }

    const existing = state.clients[index];
      const nameRes = validateRequiredText(
        req.body?.name !== undefined ? req.body.name : existing.name,
        'Name',
        'name'
      );
      const panIncoming =
        req.body?.pan !== undefined ? String(req.body.pan) : existing.pan;
      const panNormalized = String(panIncoming || '')
        .trim()
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, '');
      const panUnchanged =
        panNormalized ===
        String(existing.pan || '')
          .trim()
          .toUpperCase()
          .replace(/[^A-Z0-9]/g, '');
      // Grandfather historical invalid PANs when unchanged; validate when changed.
      const panRes = panUnchanged
        ? { ok: true as const, pan: String(existing.pan || '').trim().toUpperCase() }
        : validatePanValue(panIncoming, { required: true });

      const passwordProvided = Object.prototype.hasOwnProperty.call(req.body || {}, 'password');
      const passwordRaw = passwordProvided
        ? String(req.body?.password || '').trim()
        : undefined;

      if (!nameRes.ok) {
        throw new BusinessRouteError(400, nameRes.error);
      }
      if (!panRes.ok) {
        throw new BusinessRouteError(400, panRes.error);
      }
      if (
        passwordProvided &&
        !passwordRaw &&
        !recordHasPortalPassword(existing)
      ) {
        throw new BusinessRouteError(400, 'Name, PAN, and Password are mandatory.');
      }
      if (!passwordProvided && !recordHasPortalPassword(existing)) {
        throw new BusinessRouteError(400, 'Name, PAN, and Password are mandatory.');
      }

      const phoneRes = validateOptionalPhone(
        req.body?.phone !== undefined ? req.body.phone : existing.phone
      );
      const refRes = validateOptionalText(
        req.body?.referenceNumber !== undefined
          ? req.body.referenceNumber
          : existing.referenceNumber,
        'Reference number',
        'referenceNumber'
      );
      const remarkRes = validateOptionalText(
        req.body?.remark !== undefined ? req.body.remark : existing.remark || '',
        'Remark',
        'remark'
      );
      const otherMobilesRes = validateOptionalText(
        req.body?.otherMobiles !== undefined
          ? req.body.otherMobiles
          : existing.otherMobiles || '',
        'Other Mobile(s)',
        'otherMobiles'
      );
      if (!phoneRes.ok) {
        throw new BusinessRouteError(400, phoneRes.error);
      }
      if (!refRes.ok) {
        throw new BusinessRouteError(400, refRes.error);
      }
      if (!remarkRes.ok) {
        throw new BusinessRouteError(400, remarkRes.error);
      }
      if (!otherMobilesRes.ok) {
        throw new BusinessRouteError(400, otherMobilesRes.error);
      }

      const dup = state.clients.find(
        (c) => c.id !== id && c.pan.toUpperCase() === panRes.pan
      );
      if (dup) {
        throw new BusinessRouteError(
          409,
          `A client with PAN ${panRes.pan} already exists.`
        );
      }

      let passwordFields: { passwordEnc?: string };
      try {
        passwordFields = persistPasswordFields(passwordRaw, existing, {
          required: !recordHasPortalPassword(existing),
        });
      } catch (err) {
        throw new BusinessRouteError(
          503,
          err instanceof Error ? err.message : 'Unable to store portal password.'
        );
      }

      const updated: ClientRecord = {
        ...existing,
        name: nameRes.value,
        pan: panRes.pan,
        passwordEnc: passwordFields.passwordEnc,
        phone: phoneRes.value,
        referenceNumber: refRes.value,
        remark: remarkRes.value,
        otherMobiles: otherMobilesRes.value || undefined,
      updatedAt: new Date().toISOString(),
    };
      delete updated.password;

    state.clients[index] = updated;
      updatedClient = updated;
      return state;
    });
    res.json({ client: stripPublicSecrets(updatedClient!), ledger: saved });
  } catch (err) { next(err); }
  });

  app.delete('/api/clients/:id', async (req, res, next) => {
  try {
    const { id } = req.params;
    const saved = await mutateBusinessLedger((state) => {
    const nextClients = state.clients.filter((c) => c.id !== id);
    if (nextClients.length === state.clients.length) {
        throw new BusinessRouteError(404, 'Client not found.');
    }
    state.clients = nextClients;
        return state;
    });
    res.json({ ledger: saved });
  } catch (err) { next(err); }
  });

  app.post('/api/clients/:id/filings', async (req, res, next) => {
  try {
    const { id } = req.params;
    const year = String(req.body?.assessmentYear || '').trim();
    if (!year) {
      res.status(400).json({ error: 'Assessment Year is required.' });
      return;
    }

    let filingClient: ClientRecord | null = null;
    const saved = await mutateBusinessLedger((state) => {
    const index = state.clients.findIndex((c) => c.id === id);
    if (index === -1) {
        throw new BusinessRouteError(404, 'Client not found.');
    }

    const filing = sanitizeFiling(year, req.body);
    state.clients[index] = {
      ...state.clients[index],
      filings: {
        ...state.clients[index].filings,
        [year]: filing,
      },
      updatedAt: new Date().toISOString(),
    };
      filingClient = state.clients[index];
      return state;
    });
    res.json({
      client: stripPublicSecrets(filingClient!),
      ledger: saved,
    });
  } catch (err) { next(err); }
  });

  app.delete('/api/clients/:id/filings/:year', async (req, res, next) => {
  try {
    const { id, year } = req.params;
    const decodedYear = decodeURIComponent(year);
    let filingClient: ClientRecord | null = null;
    const saved = await mutateBusinessLedger((state) => {
    const index = state.clients.findIndex((c) => c.id === id);
    if (index === -1) {
        throw new BusinessRouteError(404, 'Client not found.');
    }

    const nextFilings = { ...state.clients[index].filings };
    delete nextFilings[decodedYear];
    state.clients[index] = {
      ...state.clients[index],
      filings: nextFilings,
      updatedAt: new Date().toISOString(),
    };
      filingClient = state.clients[index];
      return state;
    });
    res.json({
      client: stripPublicSecrets(filingClient!),
      ledger: saved,
    });
  } catch (err) { next(err); }
  });

  async function resolveImportOwner(req: express.Request): Promise<{
    ownerKey: string;
    orgKey: string;
  } | null> {
    const session = await resolveSession(req);
    if (!session) return null;
    const ownerKey = session.userId || session.email;
    const orgKey =
      BUSINESS_DATA_BACKEND.organizationId ||
      `json:${DATA_DIR}`;
    return { ownerKey, orgKey };
  }

  /** Phase 6 — multi-step Excel import session (IT / GST). */
  app.post('/api/import/session', async (req, res, next) => {
    try {
      const owner = await resolveImportOwner(req);
      if (!owner) {
        res.status(401).json({ error: 'Unauthorized. Please log in.' });
        return;
      }
      const domain: ImportDomain =
        req.body?.domain === 'gst' ? 'gst' : 'it';
      const filename = String(req.body?.filename || '').trim();
      const contentBase64 = String(req.body?.contentBase64 || '');
      if (!filename || !isSupportedSpreadsheetFilename(filename)) {
        res.status(400).json({
          error: `Unsupported spreadsheet type. Supported: ${SPREADSHEET_EXTENSIONS.map((e) => '.' + e).join(', ')}.`,
        });
        return;
      }
      if (!contentBase64) {
        res.status(400).json({ error: 'contentBase64 is required.' });
        return;
      }
      let buffer: Buffer;
      try {
        buffer = Buffer.from(contentBase64, 'base64');
      } catch {
        res.status(400).json({ error: 'Invalid base64 content.' });
        return;
      }
      if (!buffer.length || buffer.length > MAX_IMPORT_FILE_BYTES) {
        res.status(400).json({
          error: `File must be between 1 byte and ${MAX_IMPORT_FILE_BYTES} bytes.`,
        });
        return;
      }

      let inspection;
      let sheetAnalysis: SheetAnalysis[] = [];
      try {
        const loaded = await inspectWorkbookBuffer(
          buffer,
          domain,
          path.basename(filename)
        );
        inspection = loaded.inspection;
        // Every tab is classified; none is skipped without being listed.
        sheetAnalysis = analyzeWorkbook(domain, loaded.workbook);
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Invalid workbook.',
        });
        return;
      }

      const session = createImportSession({
        ownerKey: owner.ownerKey,
        orgKey: owner.orgKey,
        domain,
        filename: path.basename(filename),
        buffer,
      });

      const suggestedSheet = inspection.suggestedSheetName;
      const suggestedSheetMeta = inspection.sheets.find(
        (s) => s.name === suggestedSheet
      );
      const suggestion = suggestedSheetMeta
        ? suggestColumnMapping(domain, suggestedSheetMeta.headings)
        : null;

      res.json({
        sessionId: session.id,
        domain,
        filename: session.filename,
        sha256: session.sha256,
        expiresAt: new Date(session.expiresAt).toISOString(),
        sheets: inspection.sheets.map((s) => ({
          name: s.name,
          role: s.role,
          headerRow: s.headerRow,
          headings: s.headings,
          dataRowCount: s.dataRowCount,
        })),
        suggestedSheetName: suggestedSheet,
        /** No worksheet could be identified as client data: the caller must show the list and ask. */
        needsSheetChoice: !sheetAnalysis.some((a) => a.selected),
        /** Per-tab classification: which tabs are imported by default, which are ignored and why. */
        analysis: sheetAnalysis.map((a) => ({
          name: a.name,
          kind: a.kind,
          reason: a.reason,
          selected: a.selected,
          dataRowCount: a.dataRowCount,
          headings: a.headings,
          mapping: a.mapping,
          unmappedHeadings: a.unmappedHeadings,
          yearColumns: a.yearColumns,
        })),
        suggestedMapping: suggestion?.mapping ?? null,
        unmappedHeadings: suggestion?.unmappedHeadings ?? [],
        missingRequired: suggestion?.missingRequired ?? [],
        targetFields: fieldsForDomain(domain).map((f) => ({
          key: f.key,
          label: f.label,
          required: f.required,
          sensitive: Boolean(f.sensitive),
        })),
      });
    } catch (err) {
      next(err);
    }
  });

  /** Smart import: validates the per-column decisions and builds the custom-field draft. */
  async function buildSessionCustomDraft(args: {
    domain: ImportDomain;
    decisions: ColumnDecision[];
    /** Every column-per-field worksheet being imported (their custom columns are decided together). */
    sheets: Array<{ name: string; headings: string[]; mapping: ColumnMapping }>;
    rows: CustomImportRow[];
    parents: Set<string>;
    periods: Set<string>;
  }) {
    const definitions = await getCustomFieldsRuntime().service.listDefinitions({ includeArchived: true });
    const found = detectUnknownAcrossSheets(args.sheets);
    return buildCustomImportDraft({
      domain: args.domain,
      decisions: args.decisions,
      unknownHeadings: found.unknown,
      mappedHeadings: found.mappedHeadings,
      definitions,
      rows: args.rows,
      isValidRecord: (parent, period) =>
        period === '' ? args.parents.has(parent) : args.periods.has(`${parent}\u0001${period}`),
    });
  }

  /**
   * Required / invalid custom-field check for an import. Runs for EVERY import (with or
   * without custom columns) while custom fields are available; read-only. Returns null
   * only when custom fields are unavailable (the ledger import is gated separately).
   */
  async function runImportCustomChecks(args: {
    domain: ImportDomain;
    ledger: LedgerState;
    draft: CustomImportDraft | null;
    rows: CustomImportRow[];
    targets: ImportTarget[];
  }): Promise<ImportCheckResult | null> {
    const runtime = getCustomFieldsRuntime();
    if (!runtime.gate.isServing()) return null;
    return evaluateCustomImportChecks({ service: runtime.service, ...args });
  }

  /** 422 body for an import blocked by required / invalid custom-field values. Nothing was written. */
  function customChecksBlockedBody(checks: ImportCheckResult, directLayout = false) {
    return {
      error:
        `Import blocked: ${checks.requiredMissing} required custom-field value(s) missing` +
        (checks.invalidValues > 0 ? ` and ${checks.invalidValues} invalid value(s)` : '') +
        '. Nothing was imported. ' +
        (directLayout
          ? 'This file layout cannot carry custom-field values: use a sheet with a PAN/User ID and period column (Smart import) so the values can be mapped, or fill the required values in the app first.'
          : 'Fix the file or the column mapping and try again.') +
        `\n${summarizeImportIssues(checks, 6)}`,
      code: 'CUSTOM_IMPORT_BLOCKED',
      state: 'not-applied',
      customChecks: checks,
    };
  }

  /**
   * Shapes the custom-value outcome of a committed import for the API. The values were
   * committed WITH the ledger (PostgreSQL: same transaction) or durably journalled and
   * applied atomically right after it (JSON); `applied:false` therefore always means
   * "ledger saved, custom values queued for automatic recovery" — never a partial write.
   */
  function customImportResponse(outcome: CustomApplyOutcome, draft: CustomImportDraft) {
    if (!outcome.applied) {
      // The values are safe in the journal; try to apply them again shortly (a transient disk
      // fault usually clears). Recovery is idempotent and also runs at every start-up. One retry only:
      // each failed attempt counts towards the bounded retry budget before "needs review".
      for (const delayMs of [5_000]) {
        setTimeout(() => {
          void getCustomFieldsRuntime()
            .recoverPending()
            .catch((e: unknown) => console.warn('Custom-field import recovery retry failed', e));
        }, delayMs).unref();
      }
      return {
        applied: false as const,
        state: outcome.state,
        error: outcome.error,
        invalid: draft.invalid,
      };
    }
    return {
      applied: true as const,
      definitionsCreated: outcome.definitionsCreated.map((d, i) => ({
        id: d.id,
        label: d.label,
        heading: draft.newDefinitions[i]?.heading ?? d.label,
        entityType: d.entityType,
        fieldType: d.fieldType,
      })),
      recordsWritten: outcome.recordsWritten,
      valuesWritten: outcome.valuesWritten,
      skipped: outcome.skipped,
      invalid: draft.invalid,
    };
  }

  /** The detected worksheets, as shown to the user when they have to choose (or to confirm what was chosen). */
  function worksheetList(analysis: SheetAnalysis[]) {
    return analysis.map((a) => ({
      name: a.name,
      kind: a.kind,
      reason: a.reason,
      selected: a.selected,
      dataRowCount: a.dataRowCount,
      headings: a.headings,
    }));
  }

  /**
   * Which worksheets an import step reads. The caller never has to name one: with nothing supplied, every
   * worksheet that holds client data is read (and every other worksheet is listed with the reason it is
   * left out). `sheets` (a list) or `sheetName` (one tab) are optional OVERRIDES. When nothing can be
   * identified the answer is 422 SHEET_SELECTION_REQUIRED together with the detected worksheets, never a
   * guess.
   */
  function resolveSheetSelections(
    analysis: SheetAnalysis[],
    body: { sheets?: unknown; sheetName?: unknown; mapping?: unknown }
  ):
    | { ok: true; selections: SheetSelection[] }
    | { ok: false; status: number; body: Record<string, unknown> } {
    const asMapping = (m: unknown): ColumnMapping | undefined =>
      m && typeof m === 'object' && !Array.isArray(m) ? (m as ColumnMapping) : undefined;
    const find = (nm: string) => analysis.find((x) => x.name.trim().toLowerCase() === nm.trim().toLowerCase());
    let selections: SheetSelection[] = [];
    if (Array.isArray(body.sheets)) {
      if (body.sheets.length === 0 || body.sheets.length > 60) {
        return { ok: false, status: 400, body: { error: 'Select between 1 and 60 worksheets.' } };
      }
      for (const s of body.sheets as Array<{ name?: unknown; mapping?: unknown }>) {
        const nm = String(s?.name || '').trim();
        const a = find(nm);
        if (!a) {
          return { ok: false, status: 400, body: { error: `Worksheet "${nm.slice(0, 60)}" not found.` } };
        }
        if (selections.some((x) => x.name === a.name)) continue;
        selections.push({ name: a.name, mapping: asMapping(s?.mapping) });
      }
    } else if (typeof body.sheetName === 'string' && body.sheetName.trim()) {
      const a = find(body.sheetName);
      if (!a) return { ok: false, status: 400, body: { error: 'Selected worksheet not found.' } };
      selections = [{ name: a.name, mapping: asMapping(body.mapping) }];
    } else {
      selections = analysis.filter((a) => a.selected).map((a) => ({ name: a.name }));
    }
    if (selections.length === 0) {
      return {
        ok: false,
        status: 422,
        body: {
          error:
            'None of the worksheets could be identified as client data automatically. The detected worksheets are listed with the reason each was left out — choose the ones to import.',
          code: 'SHEET_SELECTION_REQUIRED',
          state: 'not-applied',
          worksheets: worksheetList(analysis),
        },
      };
    }
    return { ok: true, selections };
  }

  /** Smart import step: columns the standard mapping does not cover (custom-field candidates), profiled. */
  app.post('/api/import/session/:id/custom-columns', async (req, res, next) => {
    try {
      const owner = await resolveImportOwner(req);
      if (!owner) {
        res.status(401).json({ error: 'Unauthorized. Please log in.' });
        return;
      }
      const session = getImportSession(req.params.id, owner.ownerKey);
      if (!session) {
        res.status(404).json({ error: 'Import session not found or expired.' });
        return;
      }
      if (session.committed) {
        res.status(409).json({ error: 'Import session already committed.' });
        return;
      }
      // No worksheet name is required: the workbook is inspected here and every worksheet that holds
      // client data is read together. `sheets` / `sheetName` are optional overrides.
      const { workbook } = await inspectWorkbookBuffer(
        readSessionBuffer(session),
        session.domain,
        session.filename
      );
      const analysis = analyzeWorkbook(session.domain, workbook);
      const chosen = resolveSheetSelections(analysis, req.body ?? {});
      if (!chosen.ok) {
        res.status(chosen.status).json(chosen.body);
        return;
      }
      const planned: Array<{ a: SheetAnalysis; mapping: ColumnMapping; override: boolean }> = [];
      for (const s of chosen.selections) {
        const a = analysis.find((x) => x.name === s.name)!;
        const wide = a.kind === 'wide' && !s.mapping;
        const mapping = s.mapping ?? a.mapping;
        if (!wide) {
          const mapCheck = validateMapping(session.domain, mapping, a.headings);
          if (!mapCheck.ok) {
            res.status(400).json({ error: `${a.name}: ${mapCheck.errors.join(' ')}` });
            return;
          }
        }
        planned.push({ a, mapping, override: Boolean(s.mapping) });
      }
      // Column-per-field tabs carry custom columns; year-column (wide) tabs have none.
      const columnTabs = planned.filter((p) => !(p.a.kind === 'wide' && !p.override));
      const found = detectUnknownAcrossSheets(
        columnTabs.map((p) => ({ name: p.a.name, headings: p.a.headings, mapping: p.mapping }))
      );
      const { unknown, derived } = found;
      const sheetsOut = planned.map((p) => ({
        name: p.a.name,
        kind: p.a.kind,
        ...(p.a.kind === 'wide' && !p.override ? {} : { mapping: p.mapping }),
      }));
      const ignoredOut = analysis
        .filter((a) => !planned.some((p) => p.a.name === a.name))
        .map((a) => ({ name: a.name, reason: a.reason ?? 'Not selected.', dataRowCount: a.dataRowCount }));
      const runtime = getCustomFieldsRuntime();
      const available = runtime.gate.isServing();
      const base = {
        sheets: sheetsOut,
        ignoredSheets: ignoredOut,
        sheetsByHeading: found.sheetsByHeading,
        mixedHeadings: found.mixedHeadings,
        maxColumns: CUSTOM_IMPORT_MAX_COLUMNS,
      };
      if (!available || unknown.length === 0) {
        res.json({
          ...base,
          customFieldsAvailable: available,
          unknown,
          derived,
          profiles: [],
          definitions: [],
        });
        return;
      }
      const selectionsForParse: SheetSelection[] = planned.map((p) => ({
        name: p.a.name,
        ...(p.override ? { mapping: p.mapping } : {}),
      }));
      const parsed =
        session.domain === 'it'
          ? parseItSelection(workbook, analysis, selectionsForParse, unknown)
          : parseGstSelection(workbook, analysis, selectionsForParse, unknown);
      const definitions = await runtime.service.listDefinitions({ includeArchived: false });
      res.json({
        ...base,
        customFieldsAvailable: true,
        unknown,
        derived,
        profiles: profileColumns(unknown, parsed.customRows ?? []),
        definitions,
      });
    } catch (err) {
      next(err);
    }
  });

  /**
   * Replace mode removes every client / company that is not in the file. It only runs after the
   * caller has confirmed the exact number of records that will be removed (two-step: the first
   * request answers 409 with the number, the second repeats it with `confirmReplace`).
   * Called inside the ledger mutation, so the count is checked against the data being changed.
   */
  function assertReplaceConfirmed(
    mode: 'merge' | 'replace',
    removing: Array<{ filings?: Record<string, unknown> }>,
    kind: 'client' | 'company',
    body: unknown
  ): void {
    if (mode !== 'replace') return;
    const b = (body ?? {}) as { confirmReplace?: unknown; confirmReplaceCount?: unknown };
    const n = removing.length;
    if (b.confirmReplace === 'REPLACE' && Number(b.confirmReplaceCount) === n) return;
    const filings = removing.reduce((s, c) => s + Object.keys(c.filings ?? {}).length, 0);
    const plural = kind === 'client' ? 'clients' : 'companies';
    throw new BusinessRouteError(
      409,
      `Replace mode would permanently remove ${n} existing ${n === 1 ? kind : plural} (with ${filings} filing record(s)) that are not in the import. ` +
        `Nothing was imported. To proceed, repeat the request with "confirmReplace": "REPLACE" and "confirmReplaceCount": ${n}.`,
      {
        code: 'REPLACE_CONFIRMATION_REQUIRED',
        state: 'not-applied',
        wouldRemove: n,
        wouldRemoveFilings: filings,
      }
    );
  }

  /** Decision for invalid-PAN records on the direct IT route. Anything else is rejected, not guessed. */
  function readInvalidPanChoice(raw: unknown): 'placeholder' | 'exclude' | undefined | 'bad' {
    if (raw === undefined || raw === null || raw === '') return undefined;
    return raw === 'placeholder' || raw === 'exclude' ? raw : 'bad';
  }

  /** Validates the user's explicit import decisions (duplicates, PAN handling, acknowledgements ...). */
  function parseImportResolution(
    raw: unknown
  ): { ok: true; value: ImportResolution } | { ok: false; error: string } {
    if (raw === undefined || raw === null) return { ok: true, value: {} };
    if (typeof raw !== 'object' || Array.isArray(raw)) {
      return { ok: false, error: 'resolution must be an object.' };
    }
    const r = raw as Record<string, unknown>;
    const out: ImportResolution = {};
    if (r.duplicates !== undefined && r.duplicates !== null) {
      if (typeof r.duplicates !== 'object' || Array.isArray(r.duplicates)) {
        return { ok: false, error: 'resolution.duplicates must be an object.' };
      }
      const d: Partial<Record<DuplicateClass, (typeof DUPLICATE_MODES)[number]>> = {};
      for (const cls of DUPLICATE_CLASSES) {
        const v = (r.duplicates as Record<string, unknown>)[cls];
        if (v === undefined || v === null || v === '') continue;
        if (typeof v !== 'string' || !(DUPLICATE_MODES as string[]).includes(v)) {
          return { ok: false, error: `Invalid duplicate handling for "${cls}".` };
        }
        d[cls] = v as (typeof DUPLICATE_MODES)[number];
      }
      out.duplicates = d;
    }
    if (r.gstReceived !== undefined && r.gstReceived !== null && r.gstReceived !== '') {
      if (r.gstReceived !== 'max' && r.gstReceived !== 'sum') {
        return { ok: false, error: 'resolution.gstReceived must be "max" or "sum".' };
      }
      out.gstReceived = r.gstReceived;
    }
    if (r.gstSavedReceived !== undefined && r.gstSavedReceived !== null && r.gstSavedReceived !== '') {
      if (r.gstSavedReceived !== 'keep' && r.gstSavedReceived !== 'file') {
        return { ok: false, error: 'resolution.gstSavedReceived must be "keep" or "file".' };
      }
      out.gstSavedReceived = r.gstSavedReceived;
    }
    if (r.invalidPan !== undefined && r.invalidPan !== null && r.invalidPan !== '') {
      if (r.invalidPan !== 'placeholder' && r.invalidPan !== 'exclude') {
        return { ok: false, error: 'resolution.invalidPan must be "placeholder" or "exclude".' };
      }
      out.invalidPan = r.invalidPan;
    }
    if (r.assumeYear !== undefined && r.assumeYear !== null && r.assumeYear !== '') {
      const p = parseAssessmentYear(String(r.assumeYear));
      if (!p.ok) {
        return { ok: false, error: 'resolution.assumeYear is not a valid assessment year (e.g. AY 2024-25).' };
      }
      out.assumeYear = p.value;
    }
    if (r.acknowledged !== undefined && r.acknowledged !== null) {
      if (
        !Array.isArray(r.acknowledged) ||
        r.acknowledged.length > 30 ||
        !r.acknowledged.every((c) => typeof c === 'string' && /^[a-z_]{1,40}:[0-9a-f]{8}$/.test(c))
      ) {
        return {
          ok: false,
          error:
            'resolution.acknowledged must be a list of acknowledgement tokens (code:digest) copied from the review.',
        };
      }
      out.acknowledged = [...new Set(r.acknowledged as string[])].sort((a, b) =>
        a.localeCompare(b)
      );
    }
    return { ok: true, value: out };
  }

  app.post('/api/import/session/:id/validate', async (req, res, next) => {
    try {
      const owner = await resolveImportOwner(req);
      if (!owner) {
        res.status(401).json({ error: 'Unauthorized. Please log in.' });
        return;
      }
      const session = getImportSession(req.params.id, owner.ownerKey);
      if (!session) {
        res.status(404).json({ error: 'Import session not found or expired.' });
        return;
      }
      if (session.committed) {
        res.status(409).json({ error: 'Import session already committed.' });
        return;
      }

      const resolutionParsed = parseImportResolution(req.body?.resolution);
      if (!resolutionParsed.ok) {
        res.status(400).json({ error: resolutionParsed.error });
        return;
      }
      const resolution = resolutionParsed.value;
      const policies: ImportPolicies = {
        mode: req.body?.mode === 'replace' ? 'replace' : 'merge',
        onConflict: req.body?.onConflict === 'skip' ? 'skip' : 'update',
      };

      const buffer = readSessionBuffer(session);
      const { workbook } = await inspectWorkbookBuffer(buffer, session.domain, session.filename);
      const analysis = analyzeWorkbook(session.domain, workbook);

      // Which tabs: an explicit `sheets` list, a single legacy `sheetName` + `mapping`,
      // or neither (= every tab that holds client data). No data tab is skipped silently.
      const chosenSheets = resolveSheetSelections(analysis, req.body ?? {});
      if (!chosenSheets.ok) {
        res.status(chosenSheets.status).json(chosenSheets.body);
        return;
      }
      const selections: SheetSelection[] = chosenSheets.selections;
      const planned: Array<{ a: SheetAnalysis; mapping: ColumnMapping }> = [];
      for (const s of selections) {
        const a = analysis.find((x) => x.name === s.name)!;
        const mapping = s.mapping ?? a.mapping;
        const wide = a.kind === 'wide' && !s.mapping;
        if (!wide) {
          const mapCheck = validateMapping(session.domain, mapping, a.headings);
          if (!mapCheck.ok) {
            res.status(400).json({ error: `${a.name}: ${mapCheck.errors.join(' ')}` });
            return;
          }
        }
        planned.push({ a, mapping });
      }
      const primary = planned[0];
      const mapping = primary.mapping;
      const sheetName = primary.a.name;
      const primaryHeadings = primary.a.headings;
      // Column-per-field worksheets (year-column tabs carry no custom columns).
      const customSheets = planned
        .filter((p) => !(p.a.kind === 'wide' && !selections.find((s) => s.name === p.a.name)?.mapping))
        .map((p) => ({ name: p.a.name, headings: p.a.headings, mapping: p.mapping }));

      // Smart import: optional per-column decisions for columns the standard mapping does not cover.
      const customReq = req.body?.custom;
      let customDecisions: ColumnDecision[] | null = null;
      if (customReq !== undefined && customReq !== null) {
        if (
          typeof customReq !== 'object' ||
          !Array.isArray(customReq.decisions) ||
          customReq.decisions.length > 400 ||
          !customReq.decisions.every(isColumnDecision)
        ) {
          res.status(400).json({ error: 'Invalid custom column decisions.' });
          return;
        }
        customDecisions = customReq.decisions as ColumnDecision[];
        if (customDecisions.some((d) => d.action === 'exclude') && customReq.confirmExclusions !== true) {
          res.status(400).json({
            error: 'Confirm that the excluded columns should not be imported (confirmExclusions: true).',
          });
          return;
        }
        if (!getCustomFieldsRuntime().gate.isServing()) {
          res.status(409).json({ error: 'Custom fields are not available right now. Try again shortly.' });
          return;
        }
      }
      const customHeadings = (customDecisions ?? []).filter((d) => d.action !== 'exclude').map((d) => d.heading);

      const ledger = await loadBusinessLedger();
      const planFp = planned
        .map((p) => `${p.a.name}:${p.a.kind === 'wide' && !selections.find((s) => s.name === p.a.name)?.mapping ? 'wide' : mappingFingerprint(p.mapping)}`)
        .join('||');
      const resFp = crypto.createHash('sha256').update(JSON.stringify(resolution)).digest('hex').slice(0, 16);
      const baseFp = `${planFp}|res:${resFp}`;
      const fp = customDecisions
        ? `${baseFp}|cf:${crypto
            .createHash('sha256')
            .update(JSON.stringify(customDecisions))
            .digest('hex')
            .slice(0, 16)}`
        : baseFp;

      /** Columns of the file that were not mapped (custom-field columns are not "lost"). */
      const publicReconciliation = <T extends { unmappedColumns: Array<{ sheet: string; headings: string[] }> }>(
        rec: T
      ): T => ({
        ...rec,
        unmappedColumns: rec.unmappedColumns
          .map((u) => ({ ...u, headings: u.headings.filter((h) => !customHeadings.includes(h)) }))
          .filter((u) => u.headings.length > 0),
      });

      if (session.domain === 'it') {
        const parsed = parseItSelection(workbook, analysis, selections, customHeadings, resolution);
        const validated = validateItImport(
          parsed,
          ledger,
          policies,
          primaryHeadings,
          mapping,
          resolution
        );
        validated.reconciliation = publicReconciliation(validated.reconciliation);
        let customPreview: ReturnType<typeof draftPreview> | undefined;
        let customDraft: CustomImportDraft | undefined;
        const itCustomRows = (parsed.customRows ?? []).map((r) => ({ ...r, parent: normalizePanInput(r.parent) }));
        if (customDecisions) {
          const parents = new Set<string>();
          const periods = new Set<string>();
          for (const c of validated.clients) {
            parents.add(c.pan);
            for (const ay of Object.keys(c.filings || {})) periods.add(`${c.pan}\u0001${ay}`);
          }
          const built = await buildSessionCustomDraft({
            domain: 'it',
            decisions: customDecisions,
            sheets: customSheets,
            rows: itCustomRows,
            parents,
            periods,
          });
          if (!built.ok) {
            res.status(400).json({ error: built.errors.join(' '), errors: built.errors });
            return;
          }
          customDraft = built.draft;
          customPreview = draftPreview(built.draft);
        }
        // Required / invalid custom values: every applicable record is checked; nothing is skipped silently.
        const itChecks = await runImportCustomChecks({
          domain: 'it',
          ledger,
          draft: customDraft ?? null,
          rows: itCustomRows,
          targets: itImportTargets(validated.clients, ledger, policies.onConflict),
        });
        updateImportSession(session.id, {
          sheetName,
          mapping,
          mappingFingerprint: fp,
          policies,
          validatedIt: validated,
          validatedGst: undefined,
          passwordsByUserId: undefined,
          customDraft,
          customRows: itChecks ? itCustomRows : undefined,
          customBlocked: Boolean(itChecks?.blocked),
        });
        res.json({
          domain: 'it',
          custom: customPreview,
          customChecks: itChecks ?? undefined,
          canCommit: canCommit('it', validated) && !itChecks?.blocked,
          mappingFingerprint: fp,
          policies,
          resolution,
          reconciliation: validated.reconciliation,
          preview: anonymizeItPreview(validated),
          issues: publicIssues(validated.issues),
          parseStats: {
            rowsRead: parsed.rowsRead,
            rowsSkipped: parsed.rowsSkipped,
            duplicateFilingRows: parsed.duplicateFilingRows,
          },
          policyNotes: [
            'Merge keeps clients not in the file; Replace removes IT clients absent from the file (GST untouched).',
            'On conflict: update overwrites filings; skip leaves existing filings unchanged.',
            'Outstanding balances are recalculated as fees − received on commit.',
            'Portal passwords are never shown in preview and are encrypted at rest on commit.',
            'Unknown Excel columns are listed and not silently discarded.',
          ],
        });
        return;
      }

      const parsed = parseGstSelection(workbook, analysis, selections, customHeadings, resolution);
      const validated = validateGstImport(
        parsed,
        ledger,
        policies,
        primaryHeadings,
        mapping,
        resolution
      );
      validated.reconciliation = publicReconciliation(validated.reconciliation);
      let customPreview: ReturnType<typeof draftPreview> | undefined;
      let customDraft: CustomImportDraft | undefined;
      const gstCustomRows = parsed.customRows ?? [];
      if (customDecisions) {
        const parents = new Set<string>();
        const periods = new Set<string>();
        for (const c of validated.companies) {
          const key = c.userId.toLowerCase();
          parents.add(key);
          for (const m of Object.keys(c.filings || {})) periods.add(`${key}\u0001${m}`);
        }
        const built = await buildSessionCustomDraft({
          domain: 'gst',
          decisions: customDecisions,
          sheets: customSheets,
          rows: gstCustomRows,
          parents,
          periods,
        });
        if (!built.ok) {
          res.status(400).json({ error: built.errors.join(' '), errors: built.errors });
          return;
        }
        customDraft = built.draft;
        customPreview = draftPreview(built.draft);
      }
      const gstChecks = await runImportCustomChecks({
        domain: 'gst',
        ledger,
        draft: customDraft ?? null,
        rows: gstCustomRows,
        targets: gstImportTargets(validated.companies, ledger, policies.onConflict),
      });
      updateImportSession(session.id, {
        sheetName,
        mapping,
        mappingFingerprint: fp,
        policies,
        validatedGst: validated,
        validatedIt: undefined,
        passwordsByUserId: validated.passwordsByUserId,
        customDraft,
        customRows: gstChecks ? gstCustomRows : undefined,
        customBlocked: Boolean(gstChecks?.blocked),
      });
      res.json({
        domain: 'gst',
        custom: customPreview,
        customChecks: gstChecks ?? undefined,
        canCommit: canCommit('gst', validated) && !gstChecks?.blocked,
        mappingFingerprint: fp,
        policies,
        resolution,
        reconciliation: validated.reconciliation,
        preview: anonymizeGstPreview(validated),
        issues: publicIssues(validated.issues),
        parseStats: {
          rowsRead: parsed.rowsRead,
          rowsSkipped: parsed.rowsSkipped,
          duplicateFilingRows: parsed.duplicateFilingRows,
        },
        policyNotes: [
          'Merge keeps companies not in the file; Replace removes GST companies absent from the file (IT untouched).',
          'On conflict: update overwrites filings; skip leaves existing filings unchanged.',
          'GST filing totals are recalculated as fees + interest + tax on commit.',
          'Portal passwords are never shown in preview and are encrypted at rest on commit.',
          'Unknown Excel columns are listed and not silently discarded.',
        ],
      });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/import/session/:id/commit', async (req, res, next) => {
    try {
      const owner = await resolveImportOwner(req);
      if (!owner) {
        res.status(401).json({ error: 'Unauthorized. Please log in.' });
        return;
      }
      const session = getImportSession(req.params.id, owner.ownerKey);
      if (!session) {
        res.status(404).json({ error: 'Import session not found or expired.' });
        return;
      }
      if (req.body?.confirm !== true) {
        res.status(400).json({ error: 'Explicit confirm: true is required.' });
        return;
      }
      const fp = String(req.body?.mappingFingerprint || '');
      if (!session.mappingFingerprint || fp !== session.mappingFingerprint) {
        res.status(409).json({
          error:
            'Mapping fingerprint mismatch. Re-validate before committing.',
        });
        return;
      }
      if (!session.policies) {
        res.status(400).json({ error: 'Validate the import before committing.' });
        return;
      }

      const orgKey = owner.orgKey;
      const result = await withOrgImportLock(orgKey, async () => {
        let backupFile = '';
        let report = {
          clientsCreated: 0,
          clientsUpdated: 0,
          filingsAdded: 0,
          filingsUpdated: 0,
          filingsSkipped: 0,
        };
        // Filings that already exist and stay untouched ("skip existing"): custom values must not be applied to them.
        const keptFilings = new Set<string>();
        // Totals proven at commit: what the file implies vs what the ledger holds afterwards.
        let expectedIt: Record<string, number> = {};
        let committedIt: Record<string, number> = {};
        let expectedGst: Record<string, number> = {};
        let committedGst: Record<string, number> = {};

        // Required / invalid custom-field values are re-checked against the CURRENT ledger and
        // stored values right before anything is written: a blocked import writes nothing.
        if (session.customRows !== undefined) {
          const fresh = await loadBusinessLedger();
          const policies = session.policies!;
          const itPayload = session.domain === 'it' ? session.validatedIt : undefined;
          const gstPayload = session.domain === 'gst' ? session.validatedGst : undefined;
          if (itPayload || gstPayload) {
            const checks = await runImportCustomChecks({
              domain: session.domain,
              ledger: fresh,
              draft: session.customDraft ?? null,
              rows: session.customRows,
              targets: itPayload
                ? itImportTargets(itPayload.clients, fresh, policies.onConflict)
                : gstImportTargets(gstPayload!.companies, fresh, policies.onConflict),
            });
            if (checks?.blocked) {
              throw new BusinessRouteError(422, customChecksBlockedBody(checks).error, customChecksBlockedBody(checks));
            }
            if (session.customBlocked) {
              throw new BusinessRouteError(409, 'The custom-field problems found earlier no longer apply. Re-validate the import before committing.');
            }
          }
        }

        if (session.domain === 'it') {
          const payload = session.validatedIt;
          if (payload && !payload.reconciliation.canCommit) {
            throw new BusinessRouteError(
              409,
              'The import still has unresolved items (see the review). Nothing was imported.',
              {
                code: 'RECONCILIATION_BLOCKED',
                state: 'not-applied',
                blockers: payload.reconciliation.blockers.filter((b) => !b.resolved),
              }
            );
          }
          if (!payload || !canCommit('it', payload)) {
            throw new BusinessRouteError(
              400,
              'No valid IT records to import. Re-validate first.'
            );
          }
          const { saved, custom } = await mutateBusinessLedgerEx((state) => {
            if (session.policies!.mode === 'replace') {
              const filePans = new Set(payload.clients.map((c) => c.pan.toUpperCase()));
              assertReplaceConfirmed(
                'replace',
                state.clients.filter((c) => !filePans.has(c.pan.toUpperCase())),
                'client',
                req.body
              );
            }
            backupFile = maybeBackupLedgerFile('pre-excel-import-it');
            keptFilings.clear();
            if (session.customDraft && session.policies!.onConflict === 'skip') {
              for (const c of payload.clients) {
                const existing = state.clients.find((x) => x.pan.toUpperCase() === c.pan.toUpperCase());
                for (const ay of Object.keys(c.filings || {})) {
                  if (existing?.filings?.[ay]) keptFilings.add(`${c.pan}\u0001${ay}`);
                }
              }
            }
            const clients = payload.clients.map((c) => {
              let passwordEnc: string | undefined;
              if (c.password && !isUnsetPortalPassword(c.password)) {
                passwordEnc = persistPasswordFields(c.password, {}, {
                  required: false,
                }).passwordEnc;
              }
              const { password: _pw, ...rest } = c;
              return { ...rest, passwordEnc };
            });
            // What the touched filings MUST add up to, computed from the ledger as it is now.
            expectedIt = expectedItTotals(state, clients, session.policies!);
            report = applyItImportToLedger(state, clients, session.policies!, {
              newId: () => `cli-${crypto.randomUUID().slice(0, 8)}`,
            });
            committedIt = actualItTotals(state, clients);
            const bad = compareTotals(expectedIt, committedIt, { fees: 'Fees', received: 'Received' });
            if (bad.length) {
              // Nothing is saved: throwing here aborts the ledger write.
              throw new BusinessRouteError(
                500,
                'Import verification failed: the saved totals did not match the file. Nothing was imported.',
                { code: 'IMPORT_VERIFICATION_FAILED', state: 'not-applied', mismatches: bad }
              );
            }
            return state;
          }, session.customDraft ? { customImport: { draft: session.customDraft, keptFilings } } : {});
          return {
            saved,
            report,
            backupFile,
            totals: {
              parsed: Object.fromEntries(payload.reconciliation.fields.map((f) => [f.key, f.parsed])),
              expected: expectedIt,
              committed: committedIt,
            },
            custom: session.customDraft && custom ? customImportResponse(custom, session.customDraft) : undefined,
          };
        }

        const payload = session.validatedGst;
        if (payload && !payload.reconciliation.canCommit) {
          throw new BusinessRouteError(
            409,
            'The import still has unresolved items (see the review). Nothing was imported.',
            {
              code: 'RECONCILIATION_BLOCKED',
              state: 'not-applied',
              blockers: payload.reconciliation.blockers.filter((b) => !b.resolved),
            }
          );
        }
        if (!payload || !canCommit('gst', payload)) {
          throw new BusinessRouteError(
            400,
            'No valid GST records to import. Re-validate first.'
          );
        }
        const passwords = session.passwordsByUserId || {};
        // The user's explicit choice for a saved Received total that differs from the file (default: keep).
        const receivedChoice = payload.reconciliation.resolution.gstSavedReceived ?? 'keep';
        const { saved, custom } = await mutateBusinessLedgerEx((state) => {
          if (session.policies!.mode === 'replace') {
            const fileUsers = new Set(payload.companies.map((c) => c.userId.toLowerCase()));
            assertReplaceConfirmed(
              'replace',
              state.gstClients.filter((c) => !fileUsers.has(c.userId.toLowerCase())),
              'company',
              req.body
            );
          }
          backupFile = maybeBackupLedgerFile('pre-excel-import-gst');
          keptFilings.clear();
          if (session.customDraft && session.policies!.onConflict === 'skip') {
            for (const c of payload.companies) {
              const existing = state.gstClients.find((x) => x.userId.toLowerCase() === c.userId.toLowerCase());
              for (const m of Object.keys(c.filings || {})) {
                if (existing?.filings?.[m]) keptFilings.add(`${c.userId.toLowerCase()}\u0001${m}`);
              }
            }
          }
          const incoming = payload.companies.map((c) => {
            let passwordEnc: string | undefined;
            const plain = passwords[c.userId];
            if (plain) {
              const fields = persistPasswordFields(plain, {}, { required: false });
              passwordEnc = fields.passwordEnc;
            }
            return {
              userId: c.userId,
              companyName: c.companyName,
              phone: c.phone,
              referenceNumber: c.referenceNumber,
              remark: c.remark,
              totalReceived: c.totalReceived,
              filings: c.filings,
              passwordEnc,
            };
          });
          // Months the validated payload already left out (saved twice under two spellings) are gone from
          // `incoming`. A conflict that only exists NOW means the ledger changed since the review.
          const newConflicts = findGstAliasConflicts(state, incoming).filter((a) => a.touchedByFile);
          if (newConflicts.length > 0) {
            throw new BusinessRouteError(
              409,
              'The ledger now holds months saved twice under different spellings that were not part of the review. Nothing was imported. Re-validate the import.',
              { code: 'GST_ALIAS_CONFLICT', state: 'not-applied', conflicts: newConflicts.length }
            );
          }
          expectedGst = expectedGstTotals(state, incoming, session.policies!, receivedChoice);
          const protectedBefore = snapshotGstProtected(state, incoming);
          report = applyGstImportToLedger(state, incoming, session.policies!, {
            newId: () => `gst-${crypto.randomUUID().slice(0, 8)}`,
            receivedChoice,
          });
          committedGst = actualGstTotals(state, incoming);
          const bad = [
            ...compareTotals(expectedGst, committedGst, {
              fees: 'Fees',
              interest: 'Interest',
              tax: 'Tax',
              billed: 'Total billed',
              receivedPool: 'Received (company totals)',
            }),
            ...verifyGstProtected(protectedBefore, state, incoming, receivedChoice),
          ];
          if (bad.length) {
            // Nothing is saved: throwing here aborts the ledger write.
            throw new BusinessRouteError(
              500,
              'Import verification failed: the saved totals did not match the file, or saved payments would have changed. Nothing was imported.',
              { code: 'IMPORT_VERIFICATION_FAILED', state: 'not-applied', mismatches: bad }
            );
          }
          return state;
        }, session.customDraft ? { customImport: { draft: session.customDraft, keptFilings } } : {});
        return {
          saved,
          report,
          backupFile,
          totals: {
            parsed: Object.fromEntries(payload.reconciliation.fields.map((f) => [f.key, f.parsed])),
            expected: expectedGst,
            committed: committedGst,
          },
          custom: session.customDraft && custom ? customImportResponse(custom, session.customDraft) : undefined,
        };
      });

      markSessionCommitted(session.id);
      res.json({
        ledger: result.saved,
        custom: result.custom,
        totals: result.totals,
        report: {
          ...result.report,
          backupFile: result.backupFile,
          domain: session.domain,
          note:
            session.domain === 'it'
              ? 'IT import committed. Outstanding balances stored as fees − received.'
              : 'GST import committed. Portal passwords encrypted when provided.',
        },
      });
    } catch (err) {
      if (err instanceof BusinessRouteError) {
        res.status(err.status).json({ ...err.payload, error: err.message });
        return;
      }
      if (err instanceof CustomFieldsNotReadyError) {
        res.status(err.status).json({
          error: err.message,
          state: 'not-applied',
          detail: 'Nothing was imported: neither the ledger nor any custom field value was changed.',
        });
        return;
      }
      next(err);
    }
  });

  app.delete('/api/import/session/:id', async (req, res, next) => {
    try {
      const owner = await resolveImportOwner(req);
      if (!owner) {
        res.status(401).json({ error: 'Unauthorized. Please log in.' });
        return;
      }
      const ok = deleteImportSession(req.params.id, owner.ownerKey);
      res.json({ deleted: ok });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/import/it', async (req, res, next) => {
  try {
    try {
      const mode = req.body?.mode === 'replace' ? 'replace' : 'merge';
      const onConflict = req.body?.onConflict === 'skip' ? 'skip' : 'update';
      const clientsIn = req.body?.clients;
      const seedYears = Array.isArray(req.body?.assessmentYears)
        ? (req.body.assessmentYears as unknown[])
            .map((y) => String(y ?? '').trim())
            .filter(Boolean)
            .slice(0, 40)
        : [];

      if (!Array.isArray(clientsIn)) {
        res.status(400).json({ error: 'clients must be an array.' });
        return;
      }
      if (clientsIn.length > 20000) {
        res.status(400).json({ error: 'Too many clients (max 20000).' });
        return;
      }
      const invalidPanChoice = readInvalidPanChoice(req.body?.invalidPan);
      if (invalidPanChoice === 'bad') {
        res.status(400).json({ error: 'invalidPan must be "placeholder" or "exclude".' });
        return;
      }

      // Strict reading of the payload: every problem names the client, year and field.
      // Nothing is repaired silently and nothing is written when anything is wrong.
      const itDirectLedger = await loadBusinessLedger();
      const prepared = prepareDirectItClients(clientsIn, {
        invalidPan: invalidPanChoice,
        existingPans: new Set(itDirectLedger.clients.map((c) => c.pan.toUpperCase())),
      });
      const incoming = prepared.incoming;
      const invalidPanRows = prepared.invalidPans;
      if (prepared.problems.length) {
        res.status(422).json({
          error: `Import rejected: ${prepared.problems.length} problem(s) found in the request. Nothing was imported.`,
          code: 'IMPORT_INVALID_VALUES',
          state: 'not-applied',
          problemCount: prepared.problems.length,
          problems: prepared.problems.slice(0, 50),
        });
        return;
      }

      // Required custom fields: this layout carries no custom values, so a record that would be
      // created (or already exists) without a required value blocks the import. Nothing is written.
      const itDirectChecks = await runImportCustomChecks({
        domain: 'it',
        ledger: itDirectLedger,
        draft: null,
        rows: [],
        targets: itImportTargets(incoming, itDirectLedger, onConflict, (c) => maskName(c.name ?? '')),
      });
      if (itDirectChecks?.blocked) {
        res.status(422).json(customChecksBlockedBody(itDirectChecks, true));
        return;
      }

      let backupFile = '';
      let clientsCreated = 0;
      let clientsUpdated = 0;
      let filingsAdded = 0;
      let filingsUpdated = 0;
      let filingsSkipped = 0;
      let expectedTotals: Record<string, number> = {};
      let committedTotals: Record<string, number> = {};
      const requestedTotals = { fees: 0, received: 0 };
      for (const c of incoming) {
        for (const f of Object.values(c.filings)) {
          requestedTotals.fees += f.fees;
          requestedTotals.received += f.received;
        }
      }

      const saved = await mutateBusinessLedger((state) => {
        // Replace mode deletes clients that are not in the request: only after explicit confirmation.
        if (mode === 'replace') {
          const filePans = new Set(incoming.map((c) => c.pan.toUpperCase()));
          assertReplaceConfirmed(
            'replace',
            state.clients.filter((c) => !filePans.has(c.pan.toUpperCase())),
            'client',
            req.body
          );
        }
        backupFile = maybeBackupLedgerFile();
        const clients = incoming.map((c) => {
          let passwordEnc: string | undefined;
          if (c.password && !isUnsetPortalPassword(c.password)) {
            passwordEnc = persistPasswordFields(c.password, {}, {
              required: false,
            }).passwordEnc;
          }
          return {
            pan: c.pan,
            name: c.name,
            phone: c.phone,
            otherMobiles: c.otherMobiles,
            nameVariants: c.nameVariants,
            referenceNumber: c.referenceNumber,
            remark: c.remark,
            passwordEnc,
            filings: Object.fromEntries(
              Object.entries(c.filings).map(([ay, f]) => [
                ay,
                {
                  assessmentYear: ay,
                  filingDate: f.filingDate,
                  fees: f.fees,
                  received: f.received,
                  outstanding: null,
                  paymentType: f.paymentType,
                  paymentReceiveDate: f.paymentReceiveDate,
                  ...(f.mobile ? { mobile: f.mobile } : {}),
                  ...(f.reference ? { reference: f.reference } : {}),
                  ...(f.companyName ? { companyName: f.companyName } : {}),
                  ...(f.blankFields ? { blankFields: f.blankFields } : {}),
                  ...(f.updateOnly ? { updateOnly: true } : {}),
                  sourceRow: 0,
                },
              ])
            ),
          };
        });
        // Same post-save proof as the session import: what these filings MUST add up to, computed from
        // the ledger as it is now, against what the ledger holds after the change. A difference aborts
        // the ledger write, so nothing is saved.
        expectedTotals = expectedItTotals(state, clients, { mode, onConflict });
        const report = applyItImportToLedger(
          state,
          clients,
          { mode, onConflict },
          {
            newId: () => `cli-${crypto.randomUUID().slice(0, 8)}`,
            seedYears,
          }
        );
        committedTotals = actualItTotals(state, clients);
        const bad = compareTotals(expectedTotals, committedTotals, { fees: 'Fees', received: 'Received' });
        if (bad.length) {
          throw new BusinessRouteError(
            500,
            'Import verification failed: the saved totals did not match the request. Nothing was imported.',
            { code: 'IMPORT_VERIFICATION_FAILED', state: 'not-applied', mismatches: bad }
          );
        }
        clientsCreated = report.clientsCreated;
        clientsUpdated = report.clientsUpdated;
        filingsAdded = report.filingsAdded;
        filingsUpdated = report.filingsUpdated;
        filingsSkipped = report.filingsSkipped;
        return state;
      });
      const excluded = invalidPanRows.filter((r) => r.action === 'excluded').length;
      const placeholders = invalidPanRows.filter((r) => r.action === 'placeholder-assigned').length;
      res.json({
        ledger: saved,
        totals: {
          requested: { fees: Math.round(requestedTotals.fees * 100) / 100, received: Math.round(requestedTotals.received * 100) / 100 },
          expected: expectedTotals,
          committed: committedTotals,
        },
        report: {
          clientsCreated,
          clientsUpdated,
          filingsAdded,
          filingsUpdated,
          filingsSkipped,
          backupFile,
          invalidPanCount: invalidPanRows.length,
          invalidPanRows: invalidPanRows.map((r) => ({
            row: r.row,
            pan: r.pan,
            name: r.name,
            action: r.action,
            ...(r.assignedPan ? { assignedPan: r.assignedPan } : {}),
            amounts: r.amounts,
            reason:
              r.action === 'excluded'
                ? 'PAN missing/invalid — record NOT imported.'
                : 'PAN missing/invalid — imported under a generated placeholder id; correct the PAN afterwards.',
          })),
          note:
            invalidPanRows.length === 0
              ? 'IT import committed.'
              : `Records with a missing or invalid PAN: ${excluded} left out, ${placeholders} imported under a generated placeholder id (see invalidPanRows). Existing ledger clients were not deleted or rewritten because of PAN format.`,
        },
      });
    } catch (err) {
      if (err instanceof BusinessRouteError) {
        res.status(err.status).json({ ...err.payload, error: err.message });
        return;
      }
      console.error('IT import failed', err);
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Import failed.',
      });
    }
  } catch (err) { next(err); }
  });

  app.post('/api/import/gst', async (req, res, next) => {
  try {
    try {
      const mode = req.body?.mode === 'replace' ? 'replace' : 'merge';
      const onConflict = req.body?.onConflict === 'skip' ? 'skip' : 'update';
      const companiesIn = req.body?.companies;

      if (!Array.isArray(companiesIn)) {
        res.status(400).json({ error: 'companies must be an array.' });
        return;
      }
      if (companiesIn.length > 20000) {
        res.status(400).json({ error: 'Too many companies (max 20000).' });
        return;
      }
      const rcv = req.body?.gstSavedReceived;
      if (rcv !== undefined && rcv !== null && rcv !== '' && rcv !== 'keep' && rcv !== 'file') {
        res.status(400).json({ error: 'gstSavedReceived must be "keep" or "file".' });
        return;
      }
      // What to do when a saved legacy Received total differs from a positive figure in the request.
      // Never replaced unless the caller says so.
      const receivedChoice: 'keep' | 'file' = rcv === 'file' ? 'file' : 'keep';

      // Strict reading of the payload: every problem names the company, month and field.
      const prepared = prepareDirectGstCompanies(companiesIn);
      const incoming = prepared.incoming;
      if (prepared.problems.length) {
        res.status(422).json({
          error: `Import rejected: ${prepared.problems.length} problem(s) found in the request. Nothing was imported.`,
          code: 'IMPORT_INVALID_VALUES',
          state: 'not-applied',
          problemCount: prepared.problems.length,
          problems: prepared.problems.slice(0, 50),
        });
        return;
      }

      // Required custom fields (see the IT route): nothing is written when a record would lack one.
      const gstDirectLedger = await loadBusinessLedger();
      const gstDirectChecks = await runImportCustomChecks({
        domain: 'gst',
        ledger: gstDirectLedger,
        draft: null,
        rows: [],
        targets: gstImportTargets(incoming, gstDirectLedger, onConflict, (c) => maskName(c.companyName ?? '')),
      });
      if (gstDirectChecks?.blocked) {
        res.status(422).json(customChecksBlockedBody(gstDirectChecks, true));
        return;
      }

      let backupFile = '';
      let clientsCreated = 0;
      let clientsUpdated = 0;
      let filingsAdded = 0;
      let filingsUpdated = 0;
      let filingsSkipped = 0;
      let monthKeysNormalised = 0;
      let receivedNotApplied = 0;
      let aliasConflictsSkipped = 0;
      let expectedTotals: Record<string, number> = {};
      let committedTotals: Record<string, number> = {};

      const saved = await mutateBusinessLedger((state) => {
        // Replace mode deletes companies that are not in the request: only after explicit confirmation.
        if (mode === 'replace') {
          const fileUsers = new Set(incoming.map((c) => c.userId.toLowerCase()));
          assertReplaceConfirmed(
            'replace',
            state.gstClients.filter((c) => !fileUsers.has(c.userId.toLowerCase())),
            'company',
            req.body
          );
        }
        // A company that already holds one month under two spellings has two separate entries for it.
        // They are never merged or picked between: the caller must explicitly agree to leave those
        // months out (the saved entries stay exactly as they are).
        const conflicts = findGstAliasConflicts(state, incoming).filter((a) => a.touchedByFile);
        if (conflicts.length > 0 && req.body?.skipAliasConflicts !== true) {
          throw new BusinessRouteError(
            409,
            `${conflicts.length} month(s) are already saved twice under different spellings in the ledger, so the request cannot be applied to them safely. ` +
              'Nothing was imported. Fix the ledger, or repeat the request with "skipAliasConflicts": true to import everything except those months.',
            {
              code: 'GST_ALIAS_CONFLICT',
              state: 'not-applied',
              conflicts: conflicts.slice(0, 50).map((a) => ({
                userId: a.userId,
                month: a.month,
                savedAs: a.keys,
              })),
            }
          );
        }
        backupFile = maybeBackupLedgerFile();
        const prepared2 = withoutConflictedMonths(
          incoming.map((inc) => {
            let passwordEnc: string | undefined;
            if (inc.password && !isUnsetPortalPassword(inc.password)) {
              passwordEnc = persistPasswordFields(inc.password, {}, {
                required: false,
              }).passwordEnc;
            }
            return {
              userId: inc.userId,
              companyName: inc.companyName,
              phone: inc.phone,
              referenceNumber: inc.referenceNumber,
              remark: inc.remark,
              totalReceived: inc.totalReceived,
              filings: inc.filings,
              passwordEnc,
            };
          }),
          conflicts
        );
        aliasConflictsSkipped = conflicts.length;
        const policies = { mode, onConflict } as const;
        expectedTotals = expectedGstTotals(state, prepared2, policies, receivedChoice);
        const protectedBefore = snapshotGstProtected(state, prepared2);
        const report = applyGstImportToLedger(
          state,
          prepared2,
          policies,
          { newId: () => `gst-${crypto.randomUUID().slice(0, 8)}`, receivedChoice }
        );
        committedTotals = actualGstTotals(state, prepared2);
        const bad = [
          ...compareTotals(expectedTotals, committedTotals, {
            fees: 'Fees',
            interest: 'Interest',
            tax: 'Tax',
            billed: 'Total billed',
            receivedPool: 'Received (company totals)',
          }),
          ...verifyGstProtected(protectedBefore, state, prepared2, receivedChoice),
        ];
        if (bad.length) {
          throw new BusinessRouteError(
            500,
            'Import verification failed: the saved totals did not match the request, or saved payments would have changed. Nothing was imported.',
            { code: 'IMPORT_VERIFICATION_FAILED', state: 'not-applied', mismatches: bad }
          );
        }
        clientsCreated = report.clientsCreated;
        clientsUpdated = report.clientsUpdated;
        filingsAdded = report.filingsAdded;
        filingsUpdated = report.filingsUpdated;
        filingsSkipped = report.filingsSkipped;
        monthKeysNormalised = report.monthKeysNormalised ?? 0;
        receivedNotApplied = report.receivedNotApplied ?? 0;
        return state;
      });
      res.json({
        ledger: saved,
        totals: { expected: expectedTotals, committed: committedTotals },
        report: {
          clientsCreated,
          clientsUpdated,
          filingsAdded,
          filingsUpdated,
          filingsSkipped,
          monthKeysNormalised,
          receivedNotApplied,
          aliasConflictsSkipped,
          backupFile,
          ...(receivedNotApplied
            ? {
                note:
                  `${receivedNotApplied} company(ies): the request's Received figure was NOT applied ` +
                  '(payment-accounting companies keep their payment lines; a different saved total is kept unless "gstSavedReceived": "file" is sent).',
              }
            : {}),
        },
      });
    } catch (err) {
      if (err instanceof BusinessRouteError) {
        res.status(err.status).json({ ...err.payload, error: err.message });
        return;
      }
      console.error('GST import failed', err);
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Import failed.',
      });
    }
  } catch (err) { next(err); }
  });

  // ---------- GST Routes ----------

  app.post('/api/gst/months', async (req, res, next) => {
  try {
    const month = String(req.body?.month || '').trim();
    if (!month) {
      res.status(400).json({ error: 'Month is required.' });
      return;
    }
    const saved = await mutateBusinessLedger((state) => {
    state.gstMonths = sortMonths([...state.gstMonths, month]);
        return state;
    });
    res.json(saved);
  } catch (err) { next(err); }
  });

  app.post('/api/gst/clients', async (req, res, next) => {
  try {
    const companyRes = validateRequiredText(
      req.body?.companyName,
      'Company Name',
      'companyName'
    );
    const userRes = validateRequiredText(req.body?.userId, 'User ID', 'userId');
    const password = String(req.body?.password || '').trim();
    const phoneRes = validateRequiredPhone(req.body?.phone);
    const refRes = validateRequiredText(
      req.body?.referenceNumber,
      'Ref No',
      'referenceNumber'
    );
    const remarkRes = validateRequiredText(req.body?.remark, 'Remark', 'remark');

    if (!companyRes.ok) {
      res.status(400).json({ error: companyRes.error });
      return;
    }
    if (!userRes.ok) {
      res.status(400).json({ error: userRes.error });
      return;
    }
    if (!password) {
      res.status(400).json({ error: 'Company Name, User ID, and Password are mandatory.' });
      return;
    }
    if (!phoneRes.ok) {
      res.status(400).json({ error: phoneRes.error });
      return;
    }
    if (!refRes.ok) {
      res.status(400).json({ error: refRes.error });
      return;
    }
    if (!remarkRes.ok) {
      res.status(400).json({ error: remarkRes.error });
      return;
    }

    const filingsIn =
      req.body?.filings && typeof req.body.filings === 'object'
        ? (req.body.filings as Record<string, Partial<GstMonthlyFiling>>)
        : {};
    const filingKeys = Object.keys(filingsIn).filter((m) => m.trim());
    if (filingKeys.length === 0) {
      res.status(400).json({ error: 'Monthly Filing is required.' });
      return;
    }

    let passwordFields: { passwordEnc?: string };
    try {
      passwordFields = persistPasswordFields(password, {}, { required: true });
    } catch (err) {
      res.status(503).json({
        error: err instanceof Error ? err.message : 'Unable to store portal password.',
      });
      return;
    }

    let createdGst: GstClientRecord | null = null;
    const saved = await mutateBusinessLedger((state) => {
    const now = new Date().toISOString();

    const filings: Record<string, GstMonthlyFiling> = {};
      for (const [m, f] of Object.entries(filingsIn)) {
        if (m.trim()) {
          filings[m.trim()] = sanitizeGstFiling(m.trim(), f);
      }
    }

    const newClient: GstClientRecord = {
      id: `gst-${crypto.randomUUID().slice(0, 8)}`,
        companyName: companyRes.value,
        userId: userRes.value,
        ...passwordFields,
        phone: phoneRes.value,
        referenceNumber: refRes.value,
        remark: remarkRes.value,
        // Company Total Recd is derived from payments; ignore manual body value for new companies.
        totalReceived: 0,
      filings,
      createdAt: now,
      updatedAt: now,
    };
      syncGstCompanyTotalReceived(newClient);

    state.gstClients.push(newClient);
      createdGst = newClient;
      return state;
    });
    res.status(201).json({
      client: stripPublicSecrets(createdGst!),
      ledger: saved,
    });
  } catch (err) { next(err); }
  });

  app.put('/api/gst/clients/:id', async (req, res, next) => {
  try {
    const { id } = req.params;
    let updatedGst: GstClientRecord | null = null;
    const saved = await mutateBusinessLedger((state) => {
    const index = state.gstClients.findIndex((c) => c.id === id);
    if (index === -1) {
        throw new BusinessRouteError(404, 'GST company not found.');
    }

    const existing = state.gstClients[index];
      const companyRes = validateRequiredText(
        req.body?.companyName !== undefined
          ? req.body.companyName
          : existing.companyName,
        'Company Name',
        'companyName'
      );
      const userRes = validateRequiredText(
        req.body?.userId !== undefined ? req.body.userId : existing.userId,
        'User ID',
        'userId'
      );
      const passwordProvided = Object.prototype.hasOwnProperty.call(req.body || {}, 'password');
      const passwordRaw = passwordProvided
        ? String(req.body?.password || '').trim()
        : undefined;

      if (!companyRes.ok) {
        throw new BusinessRouteError(400, companyRes.error);
      }
      if (!userRes.ok) {
        throw new BusinessRouteError(400, userRes.error);
      }
      if (
        (passwordProvided && !passwordRaw && !recordHasPortalPassword(existing)) ||
        (!passwordProvided && !recordHasPortalPassword(existing))
      ) {
        throw new BusinessRouteError(400, 'Company Name, User ID, and Password are mandatory.');
      }

      const phoneRes = validateRequiredPhone(
        req.body?.phone !== undefined ? req.body.phone : existing.phone
      );
      const refRes = validateRequiredText(
        req.body?.referenceNumber !== undefined
          ? req.body.referenceNumber
          : existing.referenceNumber,
        'Ref No',
        'referenceNumber'
      );
      const remarkRes = validateRequiredText(
        req.body?.remark !== undefined ? req.body.remark : existing.remark || '',
        'Remark',
        'remark'
      );
      if (!phoneRes.ok) {
        throw new BusinessRouteError(400, phoneRes.error);
      }
      if (!refRes.ok) {
        throw new BusinessRouteError(400, refRes.error);
      }
      if (!remarkRes.ok) {
        throw new BusinessRouteError(400, remarkRes.error);
      }

      let passwordFields: { passwordEnc?: string };
      try {
        passwordFields = persistPasswordFields(passwordRaw, existing, {
          required: !recordHasPortalPassword(existing),
        });
      } catch (err) {
        throw new BusinessRouteError(
          503,
          err instanceof Error ? err.message : 'Unable to store portal password.'
        );
      }

      const hasPaymentLines = Object.values(existing.filings || {}).some(
        (f) => Array.isArray(f.payments) && f.payments.length > 0
      );

      const updated: GstClientRecord = {
        ...existing,
        companyName: companyRes.value,
        userId: userRes.value,
        passwordEnc: passwordFields.passwordEnc,
        phone: phoneRes.value,
        referenceNumber: refRes.value,
        remark: remarkRes.value,
        // Manual Total Recd is only kept for legacy companies with no payment lines.
        totalReceived: hasPaymentLines
          ? sumGstClientPaymentLines(existing)
          : req.body?.totalReceived !== undefined
          ? Math.max(0, Number(req.body.totalReceived) || 0)
          : Math.max(0, Number(existing.totalReceived) || 0),
      updatedAt: new Date().toISOString(),
    };
      delete updated.password;
      syncGstCompanyTotalReceived(updated);

    state.gstClients[index] = updated;
      updatedGst = updated;
      return state;
    });
    res.json({ client: stripPublicSecrets(updatedGst!), ledger: saved });
  } catch (err) { next(err); }
  });

  app.delete('/api/gst/clients/:id', async (req, res, next) => {
  try {
    const { id } = req.params;
    const saved = await mutateBusinessLedger((state) => {
    const nextClients = state.gstClients.filter((c) => c.id !== id);
    if (nextClients.length === state.gstClients.length) {
        throw new BusinessRouteError(404, 'GST company not found.');
    }
    state.gstClients = nextClients;
        return state;
    });
    res.json({ ledger: saved });
  } catch (err) { next(err); }
  });

  app.post('/api/gst/clients/:id/filings', async (req, res, next) => {
  try {
    const { id } = req.params;
    const month = String(req.body?.month || '').trim();
    if (!month) {
      res.status(400).json({ error: 'Month is required.' });
      return;
    }

    let filingGst: GstClientRecord | null = null;
    const saved = await mutateBusinessLedger((state) => {
    const index = state.gstClients.findIndex((c) => c.id === id);
    if (index === -1) {
        throw new BusinessRouteError(404, 'GST company not found.');
    }

      const existingFiling = state.gstClients[index].filings?.[month];
      const filing = sanitizeGstFiling(month, req.body, existingFiling);
      const nextClient: GstClientRecord = {
      ...state.gstClients[index],
      filings: {
        ...state.gstClients[index].filings,
        [month]: filing,
      },
      updatedAt: new Date().toISOString(),
    };
      syncGstCompanyTotalReceived(nextClient);
      state.gstClients[index] = nextClient;
      filingGst = nextClient;
      return state;
    });
    res.json({
      client: stripPublicSecrets(filingGst!),
      ledger: saved,
    });
  } catch (err) { next(err); }
  });

  app.delete('/api/gst/clients/:id/filings/:month', async (req, res, next) => {
  try {
    const { id, month } = req.params;
    const decodedMonth = decodeURIComponent(month);
    let filingGst: GstClientRecord | null = null;
    const saved = await mutateBusinessLedger((state) => {
    const index = state.gstClients.findIndex((c) => c.id === id);
    if (index === -1) {
        throw new BusinessRouteError(404, 'GST company not found.');
    }

    const nextFilings = { ...state.gstClients[index].filings };
    delete nextFilings[decodedMonth];
      const nextClient: GstClientRecord = {
      ...state.gstClients[index],
      filings: nextFilings,
      updatedAt: new Date().toISOString(),
    };
      syncGstCompanyTotalReceived(nextClient);
      state.gstClients[index] = nextClient;
      filingGst = nextClient;
      return state;
    });
    res.json({
      client: stripPublicSecrets(filingGst!),
      ledger: saved,
    });
  } catch (err) { next(err); }
  });

  app.post('/api/gst/clients/:id/filings/:month/payments', async (req, res, next) => {
  try {
    const { id, month } = req.params;
    const decodedMonth = decodeURIComponent(month);
    const idempotencyKey = String(
      req.body?.idempotencyKey ||
        req.get('Idempotency-Key') ||
        ''
    ).trim().slice(0, 80);

    let filingGst: GstClientRecord | null = null;
    let createdNew = true;
    const saved = await mutateBusinessLedger((state) => {
      const index = state.gstClients.findIndex((c) => c.id === id);
      if (index === -1) {
        throw new BusinessRouteError(404, 'GST company not found.');
      }
      const company = state.gstClients[index];
      const existingFiling = company.filings?.[decodedMonth];
      if (!existingFiling) {
        throw new BusinessRouteError(404, 'GST monthly filing not found.');
      }

      const existingPayments = [...(existingFiling.payments || [])];
      if (idempotencyKey) {
        const prior = existingPayments.find((p) => p.idempotencyKey === idempotencyKey);
        if (prior) {
          createdNew = false;
          filingGst = company;
          return state;
        }
      }

      const payment = sanitizeGstPaymentEntry({
        ...(req.body || {}),
        ...(idempotencyKey ? { idempotencyKey } : {}),
      });
      const outstanding = computeGstFilingOutstanding(existingFiling);
      // Existing business rules floor outstanding at 0 — no advance payments.
      if (payment.amount - outstanding > 0.009) {
        throw new BusinessRouteError(
          400,
          `Payment amount exceeds remaining outstanding (₹${outstanding}).`
        );
      }

      const unallocatedReceived = preserveLegacyReceiptsOnPaymentTransition(company);
      const filing = withGstFilingReceived({
        ...existingFiling,
        payments: [...existingPayments, payment],
      });
      const nextClient: GstClientRecord = {
        ...company,
        unallocatedReceived,
        filings: { ...company.filings, [decodedMonth]: filing },
        updatedAt: new Date().toISOString(),
      };
      syncGstCompanyTotalReceived(nextClient);
      state.gstClients[index] = nextClient;
      filingGst = nextClient;
      return state;
    });
    res.status(createdNew ? 201 : 200).json({
      client: stripPublicSecrets(filingGst!),
      ledger: saved,
      idempotentReplay: !createdNew,
    });
  } catch (err) { next(err); }
  });

  app.put(
    '/api/gst/clients/:id/filings/:month/payments/:paymentId',
    async (req, res, next) => {
  try {
    const { id, month, paymentId } = req.params;
    const decodedMonth = decodeURIComponent(month);
    let filingGst: GstClientRecord | null = null;
    const saved = await mutateBusinessLedger((state) => {
      const index = state.gstClients.findIndex((c) => c.id === id);
      if (index === -1) {
        throw new BusinessRouteError(404, 'GST company not found.');
      }
      const company = state.gstClients[index];
      const existingFiling = company.filings?.[decodedMonth];
      if (!existingFiling) {
        throw new BusinessRouteError(404, 'GST monthly filing not found.');
      }
      const payments = [...(existingFiling.payments || [])];
      const payIndex = payments.findIndex((p) => p.id === paymentId);
      if (payIndex === -1) {
        throw new BusinessRouteError(404, 'Payment not found.');
      }

      const updatedPayment = sanitizeGstPaymentEntry(req.body || {}, payments[payIndex]);
      const othersReceived = payments.reduce((sum, p, i) => {
        if (i === payIndex) return sum;
        return sum + Math.max(0, Number(p.amount) || 0);
      }, 0);
      const collectible = Math.max(0, Number(existingFiling.total) || 0);
      const remainingForThis = Math.max(0, collectible - othersReceived);
      if (updatedPayment.amount - remainingForThis > 0.009) {
        throw new BusinessRouteError(
          400,
          `Payment amount exceeds remaining outstanding (₹${remainingForThis}).`
        );
      }

      payments[payIndex] = updatedPayment;
      const filing = withGstFilingReceived({
        ...existingFiling,
        payments,
      });
      const nextClient: GstClientRecord = {
        ...company,
        filings: { ...company.filings, [decodedMonth]: filing },
        updatedAt: new Date().toISOString(),
      };
      syncGstCompanyTotalReceived(nextClient);
      state.gstClients[index] = nextClient;
      filingGst = nextClient;
      return state;
    });
    res.json({
      client: stripPublicSecrets(filingGst!),
      ledger: saved,
    });
  } catch (err) { next(err); }
  });

  app.delete(
    '/api/gst/clients/:id/filings/:month/payments/:paymentId',
    async (req, res, next) => {
  try {
    const { id, month, paymentId } = req.params;
    const decodedMonth = decodeURIComponent(month);
    let filingGst: GstClientRecord | null = null;
    const saved = await mutateBusinessLedger((state) => {
      const index = state.gstClients.findIndex((c) => c.id === id);
      if (index === -1) {
        throw new BusinessRouteError(404, 'GST company not found.');
      }
      const company = state.gstClients[index];
      const existingFiling = company.filings?.[decodedMonth];
      if (!existingFiling) {
        throw new BusinessRouteError(404, 'GST monthly filing not found.');
      }
      const payments = [...(existingFiling.payments || [])];
      const nextPayments = payments.filter((p) => p.id !== paymentId);
      if (nextPayments.length === payments.length) {
        throw new BusinessRouteError(404, 'Payment not found.');
      }
      const filing = withGstFilingReceived({
        ...existingFiling,
        payments: nextPayments,
      });
      const nextClient: GstClientRecord = {
        ...company,
        filings: { ...company.filings, [decodedMonth]: filing },
        updatedAt: new Date().toISOString(),
      };
      syncGstCompanyTotalReceived(nextClient);
      state.gstClients[index] = nextClient;
      filingGst = nextClient;
      return state;
    });
    res.json({
      client: stripPublicSecrets(filingGst!),
      ledger: saved,
    });
  } catch (err) { next(err); }
  });

  app.post('/api/others-work', async (req, res, next) => {
    try {
      let created: OthersWorkRecord | null = null;
      const saved = await mutateBusinessLedger((state) => {
        if (!Array.isArray(state.othersWorks)) state.othersWorks = [];
        const record = sanitizeOthersWorkRecord(req.body || {});
        state.othersWorks.unshift(record);
        created = record;
        return state;
      });
      res.status(201).json({ record: created, ledger: saved });
    } catch (err) {
      next(err);
    }
  });

  app.put('/api/others-work/:id', async (req, res, next) => {
    try {
      const { id } = req.params;
      let updated: OthersWorkRecord | null = null;
      const saved = await mutateBusinessLedger((state) => {
        if (!Array.isArray(state.othersWorks)) state.othersWorks = [];
        const index = state.othersWorks.findIndex((row) => row.id === id);
        if (index === -1) {
          throw new BusinessRouteError(404, 'Others Work entry not found.');
        }
        const next = sanitizeOthersWorkRecord(req.body || {}, state.othersWorks[index]);
        state.othersWorks[index] = next;
        updated = next;
        return state;
      });
      res.json({ record: updated, ledger: saved });
    } catch (err) {
      next(err);
    }
  });

  app.delete('/api/others-work/:id', async (req, res, next) => {
    try {
      const { id } = req.params;
      const saved = await mutateBusinessLedger((state) => {
        if (!Array.isArray(state.othersWorks)) state.othersWorks = [];
        const next = state.othersWorks.filter((row) => row.id !== id);
        if (next.length === state.othersWorks.length) {
          throw new BusinessRouteError(404, 'Others Work entry not found.');
        }
        state.othersWorks = next;
        return state;
      });
      res.json(saved);
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/expenses', async (req, res, next) => {
    try {
      const session = getAuthSessionFromLocals(res);
      let created: ExpenseRecord | null = null;
      const saved = await mutateBusinessLedger((state) => {
        if (!Array.isArray(state.expenses)) state.expenses = [];
        const record = sanitizeExpenseRecord(req.body || {}, undefined, session?.email);
        state.expenses.unshift(record);
        created = record;
        return state;
      });
      res.status(201).json({ record: created, ledger: saved });
    } catch (err) {
      next(err);
    }
  });

  app.put('/api/expenses/:id', async (req, res, next) => {
    try {
      const { id } = req.params;
      const session = getAuthSessionFromLocals(res);
      let updated: ExpenseRecord | null = null;
      const saved = await mutateBusinessLedger((state) => {
        if (!Array.isArray(state.expenses)) state.expenses = [];
        const index = state.expenses.findIndex((row) => row.id === id);
        if (index === -1) {
          throw new BusinessRouteError(404, 'Expense not found.');
        }
        const next = sanitizeExpenseRecord(
          req.body || {},
          state.expenses[index],
          session?.email
        );
        state.expenses[index] = next;
        updated = next;
        return state;
      });
      res.json({ record: updated, ledger: saved });
    } catch (err) {
      next(err);
    }
  });

  app.delete('/api/expenses/:id', async (req, res, next) => {
    try {
      const { id } = req.params;
      const saved = await mutateBusinessLedger((state) => {
        if (!Array.isArray(state.expenses)) state.expenses = [];
        const next = state.expenses.filter((row) => row.id !== id);
        if (next.length === state.expenses.length) {
          throw new BusinessRouteError(404, 'Expense not found.');
        }
        state.expenses = next;
        return state;
      });
      res.json(saved);
    } catch (err) {
      next(err);
    }
  });

  // Deny HTTP access to on-disk storage trees before Vite / static / SPA fallback
  // (prevents accidental exposure of reset-token or ledger files under /data*).
  app.use(['/data', '/data-e2e'], (_req, res) => {
    res.status(404).type('text/plain').send('Not found');
  });

  // Unmatched /api/* must never fall through to Vite/SPA as an empty body.
  // Runs only when no earlier /api route handled the request.
  app.use('/api', (req, res) => {
    res.status(404).json({
      error: `API route not found: ${req.method} ${req.originalUrl}`,
    });
  });

  // PG_AUTH_HTTP_TEST=1 → API-only (no Vite) for isolated postgres HTTP integration tests.
  // ASSOCIATE_SERVE_DIST=1 → serve built dist/ without Vite (local desktop TEST pack only).
  // Unset on Cloud Run / normal production (NODE_ENV=production already serves dist).
  const serveBuiltDist =
    process.env.NODE_ENV === 'production' ||
    String(process.env.ASSOCIATE_SERVE_DIST || '').trim() === '1';

  if (process.env.PG_AUTH_HTTP_TEST === '1') {
    app.get('*', (_req, res) => {
      res.status(404).type('text/plain').send('Not found');
    });
  } else if (!serveBuiltDist) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    // Static SPA only — never fall back to Vite middleware.
    const distDir = path.resolve(__dirname, 'dist');
    const distIndex = path.join(distDir, 'index.html');
    if (!fs.existsSync(distIndex)) {
      console.error(
        '[startup] Built dist/index.html is missing. Run `npm run build` first.'
      );
      process.exit(1);
    }
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(distIndex);
    });
  }

  // JSON API error handler for async route failures (no HTML fallback).
  app.use(
    (
      err: unknown,
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction
    ) => {
      if (res.headersSent) {
        return;
      }
      if (err instanceof BusinessRouteError) {
        res.status(err.status).json(err.payload);
        return;
      }
      if (err instanceof LedgerConflictError) {
        res.status(409).json({
          error: err.message,
          code: err.code,
        });
        return;
      }
      if (err instanceof CustomFieldError) {
        if (err instanceof CustomFieldsNotReadyError && err.retryable) {
          res.setHeader('Retry-After', '5');
        }
        res.status(err.status).json({ error: err.message, code: err.code });
        return;
      }
      const message =
        err instanceof Error ? err.message : 'Internal server error.';
      console.error('[api]', message);
      res.status(500).json({ error: message });
    }
  );

  if (HOST === '0.0.0.0' || HOST === '::') {
    console.warn(
      `[security] HOST=${HOST} binds all interfaces. Use only behind a hardened reverse proxy for hosted deployment. Local UAT should use HOST=127.0.0.1.`
    );
  }

  // Custom fields: finish any interrupted paired restore BEFORE accepting traffic,
  // then run journal recovery + reconciliation (JSON: before listen; PostgreSQL:
  // in the background, with removals gated until ready).
  const cfRuntime = getCustomFieldsRuntime();
  if (BUSINESS_DATA_BACKEND.kind !== 'postgres') {
    const rec = await recoverRestoreJournal(restorePathsFor(DATA_DIR, DATA_FILE));
    if (rec.status === 'failed') {
      cfRuntime.failHard('restore-recovery-failed');
      console.error(`[custom-fields] interrupted restore could not be completed: ${rec.reason}`);
    } else if (rec.status === 'completed') {
      console.warn(`[custom-fields] completed interrupted restore ${rec.restoreId}`);
    }
    await cfRuntime.start();
  } else {
    void cfRuntime.start();
  }

  app.listen(PORT, HOST, () => {
    const displayHost = HOST === '0.0.0.0' ? '127.0.0.1' : HOST;
    console.log(`TaxLedger server listening on ${HOST}:${PORT}`);
    console.log(`Local access: http://${displayHost}:${PORT}`);
    console.log(`[storage] DATA_DIR=${DATA_DIR}`);
    console.log(`[auth] backend=${AUTH_BACKEND.kind}`);
    console.log(`[business] backend=${BUSINESS_DATA_BACKEND.kind}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
