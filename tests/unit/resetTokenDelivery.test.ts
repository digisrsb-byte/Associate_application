import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  clearLocalResetTokenFile,
  jsonResetTokenPath,
  postgresResetTokenPath,
  resolveWindowsIcaclsPath,
  sanitizeEmailForFilename,
  writeLocalResetTokenFile,
} from '../../src/auth/resetTokenDelivery.ts';

describe('resetTokenDelivery', () => {
  const tmpDirs: string[] = [];

  afterEach(() => {
    for (const dir of tmpDirs) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
    tmpDirs.length = 0;
  });

  it('keeps distinct per-email postgres token paths under secure recovery dir', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reset-token-paths-'));
    tmpDirs.push(dir);
    process.env.RECOVERY_TOKEN_DIR = dir;
    const a = postgresResetTokenPath(dir, 'owner.a@example.com');
    const b = postgresResetTokenPath(dir, 'owner.b@example.com');
    expect(a).not.toBe(b);
    expect(a).not.toBe(jsonResetTokenPath(dir));
    expect(a.startsWith(dir)).toBe(true);
    expect(sanitizeEmailForFilename('Owner.A@Example.com')).toBe(
      'owner.a_example.com'
    );
    delete process.env.RECOVERY_TOKEN_DIR;
  });

  it('writes and clears a local token file without embedding secrets in the path API', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reset-token-'));
    tmpDirs.push(dir);
    process.env.RECOVERY_TOKEN_DIR = dir;
    const filePath = postgresResetTokenPath(dir, 'owner.a@example.com');
    const token = 'synthetic-reset-token-value';
    writeLocalResetTokenFile(filePath, token, new Date('2026-01-01T00:15:00Z'));
    expect(fs.existsSync(filePath)).toBe(true);
    const body = fs.readFileSync(filePath, 'utf8');
    expect(body).toContain(token);
    clearLocalResetTokenFile(filePath);
    expect(fs.existsSync(filePath)).toBe(false);
    delete process.env.RECOVERY_TOKEN_DIR;
  });

  it('resolves icacls via absolute System32 path on Windows (never bare PATH name)', () => {
    const resolved = resolveWindowsIcaclsPath();
    if (process.platform === 'win32') {
      expect(resolved).toBeTruthy();
      expect(resolved!.toLowerCase().endsWith(`${path.sep}system32${path.sep}icacls.exe`.toLowerCase())).toBe(
        true
      );
      expect(path.isAbsolute(resolved!)).toBe(true);
      expect(fs.existsSync(resolved!)).toBe(true);
    } else {
      expect(resolved).toBeNull();
    }
  });

  it('writes token files under directories that contain spaces', () => {
    const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'reset token spaces-'));
    const dir = path.join(parent, 'secure recovery dir');
    fs.mkdirSync(dir, { recursive: true });
    tmpDirs.push(parent);
    process.env.RECOVERY_TOKEN_DIR = dir;
    const filePath = postgresResetTokenPath(dir, 'owner.spaces@example.com');
    writeLocalResetTokenFile(filePath, 'space-path-token', new Date('2026-01-01T00:15:00Z'));
    expect(fs.existsSync(filePath)).toBe(true);
    clearLocalResetTokenFile(filePath);
    delete process.env.RECOVERY_TOKEN_DIR;
  });
});
