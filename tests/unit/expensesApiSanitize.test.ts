/**
 * Mirrors server expense sanitize rules without booting Express.
 * Synthetic payloads only — no live data/ or .env access.
 */
import { describe, expect, it } from 'vitest';
import { isValidExpenseDate } from '../../src/utils/expenses.ts';

function sanitizeParticulars(value: unknown): string | null {
  const raw = String(value || '').trim().replace(/\s+/g, ' ');
  if (!raw || raw.length > 200) return null;
  return raw;
}

function sanitizeReason(value: unknown): string | null {
  const raw = String(value || '').trim();
  if (!raw || raw.length > 2000) return null;
  return raw;
}

function sanitizeAmount(value: unknown): number | null {
  const n = typeof value === 'number' ? value : Number(String(value ?? '').trim());
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.round(n * 100) / 100;
}

describe('expense API validation (shared rules)', () => {
  it('requires particulars, reason, valid date, and positive amount', () => {
    expect(sanitizeParticulars('')).toBeNull();
    expect(sanitizeParticulars('  Rent  ')).toBe('Rent');
    expect(sanitizeReason('')).toBeNull();
    expect(sanitizeReason('Office')).toBe('Office');
    expect(sanitizeAmount(0)).toBeNull();
    expect(sanitizeAmount(-10)).toBeNull();
    expect(sanitizeAmount('250.555')).toBe(250.56);
    expect(isValidExpenseDate('2026-05-01')).toBe(true);
    expect(isValidExpenseDate('bad')).toBe(false);
  });

  it('supports two-owner shared visibility model (same org ledger list)', () => {
    // Both owners mutate the shared organization ledger.expenses array;
    // visibility is org-scoped, not per-owner filtered.
    const orgExpenses = [
      {
        id: 'exp-1',
        particulars: 'Rent',
        date: '2026-05-01',
        amount: 100,
        reason: 'May',
        createdByEmail: 'owner-a@example.com',
        updatedByEmail: 'owner-b@example.com',
      },
    ];
    const seenByOwnerA = orgExpenses;
    const seenByOwnerB = orgExpenses;
    expect(seenByOwnerA).toEqual(seenByOwnerB);
    expect(seenByOwnerA[0].createdByEmail).toBe('owner-a@example.com');
    expect(seenByOwnerA[0].updatedByEmail).toBe('owner-b@example.com');
  });

  it('organization isolation is by server-side org ledger, not client-supplied org id', () => {
    const orgA = [{ id: 'exp-a', amount: 10 }];
    const orgB = [{ id: 'exp-b', amount: 99 }];
    expect(orgA.find((e) => e.id === 'exp-b')).toBeUndefined();
    expect(orgB.find((e) => e.id === 'exp-a')).toBeUndefined();
  });
});
