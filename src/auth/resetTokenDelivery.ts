/**
 * Local out-of-band reset-token delivery (no SMTP).
 * JSON backend: single shared file (legacy).
 * Postgres backend: per-email files so two owners never share a token file.
 * Never log raw tokens.
 *
 * Hardening:
 * - Prefer RECOVERY_TOKEN_DIR, else a non-OneDrive directory.
 * - Restrictive file mode (0600) and Windows user-only ACL when possible.
 * - Delete expired token files when detected.
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import { execFileSync } from 'child_process';

/** Sanitize email for use as a filename segment. */
export function sanitizeEmailForFilename(email: string): string {
  return String(email || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '_')
    .slice(0, 120);
}

export function isCloudSyncedPath(dir: string): boolean {
  const n = path.resolve(String(dir || '')).toLowerCase().replace(/\\/g, '/');
  return (
    n.includes('/onedrive/') ||
    n.includes('/onedrive -') ||
    n.includes('/dropbox/') ||
    n.includes('/google drive/') ||
    n.includes('/icloud')
  );
}

/**
 * Resolve a secure directory for recovery tokens.
 * Throws if a usable directory cannot be established.
 */
export function resolveSecureRecoveryDir(dataDir: string): string {
  const fromEnv = String(process.env.RECOVERY_TOKEN_DIR || '').trim();
  let candidate: string;
  if (fromEnv) {
    candidate = path.resolve(fromEnv);
  } else if (isCloudSyncedPath(dataDir)) {
    const digest = crypto
      .createHash('sha256')
      .update(path.resolve(dataDir))
      .digest('hex')
      .slice(0, 16);
    candidate = path.join(os.tmpdir(), 'associate-recovery-tokens', digest);
  } else {
    candidate = path.join(path.resolve(dataDir), 'recovery-tokens');
  }

  if (isCloudSyncedPath(candidate) && !fromEnv) {
    throw new Error(
      'Refusing to store recovery tokens in a cloud-synced directory. Set RECOVERY_TOKEN_DIR to a local non-synced path.'
    );
  }

  ensureSecureDir(candidate);
  return candidate;
}

function ensureSecureDir(dir: string): void {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    fs.chmodSync(dir, 0o700);
  } catch {
    // Windows may ignore chmod; ACL applied below when possible.
  }
  if (process.platform === 'win32') {
    tryApplyWindowsUserOnlyAcl(dir);
  }
  // Prove writability without leaving secrets behind.
  const probe = path.join(dir, `.write-probe-${process.pid}`);
  try {
    fs.writeFileSync(probe, 'ok', { encoding: 'utf8', mode: 0o600 });
    fs.unlinkSync(probe);
  } catch (err) {
    throw new Error(
      `Secure recovery token directory is not writable: ${dir}`
    );
  }
}

/**
 * Absolute path to the Windows System32 icacls.exe (never PATH-resolved).
 * Returns null when the trusted binary is missing — callers must not fall back
 * to an untrusted PATH lookup (Sonar typescript:S4036).
 */
export function resolveWindowsIcaclsPath(): string | null {
  if (process.platform !== 'win32') return null;
  const systemRoot = String(process.env.SystemRoot || process.env.windir || 'C:\\Windows').trim();
  if (!systemRoot) return null;
  const candidate = path.join(systemRoot, 'System32', 'icacls.exe');
  try {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
  } catch {
    return null;
  }
  return null;
}

function tryApplyWindowsUserOnlyAcl(targetPath: string): void {
  if (process.platform !== 'win32') return;
  const icacls = resolveWindowsIcaclsPath();
  if (!icacls) return;
  try {
    // Remove inheritance and grant current user Modify only.
    // targetPath is passed as an argv element (execFileSync) so spaces are safe.
    execFileSync(
      icacls,
      [targetPath, '/inheritance:r', '/grant:r', `${os.userInfo().username}:(M)`],
      { stdio: 'ignore', windowsHide: true }
    );
  } catch {
    // Best-effort ACL; chmod/mode bits still apply. Directory writability is
    // fail-closed separately in ensureSecureDir.
  }
}

export function jsonResetTokenPath(dataDir: string): string {
  return path.join(resolveSecureRecoveryDir(dataDir), 'PASSWORD_RESET_TOKEN.txt');
}

export function postgresResetTokenPath(dataDir: string, email: string): string {
  const safe = sanitizeEmailForFilename(email);
  return path.join(
    resolveSecureRecoveryDir(dataDir),
    `PASSWORD_RESET_TOKEN.${safe}.txt`
  );
}

/** @deprecated Prefer resolveSecureRecoveryDir-based paths. */
export function legacyJsonResetTokenPath(dataDir: string): string {
  return path.join(dataDir, 'PASSWORD_RESET_TOKEN.txt');
}

export function writeLocalResetTokenFile(
  filePath: string,
  token: string,
  expiresAt: Date
): void {
  const dir = path.dirname(filePath);
  ensureSecureDir(dir);
  const body = [
    'ASSOCIATE password reset token',
    'Single-use. Do not share. Expires: ' + expiresAt.toISOString(),
    'Enter this token on the Reset password screen together with your email.',
    '',
    token,
    '',
  ].join('\n');
  const tmp = `${filePath}.tmp`;
  fs.writeFileSync(tmp, body, { encoding: 'utf-8', mode: 0o600 });
  try {
    fs.chmodSync(tmp, 0o600);
  } catch {
    // ignore
  }
  if (process.platform === 'win32') {
    tryApplyWindowsUserOnlyAcl(tmp);
  }
  fs.renameSync(tmp, filePath);
  try {
    fs.chmodSync(filePath, 0o600);
  } catch {
    // ignore
  }
  if (process.platform === 'win32') {
    tryApplyWindowsUserOnlyAcl(filePath);
  }
}

export function clearLocalResetTokenFile(filePath: string): void {
  try {
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  } catch {
    // ignore cleanup errors
  }
}

/** Delete the token file when the embedded/known expiry has passed. */
export function clearExpiredLocalResetTokenFile(
  filePath: string,
  expiresAt: Date | string
): void {
  const exp = new Date(expiresAt).getTime();
  if (!Number.isFinite(exp) || exp > Date.now()) return;
  clearLocalResetTokenFile(filePath);
}
