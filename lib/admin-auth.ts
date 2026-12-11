import crypto from 'node:crypto';

interface ClaimedAdminRecord {
  username: string;
  saltHex: string;
  hashHex: string;
}

interface LoginAttemptRecord {
  count: number;
  resetAt: number;
}

interface AdminAuthGlobalStore {
  sessionSecret: Buffer;
  claimedAdmin: ClaimedAdminRecord | null;
  revokedJtis: Set<string>;
  failedAttempts: Map<string, LoginAttemptRecord>;
}

const globalForAdminAuth = globalThis as typeof globalThis & {
  __qrcAdminAuthStore?: AdminAuthGlobalStore;
};

function getStore(): AdminAuthGlobalStore {
  if (!globalForAdminAuth.__qrcAdminAuthStore) {
    const envSecret = process.env.ADMIN_SESSION_SECRET?.trim();
    const envAdminPassword = process.env.ADMIN_PASSWORD;
    const sessionSecret =
      envSecret && envSecret.length >= 16
        ? crypto
            .createHmac('sha256', envSecret)
            .update('qrc-navigator-session-key-v1')
            .digest()
        : envAdminPassword && envAdminPassword.length > 0
        ? crypto
            .createHmac('sha256', envAdminPassword)
            .update('qrc-navigator-session-key-v1')
            .digest()
        : crypto.randomBytes(32);

    globalForAdminAuth.__qrcAdminAuthStore = {
      sessionSecret,
      claimedAdmin: null,
      revokedJtis: new Set<string>(),
      failedAttempts: new Map<string, LoginAttemptRecord>(),
    };
  }
  return globalForAdminAuth.__qrcAdminAuthStore;
}

const TOKEN_TTL_MS = 8 * 60 * 60 * 1000; // 8 hours
const RATE_LIMIT_MAX_ATTEMPTS = 10;
const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000; // 15 minutes

function timingSafeStringEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  const maxLen = Math.max(bufA.length, bufB.length, 1);
  const paddedA = Buffer.alloc(maxLen);
  const paddedB = Buffer.alloc(maxLen);
  bufA.copy(paddedA);
  bufB.copy(paddedB);
  const equalBytes = crypto.timingSafeEqual(paddedA, paddedB);
  return equalBytes && bufA.length === bufB.length;
}

function hashPasswordScrypt(password: string, saltHex: string): string {
  return crypto
    .scryptSync(password, Buffer.from(saltHex, 'hex'), 64)
    .toString('hex');
}

export function hasEnvAdminPassword(): boolean {
  return Boolean(process.env.ADMIN_PASSWORD && process.env.ADMIN_PASSWORD.length > 0);
}

export function isSetupRequired(): boolean {
  if (hasEnvAdminPassword()) return false;
  return getStore().claimedAdmin === null;
}

export function claimFirstRunAdmin(
  username: string,
  password: string
): { ok: true; username: string } | { ok: false; error: string; status: number } {
  if (hasEnvAdminPassword()) {
    return {
      ok: false,
      error: 'Admin credentials are already configured via environment secrets.',
      status: 409,
    };
  }

  const store = getStore();
  if (store.claimedAdmin !== null) {
    return {
      ok: false,
      error: 'Admin setup has already been completed. Please sign in.',
      status: 409,
    };
  }

  const cleanUser = username.trim();
  if (!cleanUser || cleanUser.length > 64) {
    return {
      ok: false,
      error: 'Username must be between 1 and 64 characters.',
      status: 400,
    };
  }

  if (password.length < 8 || password.length > 128) {
    return {
      ok: false,
      error: 'Password must be between 8 and 128 characters.',
      status: 400,
    };
  }

  const saltHex = crypto.randomBytes(16).toString('hex');
  const hashHex = hashPasswordScrypt(password, saltHex);

  store.claimedAdmin = {
    username: cleanUser,
    saltHex,
    hashHex,
  };

  return { ok: true, username: cleanUser };
}

