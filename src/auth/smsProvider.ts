/**
 * SMS delivery for owner OTP recovery.
 * Credentials stay in environment variables — never in source or EXE packages.
 *
 * SMS_PROVIDER:
 *   - unset / "none" → not configured (honest failure; no pretend send)
 *   - "mock" → isolated tests only (E2E_ISOLATION=1, NODE_ENV=test, or ALLOW_MOCK_SMS=1)
 *   - "console" → local-dev only when ALLOW_CONSOLE_SMS=1 (never logs OTP)
 *   - future: "msg91" / "twilio" when credentials are supplied and adapters wired
 */

export type SmsSendInput = {
  toE164: string;
  /** Already composed body; providers must not log this when it contains an OTP. */
  body: string;
  purpose: 'password_recovery' | 'mobile_verify';
};

export type SmsSendResult =
  | { ok: true; provider: string; messageId?: string }
  | { ok: false; provider: string; error: string; code: 'NOT_CONFIGURED' | 'SEND_FAILED' };

export interface SmsProvider {
  readonly name: string;
  readonly configured: boolean;
  send(input: SmsSendInput): Promise<SmsSendResult>;
}

function isProductionEnv(env: NodeJS.ProcessEnv): boolean {
  return String(env.NODE_ENV || '')
    .trim()
    .toLowerCase() === 'production';
}

function allowMockSms(env: NodeJS.ProcessEnv): boolean {
  if (isProductionEnv(env)) return false;
  if (String(env.E2E_ISOLATION || '').trim() === '1') return true;
  if (String(env.NODE_ENV || '').trim().toLowerCase() === 'test') return true;
  return String(env.ALLOW_MOCK_SMS || '').trim() === '1';
}

function allowConsoleSms(env: NodeJS.ProcessEnv): boolean {
  if (isProductionEnv(env)) return false;
  return String(env.ALLOW_CONSOLE_SMS || '').trim() === '1';
}

/** In-memory mock for isolated tests. Does not print OTP bodies. */
export class MockSmsProvider implements SmsProvider {
  readonly name = 'mock';
  readonly configured = true;
  readonly sent: Array<{ toE164: string; purpose: string; at: string }> = [];
  failNext = false;

  async send(input: SmsSendInput): Promise<SmsSendResult> {
    if (this.failNext) {
      this.failNext = false;
      return {
        ok: false,
        provider: this.name,
        error: 'Mock SMS delivery failed.',
        code: 'SEND_FAILED',
      };
    }
    this.sent.push({
      toE164: input.toE164,
      purpose: input.purpose,
      at: new Date().toISOString(),
    });
    return { ok: true, provider: this.name, messageId: `mock-${this.sent.length}` };
  }

  clear(): void {
    this.sent.length = 0;
    this.failNext = false;
  }
}

class NoneSmsProvider implements SmsProvider {
  readonly name = 'none';
  readonly configured = false;
  async send(_input: SmsSendInput): Promise<SmsSendResult> {
    return {
      ok: false,
      provider: this.name,
      error: 'SMS recovery is not configured on this server.',
      code: 'NOT_CONFIGURED',
    };
  }
}

class ConsoleSmsProvider implements SmsProvider {
  readonly name = 'console';
  readonly configured = true;
  async send(input: SmsSendInput): Promise<SmsSendResult> {
    const last4 = String(input.toE164).replace(/\D+/g, '').slice(-4);
    console.info(
      `[sms:console] purpose=${input.purpose} to=******${last4} (OTP body not logged)`
    );
    return { ok: true, provider: this.name, messageId: `console-${Date.now()}` };
  }
}

let singleton: SmsProvider | null = null;
let mockSingleton: MockSmsProvider | null = null;

export function resolveSmsProvider(
  env: NodeJS.ProcessEnv = process.env
): SmsProvider {
  const raw = String(env.SMS_PROVIDER || 'none')
    .trim()
    .toLowerCase();

  if (raw === 'mock') {
    if (isProductionEnv(env) || !allowMockSms(env)) {
      // Production (and unapproved local) must never use mock SMS.
      return new NoneSmsProvider();
    }
    if (!mockSingleton) mockSingleton = new MockSmsProvider();
    return mockSingleton;
  }
  if (raw === 'console') {
    if (isProductionEnv(env) || !allowConsoleSms(env)) {
      return new NoneSmsProvider();
    }
    return new ConsoleSmsProvider();
  }
  if (raw === 'none' || raw === '') {
    return new NoneSmsProvider();
  }

  // Recognized names without wired adapters → fail closed (never pretend-send).
  if (raw === 'msg91' || raw === 'twilio') {
    return new NoneSmsProvider();
  }

  return new NoneSmsProvider();
}

export function getSmsProvider(): SmsProvider {
  if (!singleton) singleton = resolveSmsProvider();
  return singleton;
}

/** Test helper — reset cached provider between cases. */
export function resetSmsProviderForTests(): void {
  singleton = null;
  mockSingleton = null;
}

export function getMockSmsProviderForTests(): MockSmsProvider | null {
  const p = getSmsProvider();
  return p instanceof MockSmsProvider ? p : null;
}

export function smsRecoveryStatus(env: NodeJS.ProcessEnv = process.env): {
  smsConfigured: boolean;
  provider: string;
  offlineRecoveryAvailable: boolean;
} {
  const p = resolveSmsProvider(env);
  return {
    smsConfigured: p.configured,
    provider: p.configured ? p.name : 'none',
    offlineRecoveryAvailable: true,
  };
}
