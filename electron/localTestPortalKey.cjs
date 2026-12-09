/**
 * LOCAL TEST only — portal password encryption key lifecycle.
 * Generates once into the isolated DATA_DIR, reuses forever, never logs the key.
 * Production Electron (main.cjs) must not import this module.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const KEY_LEN = 32;
const PORTAL_KEY_FILENAME = 'PORTAL_PASSWORD_ENCRYPTION_KEY';
const BACKUP_KEY_FILENAME = 'BACKUP_ENCRYPTION_KEY';

/**
 * Match portalCrypto.loadPortalEncryptionKey acceptance rules:
 * 64-char hex OR base64 that decodes to exactly 32 bytes.
 * @param {string | undefined | null} raw
 * @returns {boolean}
 */
function isValidPortalKeyMaterial(raw) {
  if (!raw || !String(raw).trim()) return false;
  const trimmed = String(raw).trim();
  try {
    let buf;
    if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
      buf = Buffer.from(trimmed, 'hex');
    } else {
      buf = Buffer.from(trimmed, 'base64');
    }
    return Boolean(buf && buf.length === KEY_LEN);
  } catch {
    return false;
  }
}

/**
 * @param {string} filePath
 * @returns {string | null} trimmed material or null if missing/empty
 */
function readKeyFileTrimmed(filePath) {
  if (!fs.existsSync(filePath)) return null;
  const raw = fs.readFileSync(filePath, 'utf8');
  const trimmed = String(raw || '').trim();
  return trimmed.length ? trimmed : null;
}

/**
 * Cryptographically secure 32-byte key as standard base64 (portalCrypto-compatible).
 * Retries if equal to forbidden material (e.g. backup key).
 * @param {string | null} forbidTrimmed
 * @returns {string}
 */
function generatePortalKeyMaterial(forbidTrimmed) {
  for (let i = 0; i < 8; i += 1) {
    const material = crypto.randomBytes(KEY_LEN).toString('base64');
    if (!isValidPortalKeyMaterial(material)) {
      throw new Error('LOCAL TEST portal key generation produced invalid material');
    }
    if (forbidTrimmed && material === forbidTrimmed) continue;
    if (forbidTrimmed && Buffer.from(material, 'base64').equals(Buffer.from(forbidTrimmed, 'base64'))) {
      continue;
    }
    // Also reject if forbid is hex form of same bytes
    if (forbidTrimmed && /^[0-9a-fA-F]{64}$/.test(forbidTrimmed)) {
      if (Buffer.from(material, 'base64').equals(Buffer.from(forbidTrimmed, 'hex'))) continue;
    }
    return material;
  }
  throw new Error('LOCAL TEST portal key generation collided with backup key repeatedly');
}

/**
 * Ensure a valid portal encryption key exists under dataDir and return it for spawn env.
 * - Missing → generate + store (mode 0o600)
 * - Present + valid → reuse (never overwrite)
 * - Present + invalid → fail (do not rotate; protects any ciphertext)
 * - Never equals BACKUP_ENCRYPTION_KEY material
 *
 * @param {{ dataDir: string }} opts
 * @returns {{ keyMaterial: string, keyPath: string, created: boolean }}
 */
function ensureLocalTestPortalEncryptionKey(opts) {
  const dataDir = opts && opts.dataDir;
  if (!dataDir || typeof dataDir !== 'string') {
    throw new Error('LOCAL TEST portal key: dataDir is required');
  }

  fs.mkdirSync(dataDir, { recursive: true });

  const keyPath = path.join(dataDir, PORTAL_KEY_FILENAME);
  const backupPath = path.join(dataDir, BACKUP_KEY_FILENAME);
  const backupMaterial = readKeyFileTrimmed(backupPath);

  const existing = readKeyFileTrimmed(keyPath);
  if (existing != null) {
    if (!isValidPortalKeyMaterial(existing)) {
      throw new Error(
        'LOCAL TEST portal key file exists but is invalid. Refusing to overwrite — fix or remove the file under the LOCAL TEST data directory.'
      );
    }
    if (backupMaterial && existing === backupMaterial) {
      throw new Error(
        'LOCAL TEST portal key must not reuse BACKUP_ENCRYPTION_KEY. Refusing to start.'
      );
    }
    return { keyMaterial: existing, keyPath, created: false };
  }

  let material;
  try {
    material = generatePortalKeyMaterial(backupMaterial);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`LOCAL TEST portal key generation failed: ${msg}`);
  }

  try {
    fs.writeFileSync(keyPath, `${material}\n`, { encoding: 'utf8', mode: 0o600 });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`LOCAL TEST portal key storage failed: ${msg}`);
  }

  // Re-read to confirm durable write
  const written = readKeyFileTrimmed(keyPath);
  if (!written || !isValidPortalKeyMaterial(written) || written !== material) {
    throw new Error('LOCAL TEST portal key storage verification failed');
  }

  return { keyMaterial: written, keyPath, created: true };
}

module.exports = {
  KEY_LEN,
  PORTAL_KEY_FILENAME,
  BACKUP_KEY_FILENAME,
  isValidPortalKeyMaterial,
  ensureLocalTestPortalEncryptionKey,
  generatePortalKeyMaterial,
};
