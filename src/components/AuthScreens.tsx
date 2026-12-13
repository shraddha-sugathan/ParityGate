import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useAuth } from '../auth/AuthContext';
import { ApiError } from '../services/http';
import Glyph, { Logo } from './Glyph';

type Mode =
  | 'login'
  | 'register'
  | 'verify_pending'
  | 'verifying'
  | 'verify_success'
  | 'verify_expired'
  | 'verify_invalid'
  | 'forgot'
  | 'forgot_sent'
  | 'reset'
  | 'reset_success';

const MIN_PASSWORD = 12;

export default function AuthScreens() {
  const { login, register, verifyEmail, resendVerification, requestReset, resetPassword } = useAuth();
  const [mode, setMode] = useState<Mode>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [resetToken, setResetToken] = useState('');
  const [aiConsent, setAiConsent] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [errorCode, setErrorCode] = useState('');
  const [notice, setNotice] = useState('');
  const [expiryMinutes, setExpiryMinutes] = useState(30);
  const [cooldownLeft, setCooldownLeft] = useState(0);
  const autoVerifiedRef = useRef(false);

  const clearMessages = () => {
    setError('');
    setErrorCode('');
    setNotice('');
  };

  useEffect(() => {
    if (cooldownLeft <= 0) return;
    const timer = window.setInterval(() => {
      setCooldownLeft((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldownLeft]);

  // Handle deep links from verification and reset emails:
  // /verify-email?token=..., /?verify=..., /reset-password?token=..., /?reset=...
  useEffect(() => {
    const pathname = window.location.pathname;
    const params = new URLSearchParams(window.location.search);
    const verifyParam = params.get('verify') || (pathname === '/verify-email' ? params.get('token') : null);
    const resetParam = params.get('reset') || (pathname === '/reset-password' ? params.get('token') : null);

    if (pathname === '/verify-email' && !verifyParam && !autoVerifiedRef.current) {
      setMode('verify_invalid');
      setError('This verification link is missing its verification token.');
      return;
    }

    if (verifyParam && !autoVerifiedRef.current) {
      autoVerifiedRef.current = true;
      // Scrub token from the address bar immediately so it does not linger in history/referrers.
      window.history.replaceState({}, '', '/verify-email');
      setMode('verifying');
      clearMessages();
      void (async () => {
        try {
          await verifyEmail(verifyParam.trim());
          setMode('verify_success');
        } catch (caught) {
          const code = caught instanceof ApiError ? caught.code || '' : '';
          setErrorCode(code);
          setError(caught instanceof Error ? caught.message : 'Verification failed.');
          if (code === 'TOKEN_EXPIRED') setMode('verify_expired');
          else setMode('verify_invalid');
        }
      })();
      return;
    }

    if (pathname === '/reset-password' && !resetParam) {
      setMode('forgot');
      setError('This password reset link is missing a token. Request a new reset email below.');
      return;
    }

    if (resetParam) {
      window.history.replaceState({}, '', '/reset-password');
      setResetToken(resetParam);
      setMode('reset');
    }
  }, [verifyEmail]);

  const navigateToLogin = () => {
    if (window.location.pathname !== '/') {
      window.history.replaceState({}, '', '/');
    }
    setMode('login');
    clearMessages();
  };

  const handleResend = async (targetEmail?: string) => {
    const address = (targetEmail ?? email).trim();
    if (!address) {
      setError('Enter the email address you registered with to resend the verification email.');
      return;
    }
    setBusy(true);
    clearMessages();
    try {
      const result = await resendVerification(address);
      setEmail(address);
      setCooldownLeft(result.cooldownSeconds || 60);
      setNotice(result.message);
      if (mode !== 'verify_pending') setMode('verify_pending');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not resend verification email.');
    } finally {
      setBusy(false);
    }
  };

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    clearMessages();
    try {
      if (mode === 'login') {
        await login(email.trim(), password);
      } else if (mode === 'register') {
        if (password !== confirm) throw new Error('The two passwords do not match.');
        if (password.length < MIN_PASSWORD) throw new Error(`Use at least ${MIN_PASSWORD} characters.`);
        const result = await register(email.trim(), password, aiConsent);
        setExpiryMinutes(result.expiresInMinutes || 30);
        setCooldownLeft(result.cooldownSeconds || 60);
        setPassword('');
        setConfirm('');
        setMode('verify_pending');
        setNotice(result.message);
      } else if (mode === 'verify_pending' || mode === 'verify_expired') {
        const result = await resendVerification(email.trim());
        setCooldownLeft(result.cooldownSeconds || 60);
        setNotice(result.message);
        setMode('verify_pending');
      } else if (mode === 'forgot') {
        const msg = await requestReset(email.trim());
        setCooldownLeft(60);
        setNotice(msg);
        setMode('forgot_sent');
      } else if (mode === 'reset') {
        if (password !== confirm) throw new Error('The two passwords do not match.');
        if (password.length < MIN_PASSWORD) throw new Error(`Use at least ${MIN_PASSWORD} characters.`);
        await resetPassword(resetToken.trim(), password);
        setResetToken('');
        setPassword('');
        setConfirm('');
        setMode('reset_success');
      }
    } catch (caught) {
      const code = caught instanceof ApiError ? caught.code || '' : '';
      setErrorCode(code);
      setError(caught instanceof Error ? caught.message : 'The request failed.');
    } finally {
      setBusy(false);
    }
  };

  const title =
    mode === 'login'
      ? 'Sign in to Parity'
      : mode === 'register'
        ? 'Create your Parity account'
        : mode === 'verify_pending'
          ? 'Check your email'
          : mode === 'verifying'
            ? 'Verifying your email…'
            : mode === 'verify_success'
              ? 'Email verified'
              : mode === 'verify_expired'
                ? 'Verification link expired'
                : mode === 'verify_invalid'
                  ? 'Verification link invalid'
                  : mode === 'forgot'
                    ? 'Reset your password'
                    : mode === 'forgot_sent'
                      ? 'Check your inbox'
                      : mode === 'reset'
                        ? 'Choose a new password'
                        : 'Password updated';

  const lede =
    mode === 'login'
      ? 'Your projects, candidate files and verification evidence are private to your account.'
      : mode === 'register'
        ? 'Accounts are separate and require email verification before sign-in.'
        : mode === 'verify_pending'
          ? `We sent a single-use verification link${email ? ` to ${email}` : ''}. Open that link within ${expiryMinutes} minutes to activate your account.`
          : mode === 'verifying'
            ? 'Validating your verification token with Parity…'
            : mode === 'verify_success'
              ? 'Your email address has been confirmed and the verification token has been consumed.'
              : mode === 'verify_expired'
                ? 'For your security, verification links expire after a short window and can only be used once.'
                : mode === 'verify_invalid'
                  ? 'This verification link is invalid, was replaced by a newer link, or has already been used.'
                  : mode === 'forgot'
                    ? 'Enter your email address. If an account exists, we will send a single-use password reset link.'
                    : mode === 'forgot_sent'
                      ? 'If an account exists for that email address, a password reset link has been sent. It expires in 30 minutes.'
                      : mode === 'reset'
                        ? 'Set a password of at least twelve characters with a letter and a number.'
                        : 'Your password has been updated and all prior sessions have been signed out.';

  return (
    <div className="auth-shell">
      <div className="auth-glow" aria-hidden="true" />
      <section className="auth-card" aria-label="Parity authentication">
        <header className="auth-brand">
          <Logo size={22} />
          <span>Parity</span>
          <em>MULTI-USER WORKSPACE</em>
        </header>

        <h1>{title}</h1>
        <p className="auth-lede">{lede}</p>

        {error ? (
          <div className="auth-banner auth-banner-err" role="alert">
            <Glyph name="warn" size={13} />
            <div>
              <div>{error}</div>
              {mode === 'login' && errorCode === 'EMAIL_UNVERIFIED' && (
                <div className="auth-inline-action">
                  <button
                    type="button"
                    className="auth-inline-btn"
                    disabled={busy || cooldownLeft > 0}
                    onClick={() => void handleResend()}
                  >
                    {cooldownLeft > 0 ? `Resend available in ${cooldownLeft}s` : 'Resend verification email'}
                  </button>
                </div>
              )}
            </div>
          </div>
        ) : null}

        {notice ? (
          <div className="auth-banner" role="status">
            <Glyph name="check" size={13} /> {notice}
          </div>
        ) : null}

        {mode === 'verifying' && (
          <div className="auth-status-box" role="status" aria-live="polite">
            <span className="spin" />
            <span>Confirming your email address…</span>
          </div>
        )}

        {mode === 'verify_success' && (
          <div className="auth-recovery">
            <p className="auth-note">
              Your account is verified. Sign in with your email and password to access your private workspace.
            </p>
            <button type="button" className="btn btn-red auth-submit" onClick={navigateToLogin}>
              <Glyph name="lock" size={13} /> PROCEED TO SIGN IN
            </button>
          </div>
        )}

        {mode === 'verify_invalid' && (
          <div className="auth-recovery">
            <p className="auth-note">
              <strong>Recovery options:</strong> If you already completed verification, you can sign in now. Otherwise,
              request a fresh verification link below.
            </p>
            <div className="auth-actions-stack">
              <button type="button" className="btn btn-red auth-submit" onClick={navigateToLogin}>
                <Glyph name="lock" size={13} /> GO TO SIGN IN
              </button>
              <button
                type="button"
                className="btn btn-outline auth-submit"
                onClick={() => {
                  clearMessages();
                  setMode('verify_pending');
                }}
              >
                REQUEST NEW VERIFICATION LINK
              </button>
            </div>
          </div>
        )}

        {mode === 'forgot_sent' && (
          <div className="auth-recovery">
            <p className="auth-note">
              Check your inbox and spam folder for an email from Parity with the subject{' '}
              <strong>Reset your Parity password</strong>.
            </p>
            <button type="button" className="btn btn-red auth-submit" onClick={navigateToLogin}>
              <Glyph name="lock" size={13} /> BACK TO SIGN IN
            </button>
          </div>
        )}

        {mode === 'reset_success' && (
          <div className="auth-recovery">
            <p className="auth-note">Use your new password to sign in to Parity.</p>
            <button type="button" className="btn btn-red auth-submit" onClick={navigateToLogin}>
              <Glyph name="lock" size={13} /> SIGN IN WITH NEW PASSWORD
            </button>
          </div>
        )}

        {(mode === 'login' || mode === 'register' || mode === 'verify_pending' || mode === 'verify_expired' || mode === 'forgot' || mode === 'reset') && (
          <form onSubmit={onSubmit} className="auth-form">
            {(mode === 'login' || mode === 'register' || mode === 'verify_pending' || mode === 'verify_expired' || mode === 'forgot') && (
              <label className="auth-field">
                <span>EMAIL</span>
                <input
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  placeholder="you@example.com"
                />
              </label>
            )}

            {(mode === 'login' || mode === 'register' || mode === 'reset') && (
              <label className="auth-field">
                <span>PASSWORD</span>
                <input
                  type="password"
                  autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                  required
                  minLength={mode === 'login' ? 1 : MIN_PASSWORD}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  placeholder={mode === 'login' ? 'Your password' : `At least ${MIN_PASSWORD} characters`}
                />
              </label>
            )}

            {(mode === 'register' || mode === 'reset') && (
              <label className="auth-field">
                <span>CONFIRM PASSWORD</span>
                <input
                  type="password"
                  autoComplete="new-password"
                  required
                  minLength={MIN_PASSWORD}
                  value={confirm}
                  onChange={(event) => setConfirm(event.target.value)}
                />
              </label>
            )}

            {mode === 'register' && (
              <label className="auth-consent">
                <input type="checkbox" checked={aiConsent} onChange={(event) => setAiConsent(event.target.checked)} />
                <span>
                  Allow Google Gemini to process my COBOL source and candidate code for translation and repair. This is
                  required for AI features, and can be changed later in Account settings.
                </span>
              </label>
            )}

            {(mode === 'verify_pending' || mode === 'verify_expired') && (
              <p className="auth-note">
                Check your spam or promotions folder if you do not see the email within a minute. Requesting a new link
                automatically invalidates older verification links.
              </p>
            )}

            <button
              className="btn btn-red auth-submit"
              type="submit"
              disabled={busy || ((mode === 'verify_pending' || mode === 'verify_expired') && cooldownLeft > 0)}
            >
              {busy ? <span className="spin" /> : <Glyph name="lock" size={13} />}
              {mode === 'login'
                ? 'SIGN IN'
                : mode === 'register'
                  ? 'CREATE ACCOUNT'
                  : mode === 'verify_pending' || mode === 'verify_expired'
                    ? cooldownLeft > 0
                      ? `RESEND AVAILABLE IN ${cooldownLeft}S`
                      : 'RESEND VERIFICATION EMAIL'
                    : mode === 'forgot'
                      ? 'SEND RESET LINK'
                      : 'SAVE NEW PASSWORD'}
            </button>
          </form>
        )}

        <nav className="auth-links">
          {mode !== 'login' && (
            <button type="button" onClick={navigateToLogin}>
              Back to sign in
            </button>
          )}
          {mode === 'login' && (
            <>
              <button
                type="button"
                onClick={() => {
                  setMode('register');
                  clearMessages();
                }}
              >
                Create an account
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('forgot');
                  clearMessages();
                }}
              >
                Forgot password
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('verify_pending');
                  clearMessages();
                }}
              >
                Resend verification
              </button>
            </>
          )}
          {mode === 'reset' && (errorCode === 'TOKEN_EXPIRED' || errorCode === 'TOKEN_USED' || errorCode === 'BAD_TOKEN') && (
            <button
              type="button"
              onClick={() => {
                setMode('forgot');
                clearMessages();
              }}
            >
              Request a new reset link
            </button>
          )}
        </nav>

        <footer className="auth-foot">
          <Glyph name="lock" size={11} /> Session cookies are HttpOnly and SameSite=Strict.
        </footer>
      </section>
    </div>
  );
}
