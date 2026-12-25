import { auth } from './firebase';

export async function getAuthHeaders(extra?: HeadersInit): Promise<Headers> {
  const headers = new Headers(extra);

  if (typeof window !== 'undefined') {
    if (!headers.has('Authorization') && auth.currentUser) {
      try {
        const token = await auth.currentUser.getIdToken();
        if (token) {
          headers.set('Authorization', `Bearer ${token}`);
        }
      } catch {
        // Ignore token refresh errors; caller handles 401/403
      }
    }

    if (
      !headers.has('X-Admin-Email') &&
      window.localStorage.getItem('santeh_admin_auth') === 'true'
    ) {
      const adminEmail = (window.localStorage.getItem('santeh_admin_email') || '')
        .trim()
        .toLowerCase();
      if (adminEmail) {
        headers.set('X-Admin-Email', adminEmail);
      }
    }
  }

  return headers;
}

export async function authorizedFetch(
  input: RequestInfo | URL,
  init?: RequestInit
): Promise<Response> {
  const headers = await getAuthHeaders(init?.headers);
  return fetch(input, { ...init, headers });
}
