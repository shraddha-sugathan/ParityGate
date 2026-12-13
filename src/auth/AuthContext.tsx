import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { apiFetch, readJson, setCsrfToken, ApiError } from '../services/http';
import { clearWorkspace } from '../services/paritygate';

export type AuthUser = {
  id: string;
  email: string;
  role: 'USER' | 'REVIEWER' | 'ADMIN';
  emailVerified: boolean;
  storageQuotaBytes: number;
  createdAt?: string;
  aiConsent?: boolean;
};

type SessionResponse = { ok: boolean; user: AuthUser; csrfToken: string };

type RegisterResult = {
  message: string;
  expiresInMinutes: number;
  cooldownSeconds: number;
};

type ResendResult = {
  message: string;
  cooldownSeconds: number;
  alreadyVerified?: boolean;
};

type AuthApi = {
  ready: boolean;
  user: AuthUser | null;
  login: (email: string, password: string) => Promise<void>;
  register: (email: string, password: string, aiConsent: boolean) => Promise<RegisterResult>;
  logout: () => Promise<void>;
  verifyEmail: (token: string) => Promise<void>;
  resendVerification: (email: string) => Promise<ResendResult>;
  requestReset: (email: string) => Promise<string>;
  resetPassword: (token: string, password: string) => Promise<void>;
  refreshUser: () => Promise<void>;
  setUser: (user: AuthUser) => void;
  lastError: string;
  clearError: () => void;
};

export const AuthContext = createContext<AuthApi | null>(null);

const EMAIL_UNVERIFIED = 'EMAIL_UNVERIFIED';

function messageFor(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === 'BAD_CREDENTIALS') return 'The email address or password is incorrect.';
    if (error.code === EMAIL_UNVERIFIED) return 'Verify your email address before signing in.';
    if (error.code === 'LOCKED') return 'Too many failed attempts. Try again in a few minutes.';
    if (error.code === 'RATE_LIMITED') return 'Too many requests. Wait a minute and try again.';
    return error.message;
  }
  return error instanceof Error ? error.message : 'The request failed.';
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUserState] = useState<AuthUser | null>(null);
  const [ready, setReady] = useState(false);
  const [lastError, setLastError] = useState('');

  const setUser = useCallback((next: AuthUser) => setUserState(next), []);

  const refreshUser = useCallback(async () => {
    try {
      const response = await apiFetch('/api/auth/session');
      if (response.status === 401) {
        setCsrfToken('');
        setUserState(null);
        return;
      }
      const data = await readJson<SessionResponse>(response);
      setCsrfToken(data.csrfToken);
      setUserState(data.user);
    } catch {
      setUserState(null);
    }
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      await refreshUser();
      if (active) setReady(true);
    })();
    return () => {
      active = false;
    };
  }, [refreshUser]);

  useEffect(() => {
    const onExpired = () => {
      setCsrfToken('');
      clearWorkspace();
      setUserState(null);
      setLastError('Your session ended. Sign in again to continue.');
    };
    window.addEventListener('parity:session-expired', onExpired);
    return () => window.removeEventListener('parity:session-expired', onExpired);
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    setLastError('');
    const response = await apiFetch('/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    if (!response.ok) {
      const err = await toError(response);
      throw new ApiError(response.status, messageFor(err), err.code);
    }
    const data = await readJson<SessionResponse>(response);
    setCsrfToken(data.csrfToken);
    setUserState(data.user);
  }, []);

  const register = useCallback(async (email: string, password: string, aiConsent: boolean): Promise<RegisterResult> => {
    setLastError('');
    const response = await apiFetch('/api/auth/register', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password, aiConsent }),
    });
    const data = await readJson<{
      ok: boolean;
      message?: string;
      expiresInMinutes?: number;
      cooldownSeconds?: number;
    }>(response).catch((error: unknown) => {
      const code = error instanceof ApiError ? error.code : undefined;
      throw new ApiError(response.status, messageFor(error), code);
    });
    return {
      message: data.message || 'Check your email for a verification link.',
      expiresInMinutes: data.expiresInMinutes ?? 30,
      cooldownSeconds: data.cooldownSeconds ?? 60,
    };
  }, []);

  const logout = useCallback(async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } finally {
      setCsrfToken('');
      clearWorkspace();
      setUserState(null);
    }
  }, []);

  const verifyEmail = useCallback(async (token: string) => {
    const response = await apiFetch('/api/auth/verify-email', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token }),
    });
    await readJson(response);
  }, []);

  const resendVerification = useCallback(async (email: string): Promise<ResendResult> => {
    const response = await apiFetch('/api/auth/verify-email/resend', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email }),
    });
    const data = await readJson<{ message?: string; cooldownSeconds?: number; alreadyVerified?: boolean }>(response);
    return {
      message: data.message || 'If an unverified account exists for that email address, a new verification link has been sent.',
      cooldownSeconds: data.cooldownSeconds ?? 60,
      alreadyVerified: data.alreadyVerified,
    };
  }, []);

  const requestReset = useCallback(async (email: string) => {
    const response = await apiFetch('/api/auth/password/forgot', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email }),
    });
    const data = await readJson<{ message?: string }>(response);
    return data.message || 'If an account exists for that address, a reset link has been sent.';
  }, []);

  const resetPassword = useCallback(async (token: string, password: string) => {
    const response = await apiFetch('/api/auth/password/reset', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token, password }),
    });
    await readJson(response);
  }, []);

  const value = useMemo<AuthApi>(
    () => ({
      ready,
      user,
      login,
      register,
      logout,
      verifyEmail,
      resendVerification,
      requestReset,
      resetPassword,
      refreshUser,
      setUser,
      lastError,
      clearError: () => setLastError(''),
    }),
    [ready, user, login, register, logout, verifyEmail, resendVerification, requestReset, resetPassword, refreshUser, setUser, lastError],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

async function toError(response: Response): Promise<ApiError> {
  const data = (await response.json().catch(() => ({}))) as { code?: string; detail?: string; message?: string };
  return new ApiError(response.status, data.detail || data.message || 'Request failed.', data.code);
}

export function useAuth(): AuthApi {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used inside AuthProvider');
  return context;
}
