import type { Dashboard as FirmDashboard } from './firm-dashboard';

const DEFAULT_API_URL =
  process.env.NODE_ENV === 'production'
    ? 'https://hisabdost-api.vercel.app'
    : 'http://localhost:4000';

const API_URL = (
  process.env.NEXT_PUBLIC_API_URL ||
  DEFAULT_API_URL
).replace(/\/$/, '');

export const isProductionApi = API_URL === 'https://hisabdost-api.vercel.app';

// Keep the destination with the session, including across tabs and reloads.
// Never retry a failed login against the other service.
const demoApi = 'https://hisabdost-client-lab.vercel.app';
const demoPrefix = 'client-demo:';
export function isClientDemo(token: string | null) {
  return Boolean(token?.startsWith(demoPrefix));
}
export async function login<T extends { token: string }>(email: string, password: string) {
  const address = email.trim().toLowerCase();
  const demo = isProductionApi && /^client[1-5]@demo\.hisabdost\.invalid$/.test(address);
  const result = await request<T>('/auth/login', {
    method: 'POST', skipAuth: true, body: JSON.stringify({ email: address, password, includePartnerHome: !demo }),
  }, demo);
  return demo && result?.token ? { ...result, token: demoPrefix + result.token } : result;
}

export type Business = {
  id: string;
  name: string;
  fiscalYearStartMonth?: number;
  fiscalYearStartDay?: number;
};
export type Session = { id?:string;name?: string; memberships?: Array<{ role?:string; organization?: { type?: string; name?: string } }> };
export type SignInWorkspace = { list: Business[]; identity: Session };

// Hand off the sign-in response to the very next mount only. No company names,
// roles, or balances are written to storage or reused on a refresh.
let pendingWorkspace: { token: string; value: SignInWorkspace; expires: number } | undefined;
export function takeSignInWorkspace(token: string) {
  const next = pendingWorkspace;
  pendingWorkspace = undefined;
  return next?.token === token && Date.now() < next.expires ? next.value : undefined;
}

// A single handoff to the matching partner page. Reloads and all later
// visits fetch a new dashboard. Never persist the team or firm data.
let pendingHome: { token: string; data: FirmDashboard; expires: number } | undefined;
export function takePartnerHome() {
  const entry = pendingHome;
  pendingHome = undefined;
  return entry && entry.token === getToken() && Date.now() < entry.expires ? entry.data : undefined;
}

const TOKEN_KEY = 'pakbooks_token';
const BUSINESS_KEY = 'pakbooks_business_id';

type ApiOptions = RequestInit & {
  skipAuth?: boolean;
  binary?: boolean;
};

export function getToken() {
  if (typeof window === 'undefined') {
    return null;
  }

  return localStorage.getItem(TOKEN_KEY);
}

export function setToken(token: string, workspace?: SignInWorkspace, home?: FirmDashboard) {
  if (typeof window === 'undefined') {
    return;
  }

  if (getToken() !== token) localStorage.removeItem(BUSINESS_KEY);
  localStorage.setItem(TOKEN_KEY, token);
  pendingHome = undefined;
  if (home && !isClientDemo(token)) {
    const expires = Date.now() + 5000;
    pendingHome = {token, data: home, expires};
    window.setTimeout(() => {
      if (pendingHome?.expires === expires) pendingHome = undefined;
    }, 5000);
  }
  pendingWorkspace = workspace ? {token, value: workspace, expires: Date.now() + 5000} : undefined;

  window.dispatchEvent(
    new Event('pakbooks-auth-changed'),
  );
}

export function clearToken() {
  if (typeof window === 'undefined') {
    return;
  }

  pendingWorkspace = undefined;
  pendingHome = undefined;
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(BUSINESS_KEY);

  window.dispatchEvent(
    new Event('pakbooks-auth-changed'),
  );

  window.dispatchEvent(
    new Event('pakbooks-business-changed'),
  );
}

export function getBusinessId() {
  if (typeof window === 'undefined') {
    return null;
  }

  return localStorage.getItem(BUSINESS_KEY);
}

export function setBusinessId(id: string) {
  if (typeof window === 'undefined') {
    return;
  }

  localStorage.setItem(BUSINESS_KEY, id);

  window.dispatchEvent(
    new Event('pakbooks-business-changed'),
  );
}

export function clearBusinessId() {
  if (typeof window === 'undefined') {
    return;
  }

  localStorage.removeItem(BUSINESS_KEY);

  window.dispatchEvent(
    new Event('pakbooks-business-changed'),
  );
}

export async function api<T>(
  path: string,
  options: ApiOptions = {},
): Promise<T> {
  return request<T>(path, options, false);
}

