/**
 * Durable, owner-scoped pending mobile for mobile_verify OTP.
 * Used as the primary store until migration 010 is applied, and as a
 * multi-instance-friendly sidecar when RECOVERY_TOKEN_DIR is shared.
 * Never stores OTP codes — only the intended E.164 + expiry.
 */
import fs from 'fs';
import path from 'path';
import { resolveSecureRecoveryDir } from './resetTokenDelivery.ts';

export type PendingMobileRecord = {
  userId: string;
  mobileE164: string;
  expiresAt: string;
};

function pendingPath(dataDir: string, userId: string): string {
  const safe = String(userId || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-f0-9-]+/g, '')
    .slice(0, 64);
  if (!safe) throw new Error('Invalid owner id for pending mobile storage.');
  return path.join(
    resolveSecureRecoveryDir(dataDir),
    `pending-mobile.${safe}.json`
  );
}

export function writePendingMobile(
  dataDir: string,
  userId: string,
  mobileE164: string,
  expiresAt: Date
): void {
  const filePath = pendingPath(dataDir, userId);
  const body: PendingMobileRecord = {
    userId: String(userId),
    mobileE164: String(mobileE164).trim(),
    expiresAt: expiresAt.toISOString(),
  };
  const tmp = `${filePath}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(body), {
    encoding: 'utf8',
    mode: 0o600,
  });
  try {
    fs.chmodSync(tmp, 0o600);
  } catch {
    // ignore
  }
  fs.renameSync(tmp, filePath);
  try {
    fs.chmodSync(filePath, 0o600);
  } catch {
    // ignore
  }
}

export function readPendingMobile(
  dataDir: string,
  userId: string,
  now = Date.now()
): string | null {
  const filePath = pendingPath(dataDir, userId);
  try {
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw) as PendingMobileRecord;
    if (String(parsed.userId) !== String(userId)) {
      clearPendingMobile(dataDir, userId);
      return null;
    }
    const exp = new Date(String(parsed.expiresAt)).getTime();
    if (!Number.isFinite(exp) || exp <= now) {
      clearPendingMobile(dataDir, userId);
      return null;
    }
    const mobile = String(parsed.mobileE164 || '').trim();
    return mobile || null;
  } catch {
    return null;
  }
}

export function clearPendingMobile(dataDir: string, userId: string): void {
  try {
    const filePath = pendingPath(dataDir, userId);
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  } catch {
    // ignore
  }
}
