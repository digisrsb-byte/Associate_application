import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  clearExpiredLocalResetTokenFile,
  clearLocalResetTokenFile,
  isCloudSyncedPath,
  resolveSecureRecoveryDir,
  writeLocalResetTokenFile,
} from '../../src/auth/resetTokenDelivery.ts';
import {
  resolveSmsProvider,
  resetSmsProviderForTests,
  MockSmsProvider,
} from '../../src/auth/smsProvider.ts';
import { DuplicateMobileError } from '../../src/db/ownerMobileStore.ts';

describe('auth hardening extras', () => {
  const tmpDirs: string[] = [];

  beforeEach(() => {
    resetSmsProviderForTests();
  });

  afterEach(() => {
    for (const dir of tmpDirs) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
    tmpDirs.length = 0;
    delete process.env.RECOVERY_TOKEN_DIR;
    resetSmsProviderForTests();
  });

  it('detects OneDrive-synced paths', () => {
    expect(
      isCloudSyncedPath('C:\\Users\\x\\OneDrive\\Desktop\\associate\\data')
    ).toBe(true);
    expect(isCloudSyncedPath(path.join(os.tmpdir(), 'local-only'))).toBe(
      false
    );
  });

  it('stores offline tokens outside cloud sync when dataDir is OneDrive-like', () => {
    const fakeOneDrive = path.join(
      os.tmpdir(),
      'OneDrive',
      'Desktop',
      `assoc-${Date.now()}`
    );
    fs.mkdirSync(fakeOneDrive, { recursive: true });
    tmpDirs.push(path.join(os.tmpdir(), 'OneDrive'));
    const secure = resolveSecureRecoveryDir(fakeOneDrive);
    expect(isCloudSyncedPath(secure)).toBe(false);
    expect(secure.toLowerCase()).toContain('associate-recovery-tokens');
  });

  it('deletes expired offline recovery tokens and refuses reuse via clear', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'offline-tok-'));
    tmpDirs.push(dir);
    process.env.RECOVERY_TOKEN_DIR = dir;
    const filePath = path.join(
      resolveSecureRecoveryDir(dir),
      'PASSWORD_RESET_TOKEN.synthetic.txt'
    );
    const token = 'synthetic-one-time-token';
    const expires = new Date(Date.now() - 60_000);
    writeLocalResetTokenFile(filePath, token, new Date(Date.now() + 60_000));
    expect(fs.existsSync(filePath)).toBe(true);
    clearExpiredLocalResetTokenFile(filePath, expires);
    expect(fs.existsSync(filePath)).toBe(false);
    clearLocalResetTokenFile(filePath);
    expect(fs.existsSync(filePath)).toBe(false);
  });

  it('rejects mock SMS in production', () => {
    const p = resolveSmsProvider({
      NODE_ENV: 'production',
      SMS_PROVIDER: 'mock',
      ALLOW_MOCK_SMS: '1',
    });
    expect(p.configured).toBe(false);
    expect(p.name).toBe('none');
  });

  it('permits mock SMS only in approved test environments', async () => {
    const p = resolveSmsProvider({
      NODE_ENV: 'test',
      SMS_PROVIDER: 'mock',
    });
    expect(p).toBeInstanceOf(MockSmsProvider);
    const mock = p as MockSmsProvider;
    mock.failNext = true;
    const failed = await mock.send({
      toE164: '+919999000001',
      purpose: 'password_recovery',
      body: 'code 111111',
    });
    expect(failed.ok).toBe(false);
    const ok = await mock.send({
      toE164: '+919999000001',
      purpose: 'password_recovery',
      body: 'code 222222',
    });
    expect(ok.ok).toBe(true);
    expect(JSON.stringify(mock.sent)).not.toMatch(/111111|222222/);
  });

  it('rejects console SMS without explicit local approval', () => {
    const p = resolveSmsProvider({
      NODE_ENV: 'development',
      SMS_PROVIDER: 'console',
    });
    expect(p.configured).toBe(false);
    const allowed = resolveSmsProvider({
      NODE_ENV: 'development',
      SMS_PROVIDER: 'console',
      ALLOW_CONSOLE_SMS: '1',
    });
    expect(allowed.configured).toBe(true);
    expect(allowed.name).toBe('console');
  });

  it('exposes DuplicateMobileError without identity fields', () => {
    const err = new DuplicateMobileError();
    expect(err.name).toBe('DuplicateMobileError');
    expect(err.message).toBe('duplicate_mobile');
    expect(JSON.stringify(err)).not.toMatch(/@/);
  });
});
