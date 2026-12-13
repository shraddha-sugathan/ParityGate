/**
 * Same-origin API helper.
 *
 * The CSRF token is held in memory only. It is never written to localStorage,
 * so it cannot outlive the signed-in account in the browser.
 */
let csrfToken = '';

export const setCsrfToken = (value: string) => {
  csrfToken = value || '';
};

export const getCsrfToken = () => csrfToken;

export class ApiError extends Error {
  status: number;
  code?: string;
  constructor(status: number, message: string, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export async function apiFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers || {});
  const method = (init.method || 'GET').toUpperCase();
  if (!['GET', 'HEAD', 'OPTIONS'].includes(method) && csrfToken) {
    headers.set('x-csrf-token', csrfToken);
  }
  const response = await fetch(input, { ...init, headers, credentials: 'same-origin' });
  if (response.status === 401) {
    window.dispatchEvent(new CustomEvent('parity:session-expired'));
  }
  return response;
}

export async function readJson<T>(response: Response): Promise<T> {
  const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) {
    throw new ApiError(
      response.status,
      String(data.detail || data.message || data.error || `Request failed (${response.status})`),
      typeof data.code === 'string' ? data.code : undefined,
    );
  }
  return data as T;
}
