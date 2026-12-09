import { describe, expect, it, vi } from 'vitest';
import { hashSecret } from '../../authCrypto.ts';
import {
  ChangePasswordError,
  changeOwnerPassword,
} from '../../src/db/changePassword.ts';
import type { DbPool } from '../../src/db/passwordResetStore.ts';

type QueryCall = { text: string; values?: unknown[] };

function createMockPool(handler: (call: QueryCall) => {
  rowCount: number;
  rows: Record<string, unknown>[];
}): { pool: DbPool; calls: QueryCall[]; release: ReturnType<typeof vi.fn> } {
  const calls: QueryCall[] = [];
  const release = vi.fn();
  const client = {
    query: vi.fn(async (text: string, values?: unknown[]) => {
      const call = { text, values };
      calls.push(call);
      if (/^\s*(BEGIN|COMMIT|ROLLBACK)\s*$/i.test(text)) {
        return { rowCount: 0, rows: [] };
      }
      return handler(call);
    }),
    release,
  };
  return {
    pool: { connect: async () => client } as unknown as DbPool,
    calls,
    release,
  };
}

const USER_ID = '11111111-1111-1111-1111-111111111111';
const EMAIL = 'synthetic.owner@example.com';
const CURRENT = 'Current-Lake-Orbit-42!';
const NEXT = 'Vivid-Lake-Orbit-99!';

describe('changeOwnerPassword', () => {
  it('rejects mismatched confirmation without touching the database', async () => {
    const connect = vi.fn();
    const pool = { connect } as unknown as DbPool;
    await expect(
      changeOwnerPassword(pool, {
        userId: USER_ID,
        email: EMAIL,
        currentPassword: CURRENT,
        newPassword: NEXT,
        confirmPassword: 'Different-Lake-Orbit-99!',
      })
    ).rejects.toMatchObject({ code: 'mismatch' });
    expect(connect).not.toHaveBeenCalled();
  });

  it('rejects weak new passwords via policy before storage writes', async () => {
    const connect = vi.fn();
    const pool = { connect } as unknown as DbPool;
    await expect(
      changeOwnerPassword(pool, {
        userId: USER_ID,
        email: EMAIL,
        currentPassword: CURRENT,
        newPassword: 'short',
        confirmPassword: 'short',
      })
    ).rejects.toBeInstanceOf(ChangePasswordError);
    expect(connect).not.toHaveBeenCalled();
  });

  it('rejects invalid current password and rolls back', async () => {
    const stored = hashSecret(CURRENT);
    const { pool, calls, release } = createMockPool((call) => {
      if (/FROM users/i.test(call.text)) {
        return {
          rowCount: 1,
          rows: [
            {
              id: USER_ID,
              password_salt: stored.salt,
              password_hash: stored.hash,
            },
          ],
        };
      }
      return { rowCount: 0, rows: [] };
    });

    await expect(
      changeOwnerPassword(pool, {
        userId: USER_ID,
        email: EMAIL,
        currentPassword: 'Wrong-Lake-Orbit-42!',
        newPassword: NEXT,
        confirmPassword: NEXT,
      })
    ).rejects.toMatchObject({ code: 'invalid_current' });

    expect(calls.some((c) => /ROLLBACK/i.test(c.text))).toBe(true);
    expect(calls.some((c) => /UPDATE users/i.test(c.text))).toBe(false);
    expect(release).toHaveBeenCalled();
  });

  it('updates hash and revokes other sessions while keeping current session', async () => {
    const stored = hashSecret(CURRENT);
    const keepToken = 'keep-session-raw-token';
    const { pool, calls, release } = createMockPool((call) => {
      if (/FROM users/i.test(call.text)) {
        return {
          rowCount: 1,
          rows: [
            {
              id: USER_ID,
              password_salt: stored.salt,
              password_hash: stored.hash,
            },
          ],
        };
      }
      return { rowCount: 1, rows: [] };
    });

    await changeOwnerPassword(pool, {
      userId: USER_ID,
      email: EMAIL,
      currentPassword: CURRENT,
      newPassword: NEXT,
      confirmPassword: NEXT,
      keepRawSessionToken: keepToken,
    });

    expect(calls.some((c) => /UPDATE users/i.test(c.text))).toBe(true);
    expect(
      calls.some(
        (c) =>
          /UPDATE sessions/i.test(c.text) &&
          /token_hash\s*<>/i.test(c.text)
      )
    ).toBe(true);
    expect(calls.some((c) => /^\s*COMMIT\s*$/i.test(c.text))).toBe(true);
    expect(release).toHaveBeenCalled();
  });

  it('returns not_found when the user row is missing', async () => {
    const { pool } = createMockPool(() => ({ rowCount: 0, rows: [] }));
    await expect(
      changeOwnerPassword(pool, {
        userId: USER_ID,
        email: EMAIL,
        currentPassword: CURRENT,
        newPassword: NEXT,
        confirmPassword: NEXT,
      })
    ).rejects.toMatchObject({ code: 'not_found' });
  });
});
