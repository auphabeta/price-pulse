export interface LocalAuthUser {
  uid: string;
  username: string;
  displayName: string;
}

export interface LocalAuthSession {
  token: string;
  user: LocalAuthUser;
}

// Keep non-Firebase Bearer tokens strictly in JS memory (never localStorage/sessionStorage)
let currentSession: LocalAuthSession | null = null;
const listeners = new Set<(session: LocalAuthSession | null) => void>();

export function getLocalSession(): LocalAuthSession | null {
  return currentSession;
}

export function getLocalBearerToken(): string | null {
  return currentSession?.token ?? null;
}

export function setLocalSession(session: LocalAuthSession | null): void {
  currentSession = session;
  for (const listener of listeners) {
    listener(currentSession);
  }
}

export function clearLocalSession(): void {
  setLocalSession(null);
}

export function subscribeLocalSession(
  listener: (session: LocalAuthSession | null) => void
): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