async function request<T>(path: string, options: ApiOptions, demoLogin: boolean): Promise<T> {
  const {
    skipAuth,
    binary,
    headers,
    ...fetchOptions
  } = options;

  const token = getToken();
  const demo = demoLogin || (!skipAuth && isClientDemo(token));
  const bearer = demo ? token?.slice(demoPrefix.length) : token;

  let response: Response;

  try {
    response = await fetch(
      `${demo ? demoApi : API_URL}${path}`,
      {
        ...fetchOptions,
        ...(demo ? {redirect: 'error' as const, credentials: 'omit' as const} : {}),
        cache:
          fetchOptions.cache ||
          'no-store',
        headers: {
          ...(fetchOptions.body instanceof
          FormData
            ? {}
            : {
                'Content-Type':
                  'application/json',
              }),
          ...(!skipAuth && bearer
            ? {
                Authorization: `Bearer ${bearer}`,
              }
            : {}),
          ...(headers || {}),
        },
      },
    );
  } catch {
    throw new Error(
      'Cannot connect to the HisabDost API. Check NEXT_PUBLIC_API_URL, FRONTEND_URL, and the API deployment.',
    );
  }

  if (!skipAuth && token !== getToken()) throw new Error('Your sign-in changed. Open the page again.');
  if (fetchOptions.signal?.aborted) throw new Error('Request cancelled.');
  // A refused sign-in has no authenticated session to expire. Ignore stale 401s
  // from requests started under an older session.
  if (response.status === 401 && skipAuth && path === '/auth/login') {
    const error = await response.json().catch(() => null);
    if (error?.message !== 'Invalid email or password') {
      throw new Error('The sign-in service refused this request. Use the official partner login or contact the firm administrator.');
    }
    throw new Error('Invalid email or password. Check your details and try again.');
  }
  if (response.status === 401 && !skipAuth && token && token === getToken()) {
    clearToken();

    if (
      typeof window !== 'undefined' &&
      !window.location.pathname.startsWith(
        '/login',
      )
    ) {
      window.location.href = '/login';
    }

    throw new Error(
      'Session expired. Please login again.',
    );
  }

  if (!response.ok) {
    let message =
      `Request failed: ${response.status}`;

    try {
      const data = await response.json();

      message =
        data.message ||
        data.error ||
        message;
    } catch {
      // Keep the fallback error message.
    }

    throw new Error(
      Array.isArray(message)
        ? message.join(', ')
        : message,
    );
  }

  if (response.status === 204) {
    return null as T;
  }

  if (binary) {
    const blob=await response.blob();
    if (!skipAuth && token !== getToken()) throw new Error('Your sign-in changed. Open the page again.');
    return blob as T;
  }
  const text = await response.text();

  if (!text) {
    return null as T;
  }

  if (!skipAuth && token !== getToken()) throw new Error('Your sign-in changed. Open the page again.');
  try { return JSON.parse(text) as T; }
  catch { throw new Error('The server returned an unreadable response.'); }
}

export function money(value?: number) {
  return `Rs. ${Math.round(
    value || 0,
  ).toLocaleString('en-PK')}`;
}

export function downloadBase64File(
  filename: string,
  mimeType: string,
  contentBase64: string,
) {
  if (typeof window === 'undefined') {
    return;
  }

  const binary = atob(contentBase64);

  const bytes =
    new Uint8Array(binary.length);

  for (
    let index = 0;
    index < binary.length;
    index += 1
  ) {
    bytes[index] =
      binary.charCodeAt(index);
  }

  const blob = new Blob(
    [bytes],
    {
      type: mimeType,
    },
  );

  const url =
    URL.createObjectURL(blob);

  const anchor =
    document.createElement('a');

  anchor.href = url;
  anchor.download = filename;

  document.body.appendChild(anchor);

  anchor.click();
  anchor.remove();

  URL.revokeObjectURL(url);
}

// A posting attempt is identified by a random operation ID, not by transaction
// amount. Pending keys survive a reload in this tab; a successful response
// clears the key so an intentionally identical later transaction is allowed.
const pendingPostingKeys = new Map<string, string>();

export async function postAccounting<T>(
  path: string,
  payload: Record<string, unknown>,
  operationId?: string,
): Promise<T> {
  const serialized = JSON.stringify(payload);
  // No raw transaction data or token is stored in sessionStorage.
  const session = getToken();
  const company = getBusinessId();
  const bytes = new TextEncoder().encode(JSON.stringify([session, path, serialized]));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const fingerprint = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
  const storageKey = 'hisabdost-posting:' + fingerprint;
  let key = operationId || pendingPostingKeys.get(storageKey);
  if (!key) {
    try { key = sessionStorage.getItem(storageKey) || undefined; } catch { /* storage disabled */ }
  }
  key ||= crypto.randomUUID();
  if (!operationId) {
    pendingPostingKeys.set(storageKey, key);
    try { sessionStorage.setItem(storageKey, key); } catch { /* storage disabled */ }
  }
  if (!session || session !== getToken() || company !== getBusinessId()) {
    throw new Error('Sign-in or company changed before submission.');
  }
  const result = await api<T>(path, {
    method: 'POST',
    body: JSON.stringify({ ...payload, operationId: key }),
  });
  if (!operationId) {
    pendingPostingKeys.delete(storageKey);
    try { sessionStorage.removeItem(storageKey); } catch { /* storage disabled */ }
  }
  return result;
}
