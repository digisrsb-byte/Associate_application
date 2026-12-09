import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  clearPendingMobile,
  readPendingMobile,
  writePendingMobile,
} from '../../src/auth/pendingMobileStore.ts';

describe('pendingMobileStore', () => {
  const tmpDirs: string[] = [];
  const ownerA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const ownerB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

  afterEach(() => {
    for (const dir of tmpDirs) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
    tmpDirs.length = 0;
    delete process.env.RECOVERY_TOKEN_DIR;
  });

  // Windows icacls inside resolveSecureRecoveryDir can exceed the default 5s
  // under coverage load — keep assertions unchanged, raise timeout only.
  it(
    'survives a simulated restart and isolates owners',
    () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pending-mobile-'));
      tmpDirs.push(dir);
      process.env.RECOVERY_TOKEN_DIR = dir;
      const expires = new Date(Date.now() + 10 * 60 * 1000);
      writePendingMobile(dir, ownerA, '+919876543210', expires);
      writePendingMobile(dir, ownerB, '+919876543211', expires);

      expect(readPendingMobile(dir, ownerA)).toBe('+919876543210');
      expect(readPendingMobile(dir, ownerB)).toBe('+919876543211');
      expect(readPendingMobile(dir, ownerA)).not.toBe(
        readPendingMobile(dir, ownerB)
      );

      clearPendingMobile(dir, ownerA);
      expect(readPendingMobile(dir, ownerA)).toBeNull();
      expect(readPendingMobile(dir, ownerB)).toBe('+919876543211');
    },
    30_000
  );

  it(
    'expires automatically',
    () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pending-mobile-exp-'));
      tmpDirs.push(dir);
      process.env.RECOVERY_TOKEN_DIR = dir;
      const past = new Date(Date.now() - 1000);
      writePendingMobile(dir, ownerA, '+919876543210', past);
      expect(readPendingMobile(dir, ownerA)).toBeNull();
    },
    30_000
  );
});
