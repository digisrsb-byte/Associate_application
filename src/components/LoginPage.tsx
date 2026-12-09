import { useEffect, useState, type FormEvent } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Sparkles } from 'lucide-react';
import { useIsCompactLayout } from '../hooks/useMediaQuery.ts';

interface LoginPageProps {
  onSuccess: (email: string) => void;
}

const REMEMBER_KEY = 'associate.rememberEmail';

const fadeUp = {
  hidden: { opacity: 0, y: 28 },
  show: (i: number) => ({
    opacity: 1,
    y: 0,
    transition: {
      delay: 0.12 + i * 0.08,
      duration: 0.55,
      ease: [0.22, 1, 0.36, 1] as const,
    },
  }),
};

type AuthMode =
  | 'login'
  | 'forgot'
  | 'reset'
  | 'bootstrap'
  | 'otp-request'
  | 'otp-verify'
  | 'otp-reset';

export function LoginPage({ onSuccess }: LoginPageProps) {
  const [mode, setMode] = useState<AuthMode>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [resetToken, setResetToken] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [mobile, setMobile] = useState('');
  const [otp, setOtp] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [focused, setFocused] = useState<string | null>(null);
  const [bootstrapRequired, setBootstrapRequired] = useState(false);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(REMEMBER_KEY);
      if (saved) {
        setEmail(saved);
        setRememberMe(true);
      }
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch('/api/auth/setup-status', {
          credentials: 'include',
        });
        const data = (await res.json().catch(() => ({}))) as {
          bootstrapRequired?: boolean;
        };
        if (!cancelled && data.bootstrapRequired) {
          setBootstrapRequired(true);
          setMode('bootstrap');
        }
      } catch {
        // ignore — login form still usable if status fails
      }
    })().catch(() => {
      // ignore — login form still usable if status fails
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const switchMode = (next: AuthMode) => {
    if (bootstrapRequired && next !== 'bootstrap') return;
    setMode(next);
    setError(null);
    setSuccess(null);
    setPassword('');
    setResetToken('');
    setNewPassword('');
    setConfirmPassword('');
    setOtp('');
    setShowPassword(false);
    setShowNewPassword(false);
  };

  const openForgot = async () => {
    if (bootstrapRequired) return;
    setError(null);
    setSuccess(null);
    try {
      const res = await fetch('/api/auth/recovery/status', {
        credentials: 'include',
      });
      const data = (await res.json().catch(() => ({}))) as {
        smsConfigured?: boolean;
      };
      const smsOn = !!data.smsConfigured;
      switchMode(smsOn ? 'otp-request' : 'forgot');
      if (!smsOn) {
        setSuccess(
          'SMS recovery is not configured. Use offline administrator recovery with your login email.'
        );
      }
    } catch {
      switchMode('forgot');
    }
  };

  const handleLogin = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    setSubmitting(true);
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          email: email.trim(),
          password,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        email?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || 'Invalid email or password.');
      }

      try {
        if (rememberMe) {
          localStorage.setItem(REMEMBER_KEY, email.trim());
        } else {
          localStorage.removeItem(REMEMBER_KEY);
        }
      } catch {
        // ignore
      }

      onSuccess(data.email || email.trim());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleForgot = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    setSubmitting(true);
    try {
      const res = await fetch('/api/auth/forgot-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ email: email.trim() }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        message?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || 'Unable to start password reset.');
      }
      setSuccess(
        data.message ||
          'If an account exists for that email, a reset token was issued.'
      );
      setMode('reset');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Request failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleReset = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    setSubmitting(true);
    try {
      const res = await fetch('/api/auth/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          email: email.trim(),
          token: resetToken.trim(),
          newPassword,
          confirmPassword,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        message?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || 'Unable to reset password.');
      }
      setSuccess(data.message || 'Password updated. Please sign in.');
      setPassword('');
      setResetToken('');
      setNewPassword('');
      setConfirmPassword('');
      setMode('login');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Reset failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleOtpRequest = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    setSubmitting(true);
    try {
      const res = await fetch('/api/auth/recovery/request-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ mobile: mobile.trim() }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        message?: string;
        code?: string;
      };
      if (res.status === 503 && data.code === 'SMS_NOT_CONFIGURED') {
        setSuccess(
          data.error ||
            'SMS recovery is not configured. Use offline administrator recovery.'
        );
        setMode('forgot');
        return;
      }
      if (!res.ok) {
        throw new Error(data.error || 'Unable to request a recovery code.');
      }
      setSuccess(
        data.message ||
          'If that mobile number is registered, a one-time code has been sent.'
      );
      setMode('otp-verify');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Request failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleOtpVerify = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    setSubmitting(true);
    try {
      const res = await fetch('/api/auth/recovery/verify-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ mobile: mobile.trim(), otp: otp.trim() }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        ok?: boolean;
      };
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Invalid or expired code.');
      }
      setOtp('');
      setSuccess('Code verified. Choose a new password.');
      setMode('otp-reset');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verification failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleOtpReset = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    setSubmitting(true);
    try {
      const res = await fetch('/api/auth/recovery/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          newPassword,
          confirmPassword,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        message?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || 'Unable to reset password.');
      }
      setSuccess(data.message || 'Password updated. Please sign in.');
      setNewPassword('');
      setConfirmPassword('');
      setMobile('');
      setMode('login');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Reset failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleBootstrap = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    setSubmitting(true);
    try {
      const res = await fetch('/api/auth/bootstrap', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          email: email.trim(),
          password,
          confirmPassword,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        message?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || 'Unable to complete setup.');
      }
      setBootstrapRequired(false);
      setPassword('');
      setConfirmPassword('');
      setSuccess(data.message || 'Administrator created. Please sign in.');
      setMode('login');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Setup failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const onSubmit =
    mode === 'login'
      ? handleLogin
      : mode === 'forgot'
        ? handleForgot
        : mode === 'bootstrap'
          ? handleBootstrap
          : mode === 'otp-request'
            ? handleOtpRequest
            : mode === 'otp-verify'
              ? handleOtpVerify
              : mode === 'otp-reset'
                ? handleOtpReset
                : handleReset;

  const isCompact = useIsCompactLayout();

  const modeHeading =
    mode === 'login'
      ? 'Welcome back'
      : mode === 'forgot'
        ? 'Offline recovery'
        : mode === 'otp-request'
          ? 'Recover with mobile'
          : mode === 'otp-verify'
            ? 'Enter verification code'
            : mode === 'otp-reset'
              ? 'Choose a new password'
              : mode === 'bootstrap'
                ? 'First-time setup'
                : 'Reset password';

  const modeSupport =
    mode === 'login'
      ? 'Sign in to Associate IT & GST Management with your owner account.'
      : mode === 'forgot'
        ? 'Offline administrator recovery: a one-time token is written to a local file on this machine (not emailed or SMS).'
      : mode === 'otp-request'
        ? 'Enter the mobile number registered for your owner account. We will send a 6-digit code if SMS recovery is configured.'
      : mode === 'otp-verify'
        ? 'Enter the 6-digit code sent to your registered mobile.'
      : mode === 'otp-reset'
        ? 'Create a new password for your owner account.'
        : mode === 'bootstrap'
          ? 'Create the administrator account. Use a strong password (12+ chars, upper, lower, number, special).'
          : 'Paste the reset token from data/PASSWORD_RESET_TOKEN.txt, then set a new strong password.';

  const fieldClass =
    'w-full min-h-11 rounded-xl border border-[var(--line)] bg-[var(--frost-100)] px-3.5 py-2.5 text-[15px] text-[var(--ink)] outline-none transition-colors placeholder:text-[var(--muted)]/70 focus:border-[var(--blue-500)] focus:bg-white';

  const labelClass = 'block text-sm font-medium text-[var(--muted)] mb-1.5';

  if (isCompact) {
    return (
      <div className="login-screen relative min-h-dvh w-full overflow-x-hidden overflow-y-auto bg-[var(--bg)] text-[var(--ink)]">
        {/* Quiet brand wash — existing tokens only, no busy decoration */}
        <div className="pointer-events-none absolute inset-0" aria-hidden>
          <div className="absolute inset-0 bg-[var(--bg)]" />
          <div className="absolute inset-x-0 top-0 h-[42%] bg-gradient-to-b from-[var(--primary)] to-[var(--primary)]/0 opacity-[0.08]" />
        </div>

        <div className="relative z-10 flex min-h-dvh w-full items-center justify-center px-4 py-[max(1rem,env(safe-area-inset-top,0px))] pb-[max(1rem,env(safe-area-inset-bottom,0px))] sm:px-6">
          <motion.div
            key={mode}
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
            className="w-full max-w-[400px]"
          >
            <form
              onSubmit={onSubmit}
              className="rounded-2xl border border-[var(--line)] bg-[var(--card)] px-5 py-7 shadow-[0_12px_40px_rgb(15_23_42/0.08)] sm:px-8 sm:py-8"
            >
              {/* 1–2. Logo + ASSOCIATE wordmark */}
              <div className="flex flex-col items-center text-center">
                <div className="h-16 w-16 overflow-hidden rounded-2xl border border-[var(--line)] bg-[var(--frost-100)] shadow-sm">
                  <img
                    src="/srsb-logo.jpg"
                    alt="SRSB Associate"
                    className="h-full w-full object-cover"
                  />
                </div>
                <p className="mt-3 font-display text-xl font-extrabold tracking-[0.18em] uppercase text-[var(--primary)]">
                  Associate
                </p>
                <p className="mt-1 text-[11px] font-medium text-[var(--muted)] tracking-wide">
                  Associate IT &amp; GST Management
                </p>
              </div>

              {/* 3–4. Heading + support */}
              <div className="mt-6 text-center">
                <h1 className="font-display text-[1.35rem] sm:text-2xl font-bold tracking-tight text-[var(--ink)]">
                  {modeHeading}
                </h1>
                <p className="mt-1.5 text-sm text-[var(--muted)] leading-relaxed px-1">
                  {modeSupport}
                </p>
              </div>

              {/* 5–6. Fields */}
              <div className="mt-6 space-y-3.5">
                {(mode === 'otp-request' || mode === 'otp-verify') && (
                  <label className="block">
                    <span className={labelClass}>Registered mobile</span>
                    <input
                      id="recovery-mobile"
                      type="tel"
                      inputMode="tel"
                      autoComplete="tel"
                      required
                      value={mobile}
                      onChange={(e) => setMobile(e.target.value)}
                      placeholder="10-digit mobile number"
                      className={fieldClass}
                      readOnly={mode === 'otp-verify'}
                    />
                  </label>
                )}

                {mode === 'otp-verify' && (
                  <label className="block">
                    <span className={labelClass}>6-digit code</span>
                    <input
                      id="recovery-otp"
                      type="text"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      required
                      pattern="\d{6}"
                      maxLength={6}
                      value={otp}
                      onChange={(e) => setOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      placeholder="••••••"
                      className={fieldClass}
                    />
                  </label>
                )}

                {(mode === 'login' ||
                  mode === 'forgot' ||
                  mode === 'reset' ||
                  mode === 'bootstrap') && (
                <label className="block">
                  <span className={labelClass}>Email or username</span>
                  <motion.div
                    animate={{
                      boxShadow:
                        focused === 'email'
                          ? '0 0 0 3px color-mix(in srgb, var(--blue-500) 20%, transparent)'
                          : '0 0 0 0 transparent',
                    }}
                    className="rounded-xl"
                  >
                    <input
                      id="login-email"
                      type="email"
                      autoComplete="username"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      onFocus={() => setFocused('email')}
                      onBlur={() => setFocused(null)}
                      placeholder="owner@example.com"
                      className={fieldClass}
                    />
                  </motion.div>
                </label>
                )}

                {(mode === 'login' || mode === 'bootstrap') && (
                  <label className="block">
                    <span className={labelClass}>Password</span>
                    <motion.div
                      animate={{
                        boxShadow:
                          focused === 'password'
                            ? '0 0 0 3px color-mix(in srgb, var(--blue-500) 20%, transparent)'
                            : '0 0 0 0 transparent',
                      }}
                      className="relative rounded-xl"
                    >
                      <input
                        id="login-password"
                        type={showPassword ? 'text' : 'password'}
                        autoComplete={
                          mode === 'bootstrap' ? 'new-password' : 'current-password'
                        }
                        required
                        minLength={mode === 'bootstrap' ? 12 : undefined}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        onFocus={() => setFocused('password')}
                        onBlur={() => setFocused(null)}
                        placeholder={
                          mode === 'bootstrap'
                            ? '12+ chars, upper, lower, number, special'
                            : 'Enter password'
                        }
                        className={`${fieldClass} pr-14`}
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((v) => !v)}
                        className="absolute right-1 top-1/2 -translate-y-1/2 inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg text-xs font-bold uppercase tracking-wide text-[var(--primary)] hover:bg-[var(--frost-100)] cursor-pointer"
                      >
                        {showPassword ? 'Hide' : 'Show'}
                      </button>
                    </motion.div>
                  </label>
                )}

                {mode === 'bootstrap' && (
                  <label className="block">
                    <span className={labelClass}>Confirm password</span>
                    <input
                      id="bootstrap-confirm"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      required
                      minLength={12}
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Re-enter password"
                      className={fieldClass}
                    />
                  </label>
                )}

                {mode === 'otp-reset' && (
                  <>
                    <label className="block">
                      <span className={labelClass}>New password</span>
                      <input
                        type={showNewPassword ? 'text' : 'password'}
                        autoComplete="new-password"
                        required
                        minLength={12}
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        className={fieldClass}
                      />
                    </label>
                    <label className="block">
                      <span className={labelClass}>Confirm password</span>
                      <input
                        type={showNewPassword ? 'text' : 'password'}
                        autoComplete="new-password"
                        required
                        minLength={12}
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        className={fieldClass}
                      />
                    </label>
                    <button
                      type="button"
                      onClick={() => setShowNewPassword((v) => !v)}
                      className="text-xs font-bold uppercase tracking-wide text-[var(--primary)] cursor-pointer"
                    >
                      {showNewPassword ? 'Hide' : 'Show'} passwords
                    </button>
                  </>
                )}

                {mode === 'reset' && (
                  <>
                    <label className="block">
                      <span className={labelClass}>Reset token</span>
                      <input
                        id="reset-token"
                        type="text"
                        autoComplete="one-time-code"
                        required
                        value={resetToken}
                        onChange={(e) => setResetToken(e.target.value)}
                        onFocus={() => setFocused('token')}
                        onBlur={() => setFocused(null)}
                        placeholder="Paste token from data/PASSWORD_RESET_TOKEN*.txt"
                        className={`${fieldClass} font-mono text-sm`}
                      />
                    </label>

                    <label className="block">
                      <span className={labelClass}>New password</span>
                      <div className="relative">
                        <input
                          id="new-password"
                          type={showNewPassword ? 'text' : 'password'}
                          autoComplete="new-password"
                          required
                          minLength={12}
                          value={newPassword}
                          onChange={(e) => setNewPassword(e.target.value)}
                          placeholder="12+ chars, upper, lower, number, special"
                          className={`${fieldClass} pr-14`}
                        />
                        <button
                          type="button"
                          onClick={() => setShowNewPassword((v) => !v)}
                          className="absolute right-1 top-1/2 -translate-y-1/2 inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg text-xs font-bold uppercase tracking-wide text-[var(--primary)] hover:bg-[var(--frost-100)] cursor-pointer"
                        >
                          {showNewPassword ? 'Hide' : 'Show'}
                        </button>
                      </div>
                    </label>

                    <label className="block">
                      <span className={labelClass}>Confirm new password</span>
                      <input
                        id="confirm-password"
                        type={showNewPassword ? 'text' : 'password'}
                        autoComplete="new-password"
                        required
                        minLength={12}
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        placeholder="Re-enter new password"
                        className={fieldClass}
                      />
                    </label>
                  </>
                )}
              </div>

              <AnimatePresence mode="wait">
                {error && (
                  <motion.div
                    key={error}
                    role="alert"
                    initial={{ opacity: 0, y: -6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0 }}
                    className="mt-3.5 rounded-xl border border-[var(--error-text)]/25 bg-[var(--danger-15)] px-3 py-2.5 text-sm text-[var(--error-text)]"
                  >
                    {error}
                  </motion.div>
                )}
                {success && (
                  <motion.div
                    key={success}
                    role="status"
                    initial={{ opacity: 0, y: -6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0 }}
                    className="mt-3.5 rounded-xl border border-[var(--success-text)]/25 bg-[var(--success-15)] px-3 py-2.5 text-sm text-[var(--success-text)]"
                  >
                    {success}
                  </motion.div>
                )}
              </AnimatePresence>

              {/* 7. Sign In */}
              <button
                type="submit"
                disabled={submitting}
                className="mt-5 w-full min-h-11 rounded-xl bg-[var(--primary)] px-4 py-3 text-[15px] font-bold text-white shadow-sm hover:bg-[var(--primary-hover)] cursor-pointer disabled:cursor-not-allowed disabled:opacity-60 transition-colors"
              >
                {mode === 'login'
                  ? submitting
                    ? 'Signing in…'
                    : 'Sign In'
                  : mode === 'forgot'
                    ? submitting
                      ? 'Sending…'
                      : 'Send reset token'
                    : mode === 'otp-request'
                      ? submitting
                        ? 'Sending code…'
                        : 'Send verification code'
                      : mode === 'otp-verify'
                        ? submitting
                          ? 'Verifying…'
                          : 'Verify code'
                        : mode === 'bootstrap'
                          ? submitting
                            ? 'Creating admin…'
                            : 'Create administrator'
                          : submitting
                            ? 'Updating…'
                            : 'Update password'}
              </button>

              {/* 8–9. Remember / Forgot / mode links */}
              {mode === 'login' ? (
                <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <label className="inline-flex min-h-11 cursor-pointer select-none items-center gap-2.5 text-sm text-[var(--ink)]">
                    <input
                      type="checkbox"
                      checked={rememberMe}
                      onChange={(e) => setRememberMe(e.target.checked)}
                      className="h-4 w-4 cursor-pointer accent-[var(--primary)]"
                    />
                    Remember Me
                  </label>
                  <button
                    type="button"
                    onClick={() => void openForgot()}
                    className="inline-flex min-h-11 items-center justify-center text-sm font-semibold text-[var(--primary)] hover:underline underline-offset-2 cursor-pointer"
                  >
                    Forgot Password?
                  </button>
                </div>
              ) : mode === 'bootstrap' ? (
                <p className="mt-4 text-center text-sm text-[var(--muted)]">
                  This one-time setup creates the only administrator for this
                  installation.
                </p>
              ) : (
                <div className="mt-4 flex flex-col items-center gap-1">
                  <button
                    type="button"
                    onClick={() => switchMode('login')}
                    className="inline-flex min-h-11 items-center text-sm font-semibold text-[var(--primary)] hover:underline underline-offset-2 cursor-pointer"
                  >
                    ← Back to sign in
                  </button>
                  {mode === 'forgot' && (
                    <button
                      type="button"
                      onClick={() => switchMode('reset')}
                      className="inline-flex min-h-11 items-center text-sm font-semibold text-[var(--primary)] hover:underline underline-offset-2 cursor-pointer"
                    >
                      I already have a token →
                    </button>
                  )}
                  {mode === 'reset' && (
                    <button
                      type="button"
                      onClick={() => switchMode('forgot')}
                      className="inline-flex min-h-11 items-center text-sm font-semibold text-[var(--primary)] hover:underline underline-offset-2 cursor-pointer"
                    >
                      Request a new token
                    </button>
                  )}
                  {(mode === 'otp-request' || mode === 'otp-verify') && (
                    <button
                      type="button"
                      onClick={() => switchMode('forgot')}
                      className="inline-flex min-h-11 items-center text-sm font-semibold text-[var(--primary)] hover:underline underline-offset-2 cursor-pointer"
                    >
                      Use offline administrator recovery
                    </button>
                  )}
                </div>
              )}
            </form>

            <p className="mt-5 text-center text-[11px] text-[var(--muted)]">
              Authorized access only
            </p>
          </motion.div>
        </div>
      </div>
    );
  }

  return (
    <div className="login-screen relative min-h-dvh w-full overflow-hidden bg-[var(--navy-900)] text-white">
      {/* Full-bleed animated backdrop */}
      <div className="pointer-events-none absolute inset-0" aria-hidden>
        <div className="absolute inset-0 bg-grad-navy" />
        <div className="login-mesh absolute inset-0 opacity-40" />
        <motion.div
          className="absolute -left-[18%] -top-[20%] h-[55vmax] w-[55vmax] rounded-full bg-[var(--gold)]/20 blur-3xl"
          animate={{ x: [0, 40, -20, 0], y: [0, 30, -10, 0], scale: [1, 1.08, 0.96, 1] }}
          transition={{ duration: 14, repeat: Infinity, ease: 'easeInOut' }}
        />
        <motion.div
          className="absolute -right-[10%] top-[10%] h-[42vmax] w-[42vmax] rounded-full bg-[var(--ice)]/25 blur-3xl"
          animate={{ x: [0, -50, 20, 0], y: [0, 40, -25, 0], scale: [1, 0.92, 1.06, 1] }}
          transition={{ duration: 16, repeat: Infinity, ease: 'easeInOut' }}
        />
        <motion.div
          className="absolute bottom-[-20%] left-[25%] h-[48vmax] w-[48vmax] rounded-full bg-[var(--primary-hover)]/50 blur-3xl"
          animate={{ x: [0, 30, -40, 0], y: [0, -35, 15, 0] }}
          transition={{ duration: 18, repeat: Infinity, ease: 'easeInOut' }}
        />
        <motion.div
          className="absolute left-[12%] top-[22%] h-40 w-40 rounded-full border border-white/15"
          animate={{ y: [0, -18, 0], rotate: [0, 12, 0] }}
          transition={{ duration: 7, repeat: Infinity, ease: 'easeInOut' }}
        />
        <motion.div
          className="absolute right-[18%] bottom-[18%] h-28 w-28 rounded-full border border-[var(--gold)]/35"
          animate={{ y: [0, 22, 0], rotate: [0, -16, 0] }}
          transition={{ duration: 8, repeat: Infinity, ease: 'easeInOut' }}
        />
        <motion.div
          className="absolute right-[8%] top-[42%] h-3 w-3 rounded-full bg-[var(--gold)]"
          animate={{ opacity: [0.3, 1, 0.3], scale: [1, 1.4, 1] }}
          transition={{ duration: 2.4, repeat: Infinity }}
        />
        <motion.div
          className="absolute left-[40%] top-[16%] h-2 w-2 rounded-full bg-white"
          animate={{ opacity: [0.2, 0.9, 0.2], y: [0, -10, 0] }}
          transition={{ duration: 3.2, repeat: Infinity }}
        />
      </div>

      <div className="relative z-10 grid min-h-dvh grid-cols-2">
        {/* Left — brand hero (full height) */}
        <section className="relative flex flex-col justify-between px-6 py-8 sm:px-10 sm:py-10 lg:px-14 lg:py-12">
          <motion.div
            className="flex items-center gap-3"
            initial={{ opacity: 0, y: -16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5 }}
          >
            <motion.div
              className="relative h-14 w-14 overflow-hidden rounded-2xl border border-white/25 shadow-card bg-[var(--primary-hover)]"
              whileHover={{ scale: 1.06, rotate: -3 }}
              transition={{ type: 'spring', stiffness: 320, damping: 18 }}
            >
              <img
                src="/srsb-logo.jpg"
                alt="SRSB"
                className="h-full w-full object-cover"
              />
              <span className="pointer-events-none absolute inset-0 bg-gradient-to-tr from-transparent to-[var(--gold)]/25" />
            </motion.div>
            <div>
              <p className="font-display text-xs font-bold uppercase tracking-[0.2em] text-[var(--gold)]">
                SRSB
              </p>
              <p className="text-sm text-white/75">Associate Ledger</p>
            </div>
          </motion.div>

          <div className="my-10 max-w-xl lg:my-0">
            <motion.div
              custom={0}
              variants={fadeUp}
              initial="hidden"
              animate="show"
              className="mb-4 inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/10 px-3 py-1.5 text-[11px] font-semibold uppercase tracking-[0.14em] text-[var(--gold)] backdrop-blur-md"
            >
              <Sparkles className="h-3.5 w-3.5" />
              IT · GST · Live
            </motion.div>

            <motion.h1
              custom={1}
              variants={fadeUp}
              initial="hidden"
              animate="show"
              className="font-display text-[clamp(2.75rem,8vw,5.5rem)] font-extrabold uppercase leading-[0.92] tracking-[-0.03em]"
            >
              Welcome
              <span className="block bg-gradient-to-r from-white via-white to-[var(--gold)] bg-clip-text text-transparent">
                back.
              </span>
            </motion.h1>

            <motion.p
              custom={2}
              variants={fadeUp}
              initial="hidden"
              animate="show"
              className="mt-4 font-display text-xl font-bold uppercase tracking-[0.18em] text-white/90 sm:text-2xl"
            >
              Associate
            </motion.p>

            <motion.p
              custom={3}
              variants={fadeUp}
              initial="hidden"
              animate="show"
              className="mt-5 max-w-md text-base leading-relaxed text-white/70"
            >
              Manage Income Tax &amp; GST filings, client money, summaries, and
              Excel import / export — all in one clean workspace.
            </motion.p>

            <motion.div
              custom={4}
              variants={fadeUp}
              initial="hidden"
              animate="show"
              className="mt-8 flex flex-wrap gap-2"
            >
              {['Fees tracked', 'Excel ready', 'Fast search'].map((tag) => (
                <span
                  key={tag}
                  className="rounded-full border border-white/15 bg-white/8 px-3 py-1 text-xs font-medium text-white/80 backdrop-blur-sm"
                >
                  {tag}
                </span>
              ))}
            </motion.div>

            <motion.div
              className="mt-8 h-1.5 w-20 origin-left rounded-full bg-[var(--gold)]"
              initial={{ scaleX: 0 }}
              animate={{ scaleX: 1 }}
              transition={{ delay: 0.55, duration: 0.6, ease: [0.22, 1, 0.36, 1] }}
            />
          </div>

          <motion.p
            className="text-xs text-white/45"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ delay: 0.8 }}
          >
            SRSB Associate · Authorized access only
          </motion.p>
        </section>

        {/* Right — full-height form panel */}
        <section className="relative flex items-center justify-center px-4 pb-6 pt-2 sm:px-8 sm:pb-10 lg:px-10 lg:py-12 xl:px-14">
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-l from-black/20 via-transparent to-transparent" />

          <motion.form
            key={mode}
            onSubmit={onSubmit}
            initial={{ opacity: 0, y: 48, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            transition={{ delay: 0.15, duration: 0.55, ease: [0.22, 1, 0.36, 1] }}
            className="relative z-10 w-full max-w-[540px] lg:max-w-[580px] rounded-[32px] border border-white/70 bg-white px-7 py-10 shadow-[0_30px_80px_rgb(15_23_42/0.35)] sm:px-10 sm:py-12 lg:min-h-[560px] lg:flex lg:flex-col lg:justify-center"
          >
            <div className="mb-8">
              <h2 className="font-display text-4xl sm:text-[2.75rem] font-extrabold tracking-tight text-[var(--ink)]">
                {modeHeading}
              </h2>
              <p className="mt-3 text-base text-[var(--muted)]">{modeSupport}</p>
            </div>

            <div className="space-y-5">
              {(mode === 'otp-request' || mode === 'otp-verify') && (
                <label className="block space-y-2">
                  <span className="text-base font-medium text-[var(--muted)]">
                    Registered mobile
                  </span>
                  <input
                    id="recovery-mobile-desktop"
                    type="tel"
                    inputMode="tel"
                    autoComplete="tel"
                    required
                    value={mobile}
                    onChange={(e) => setMobile(e.target.value)}
                    placeholder="10-digit mobile number"
                    readOnly={mode === 'otp-verify'}
                    className="w-full rounded-2xl border border-[var(--line)] bg-[var(--frost-100)] px-4 py-4 text-base text-[var(--ink)] outline-none focus:border-[var(--blue-500)] focus:bg-white"
                  />
                </label>
              )}

              {mode === 'otp-verify' && (
                <label className="block space-y-2">
                  <span className="text-base font-medium text-[var(--muted)]">
                    6-digit code
                  </span>
                  <input
                    id="recovery-otp-desktop"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    required
                    pattern="\d{6}"
                    maxLength={6}
                    value={otp}
                    onChange={(e) =>
                      setOtp(e.target.value.replace(/\D/g, '').slice(0, 6))
                    }
                    placeholder="••••••"
                    className="w-full rounded-2xl border border-[var(--line)] bg-[var(--frost-100)] px-4 py-4 text-base text-[var(--ink)] outline-none focus:border-[var(--blue-500)] focus:bg-white"
                  />
                </label>
              )}

              {(mode === 'login' ||
                mode === 'forgot' ||
                mode === 'reset' ||
                mode === 'bootstrap') && (
              <label className="block space-y-2">
                <span className="text-base font-medium text-[var(--muted)]">
                  Email or username
                </span>
                <motion.div
                  animate={{
                    boxShadow:
                      focused === 'email'
                        ? '0 0 0 4px color-mix(in srgb, var(--blue-500) 22%, transparent)'
                        : '0 0 0 0 transparent',
                  }}
                  className="rounded-2xl"
                >
                  <input
                    id="login-email"
                    type="email"
                    autoComplete="username"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    onFocus={() => setFocused('email')}
                    onBlur={() => setFocused(null)}
                    placeholder="owner@example.com"
                    className="w-full rounded-2xl border border-[var(--line)] bg-[var(--frost-100)] px-4 py-4 text-base text-[var(--ink)] outline-none transition-colors placeholder:text-[var(--muted)]/70 focus:border-[var(--blue-500)] focus:bg-white"
                  />
                </motion.div>
              </label>
              )}

              {(mode === 'login' || mode === 'bootstrap') && (
                <label className="block space-y-2">
                  <span className="text-base font-medium text-[var(--muted)]">
                    Password
                  </span>
                  <motion.div
                    animate={{
                      boxShadow:
                        focused === 'password'
                          ? '0 0 0 4px color-mix(in srgb, var(--blue-500) 22%, transparent)'
                          : '0 0 0 0 transparent',
                    }}
                    className="relative rounded-2xl"
                  >
                    <input
                      id="login-password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete={
                        mode === 'bootstrap' ? 'new-password' : 'current-password'
                      }
                      required
                      minLength={mode === 'bootstrap' ? 12 : undefined}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      onFocus={() => setFocused('password')}
                      onBlur={() => setFocused(null)}
                      placeholder={
                        mode === 'bootstrap'
                          ? '12+ chars, upper, lower, number, special'
                          : 'Enter password'
                      }
                      className="w-full rounded-2xl border border-[var(--line)] bg-[var(--frost-100)] px-4 py-4 pr-16 text-base text-[var(--ink)] outline-none transition-colors placeholder:text-[var(--muted)]/70 focus:border-[var(--blue-500)] focus:bg-white"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-extrabold uppercase tracking-wider text-[var(--primary)] transition-colors hover:text-[var(--primary-hover)] cursor-pointer"
                    >
                      {showPassword ? 'Hide' : 'Show'}
                    </button>
                  </motion.div>
                </label>
              )}

              {mode === 'bootstrap' && (
                <label className="block space-y-2">
                  <span className="text-base font-medium text-[var(--muted)]">
                    Confirm password
                  </span>
                  <input
                    id="bootstrap-confirm"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    required
                    minLength={12}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Re-enter password"
                    className="w-full rounded-2xl border border-[var(--line)] bg-[var(--frost-100)] px-4 py-4 text-base text-[var(--ink)] outline-none transition-colors placeholder:text-[var(--muted)]/70 focus:border-[var(--blue-500)] focus:bg-white"
                  />
                </label>
              )}

              {mode === 'otp-reset' && (
                <>
                  <label className="block space-y-2">
                    <span className="text-base font-medium text-[var(--muted)]">
                      New password
                    </span>
                    <input
                      type={showNewPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      required
                      minLength={12}
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      className="w-full rounded-2xl border border-[var(--line)] bg-[var(--frost-100)] px-4 py-4 text-base text-[var(--ink)] outline-none focus:border-[var(--blue-500)] focus:bg-white"
                    />
                  </label>
                  <label className="block space-y-2">
                    <span className="text-base font-medium text-[var(--muted)]">
                      Confirm password
                    </span>
                    <input
                      type={showNewPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      required
                      minLength={12}
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      className="w-full rounded-2xl border border-[var(--line)] bg-[var(--frost-100)] px-4 py-4 text-base text-[var(--ink)] outline-none focus:border-[var(--blue-500)] focus:bg-white"
                    />
                  </label>
                </>
              )}

              {mode === 'reset' && (
                <>
                  <label className="block space-y-2">
                    <span className="text-base font-medium text-[var(--muted)]">
                      Reset token
                    </span>
                    <input
                      id="reset-token"
                      type="text"
                      autoComplete="one-time-code"
                      required
                      value={resetToken}
                      onChange={(e) => setResetToken(e.target.value)}
                      onFocus={() => setFocused('token')}
                      onBlur={() => setFocused(null)}
                      placeholder="Paste token from data/PASSWORD_RESET_TOKEN*.txt"
                      className="w-full rounded-2xl border border-[var(--line)] bg-[var(--frost-100)] px-4 py-4 font-mono text-sm text-[var(--ink)] outline-none transition-colors placeholder:text-[var(--muted)]/70 focus:border-[var(--blue-500)] focus:bg-white"
                    />
                  </label>

                  <label className="block space-y-2">
                    <span className="text-base font-medium text-[var(--muted)]">
                      New password
                    </span>
                    <div className="relative">
                      <input
                        id="new-password"
                        type={showNewPassword ? 'text' : 'password'}
                        autoComplete="new-password"
                        required
                        minLength={12}
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        placeholder="12+ chars, upper, lower, number, special"
                        className="w-full rounded-2xl border border-[var(--line)] bg-[var(--frost-100)] px-4 py-4 pr-16 text-base text-[var(--ink)] outline-none transition-colors placeholder:text-[var(--muted)]/70 focus:border-[var(--blue-500)] focus:bg-white"
                      />
                      <button
                        type="button"
                        onClick={() => setShowNewPassword((v) => !v)}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-extrabold uppercase tracking-wider text-[var(--primary)] transition-colors hover:text-[var(--primary-hover)] cursor-pointer"
                      >
                        {showNewPassword ? 'Hide' : 'Show'}
                      </button>
                    </div>
                  </label>

                  <label className="block space-y-2">
                    <span className="text-base font-medium text-[var(--muted)]">
                      Confirm new password
                    </span>
                    <input
                      id="confirm-password"
                      type={showNewPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      required
                      minLength={12}
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Re-enter new password"
                      className="w-full rounded-2xl border border-[var(--line)] bg-[var(--frost-100)] px-4 py-4 text-base text-[var(--ink)] outline-none transition-colors placeholder:text-[var(--muted)]/70 focus:border-[var(--blue-500)] focus:bg-white"
                    />
                  </label>
                </>
              )}
            </div>

            {mode === 'login' ? (
              <div className="mt-5 flex items-center justify-between gap-3">
                <label className="inline-flex cursor-pointer select-none items-center gap-2.5 text-base text-[var(--ink)]">
                  <input
                    type="checkbox"
                    checked={rememberMe}
                    onChange={(e) => setRememberMe(e.target.checked)}
                    className="h-5 w-5 cursor-pointer accent-[var(--primary)]"
                  />
                  Remember me
                </label>
                <button
                  type="button"
                  onClick={() => void openForgot()}
                  className="text-sm font-semibold text-[var(--primary)] hover:text-[var(--primary-hover)] cursor-pointer underline-offset-2 hover:underline"
                >
                  Forgot password?
                </button>
              </div>
            ) : mode === 'bootstrap' ? (
              <p className="mt-5 text-sm text-[var(--muted)]">
                This one-time setup creates the only administrator for this
                installation.
              </p>
            ) : (
              <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2">
                <button
                  type="button"
                  onClick={() => switchMode('login')}
                  className="text-sm font-semibold text-[var(--primary)] hover:text-[var(--primary-hover)] cursor-pointer underline-offset-2 hover:underline"
                >
                  ← Back to sign in
                </button>
                {mode === 'forgot' && (
                  <button
                    type="button"
                    onClick={() => switchMode('reset')}
                    className="text-sm font-semibold text-[var(--primary)] hover:text-[var(--primary-hover)] cursor-pointer underline-offset-2 hover:underline"
                  >
                    I already have a token →
                  </button>
                )}
                {mode === 'reset' && (
                  <button
                    type="button"
                    onClick={() => switchMode('forgot')}
                    className="text-sm font-semibold text-[var(--primary)] hover:text-[var(--primary-hover)] cursor-pointer underline-offset-2 hover:underline"
                  >
                    Request a new token
                  </button>
                )}
                {(mode === 'otp-request' || mode === 'otp-verify') && (
                  <button
                    type="button"
                    onClick={() => switchMode('forgot')}
                    className="text-sm font-semibold text-[var(--primary)] hover:text-[var(--primary-hover)] cursor-pointer underline-offset-2 hover:underline"
                  >
                    Use offline administrator recovery
                  </button>
                )}
              </div>
            )}

            <AnimatePresence mode="wait">
              {error && (
                <motion.div
                  key={error}
                  role="alert"
                  initial={{ opacity: 0, y: -8, height: 0 }}
                  animate={{ opacity: 1, y: 0, height: 'auto' }}
                  exit={{ opacity: 0, y: -6 }}
                  className="mt-5 overflow-hidden rounded-2xl border border-[var(--error-text)]/25 bg-[var(--danger-15)] px-3 py-2.5 text-sm text-[var(--error-text)]"
                >
                  {error}
                </motion.div>
              )}
              {success && (
                <motion.div
                  key={success}
                  role="status"
                  initial={{ opacity: 0, y: -8, height: 0 }}
                  animate={{ opacity: 1, y: 0, height: 'auto' }}
                  exit={{ opacity: 0, y: -6 }}
                  className="mt-5 overflow-hidden rounded-2xl border border-[var(--success-text)]/25 bg-[var(--success-15)] px-3 py-2.5 text-sm text-[var(--success-text)]"
                >
                  {success}
                </motion.div>
              )}
            </AnimatePresence>

            <motion.button
              type="submit"
              disabled={submitting}
              whileHover={{ scale: submitting ? 1 : 1.02, y: submitting ? 0 : -1 }}
              whileTap={{ scale: submitting ? 1 : 0.98 }}
              className="relative mt-8 w-full min-h-[60px] overflow-hidden rounded-2xl bg-[var(--primary)] hover:bg-[var(--primary-hover)] disabled:bg-[var(--primary-disabled)] px-4 py-5 text-lg font-bold tracking-wide text-white shadow-card cursor-pointer disabled:cursor-not-allowed disabled:opacity-60"
            >
              <motion.span
                className="pointer-events-none absolute inset-0 bg-gradient-to-r from-transparent via-white/25 to-transparent"
                animate={{ x: ['-120%', '120%'] }}
                transition={{ duration: 2.4, repeat: Infinity, ease: 'linear', repeatDelay: 1.2 }}
              />
              <span className="relative">
                {mode === 'login'
                  ? submitting
                    ? 'Signing in…'
                    : 'Sign in →'
                  : mode === 'forgot'
                    ? submitting
                      ? 'Sending…'
                      : 'Send reset token →'
                    : mode === 'otp-request'
                      ? submitting
                        ? 'Sending code…'
                        : 'Send verification code →'
                      : mode === 'otp-verify'
                        ? submitting
                          ? 'Verifying…'
                          : 'Verify code →'
                        : mode === 'bootstrap'
                          ? submitting
                            ? 'Creating admin…'
                            : 'Create administrator →'
                          : submitting
                            ? 'Updating…'
                            : 'Update password →'}
              </span>
            </motion.button>

            <p className="mt-6 text-center text-sm text-[var(--muted)]">
              Associate IT &amp; GST Management · Authorized access only
            </p>
          </motion.form>
        </section>
      </div>
    </div>
  );
}