export function verifyAdminCredentials(
  username: string,
  password: string
): { valid: boolean; canonicalUsername?: string } {
  const cleanUser = username.trim();

  // Configured environment secret always takes precedence over claimed hash
  if (hasEnvAdminPassword()) {
    const expectedUser = (process.env.ADMIN_USERNAME || 'admin').trim();
    const expectedPass = process.env.ADMIN_PASSWORD ?? '';
    const userMatch = timingSafeStringEqual(cleanUser, expectedUser);
    const passMatch = timingSafeStringEqual(password, expectedPass);
    return userMatch && passMatch
      ? { valid: true, canonicalUsername: expectedUser }
      : { valid: false };
  }

  const claimed = getStore().claimedAdmin;
  if (!claimed) {
    return { valid: false };
  }

  const candidateHash = hashPasswordScrypt(password, claimed.saltHex);
  const userMatch = timingSafeStringEqual(cleanUser, claimed.username);
  const hashMatch = crypto.timingSafeEqual(
    Buffer.from(candidateHash, 'hex'),
    Buffer.from(claimed.hashHex, 'hex')
  );

  return userMatch && hashMatch
    ? { valid: true, canonicalUsername: claimed.username }
    : { valid: false };
}

interface SessionTokenPayload {
  sub: string;
  role: 'admin';
  jti: string;
  exp: number;
}

export function issueAdminSessionToken(username: string): {
  token: string;
  expiresAt: number;
} {
  const expiresAt = Date.now() + TOKEN_TTL_MS;
  const payload: SessionTokenPayload = {
    sub: username,
    role: 'admin',
    jti: crypto.randomBytes(16).toString('hex'),
    exp: expiresAt,
  };

  const encodedPayload = Buffer.from(JSON.stringify(payload), 'utf8').toString(
    'base64url'
  );
  const sig = crypto
    .createHmac('sha256', getStore().sessionSecret)
    .update(encodedPayload)
    .digest('base64url');

  return {
    token: `${encodedPayload}.${sig}`,
    expiresAt,
  };
}

export function verifyBearerToken(
  authHeader: string | null
): { valid: true; payload: SessionTokenPayload } | { valid: false } {
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return { valid: false };
  }

  const token = authHeader.slice('Bearer '.length).trim();
  const dotIdx = token.indexOf('.');
  if (dotIdx <= 0) return { valid: false };

  const encodedPayload = token.slice(0, dotIdx);
  const providedSig = token.slice(dotIdx + 1);
  if (!encodedPayload || !providedSig) return { valid: false };

  const expectedSig = crypto
    .createHmac('sha256', getStore().sessionSecret)
    .update(encodedPayload)
    .digest('base64url');

  if (!timingSafeStringEqual(providedSig, expectedSig)) {
    return { valid: false };
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(encodedPayload, 'base64url').toString('utf8')
    ) as Partial<SessionTokenPayload>;

    if (
      typeof parsed.sub !== 'string' ||
      parsed.role !== 'admin' ||
      typeof parsed.jti !== 'string' ||
      typeof parsed.exp !== 'number'
    ) {
      return { valid: false };
    }

    if (Date.now() >= parsed.exp) {
      return { valid: false };
    }

    if (getStore().revokedJtis.has(parsed.jti)) {
      return { valid: false };
    }

    return {
      valid: true,
      payload: {
        sub: parsed.sub,
        role: 'admin',
        jti: parsed.jti,
        exp: parsed.exp,
      },
    };
  } catch {
    return { valid: false };
  }
}

export function revokeBearerToken(authHeader: string | null): void {
  const verified = verifyBearerToken(authHeader);
  if (verified.valid) {
    getStore().revokedJtis.add(verified.payload.jti);
  }
}

export function checkLoginRateLimit(clientKey: string): {
  allowed: boolean;
  retryAfterSeconds?: number;
} {
  const store = getStore();
  const now = Date.now();
  const existing = store.failedAttempts.get(clientKey);
  if (!existing || now >= existing.resetAt) {
    if (existing) store.failedAttempts.delete(clientKey);
    return { allowed: true };
  }

  if (existing.count >= RATE_LIMIT_MAX_ATTEMPTS) {
    return {
      allowed: false,
      retryAfterSeconds: Math.ceil((existing.resetAt - now) / 1000),
    };
  }

  return { allowed: true };
}

export function recordFailedLogin(clientKey: string): void {
  const store = getStore();
  const now = Date.now();
  const existing = store.failedAttempts.get(clientKey);
  if (!existing || now >= existing.resetAt) {
    store.failedAttempts.set(clientKey, {
      count: 1,
      resetAt: now + RATE_LIMIT_WINDOW_MS,
    });
  } else {
    existing.count += 1;
  }
}

export function clearFailedLogins(clientKey: string): void {
  getStore().failedAttempts.delete(clientKey);
}
