import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import { supabase } from '../lib/supabaseClient';

// Short-lived cache (60s) for verified opaque FMS staff session tokens (sb.…) keyed by SHA-256 hash
const staffSessionCache = new Map<string, { user: any; expiresAt: number }>();
const STAFF_SESSION_CACHE_TTL_MS = 60 * 1000;

interface Jwk {
  kty: string;
  use?: string;
  crv?: string;
  kid: string;
  x?: string;
  y?: string;
  alg?: string;
  n?: string;
  e?: string;
}

// Per-projectRef JWKS cache to prevent cross-project cache poisoning DoS
const jwksCacheByRef = new Map<string, { keys: Jwk[]; fetchedAt: number }>();

const CACHE_TTL = 10 * 60 * 1000; // 10 minutes cache TTL

// Fallback runtime secret generated per process startup only for local dev when env secret is omitted
const FALLBACK_RUNTIME_SECRET = crypto.randomBytes(32).toString('hex');

if (process.env.NODE_ENV === 'production' && !process.env.STAFF_JWT_SECRET) {
  console.error('[Security] CRITICAL: STAFF_JWT_SECRET is not set in production environment! Set STAFF_JWT_SECRET immediately.');
}

/**
 * Constant-time string comparison resistant to timing side-channel attacks.
 */
export function timingSafeEqualStr(a: string, b: string): boolean {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) {
    // Perform dummy comparison to keep timing uniform
    crypto.timingSafeEqual(bufA, bufA);
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

function getStaffJwtSecret(): string {
  // Never silently reuse SUPABASE_JWT_SECRET across trust boundaries unless explicitly configured
  return process.env.STAFF_JWT_SECRET || FALLBACK_RUNTIME_SECRET;
}

export function signStaffToken(payload: { staffId: string; role: string; name?: string; employeeId?: string }): string {
  const secret = getStaffJwtSecret();
  return jwt.sign(
    {
      sub: payload.staffId,
      staffId: payload.staffId,
      role: String(payload.role || 'ITP_OPERATOR').toUpperCase(),
      name: payload.name || payload.staffId,
      employeeId: payload.employeeId || undefined,
      iss: 'macl-fms-staff-auth',
      aud: 'macl-fms-api',
    },
    secret,
    { algorithm: 'HS256', expiresIn: '12h' }
  );
}

export function createRateLimiter(options: { windowMs: number; maxRequests: number; keyPrefix?: string }) {
  const hits = new Map<string, { count: number; resetAt: number }>();

  return (req: Request, res: Response, next: NextFunction): void => {
    const now = Date.now();
    // Use Express req.ip (with `trust proxy = 1` set on app) rather than trusting spoofable leftmost X-Forwarded-For
    const ip = req.ip || req.socket?.remoteAddress || 'unknown';
    const key = `${options.keyPrefix || ''}:${ip}:${req.baseUrl}${req.path}`;
    const entry = hits.get(key);

    if (!entry || now > entry.resetAt) {
      hits.set(key, { count: 1, resetAt: now + options.windowMs });
      if (hits.size > 5000) {
        for (const [k, v] of hits.entries()) {
          if (now > v.resetAt) hits.delete(k);
        }
      }
      next();
      return;
    }

    entry.count += 1;
    if (entry.count > options.maxRequests) {
      const retryAfterSec = Math.ceil((entry.resetAt - now) / 1000);
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({
        error: 'Too many requests. Please wait before trying again.',
        retryAfterSeconds: retryAfterSec,
      });
      return;
    }

    next();
  };
}

export function requireRole(...allowedRoles: string[]) {
  const normalizedAllowed = new Set(allowedRoles.map(r => r.toUpperCase()));
  return (req: Request, res: Response, next: NextFunction): void => {
    const user = (req as any).user;
    if (!user) {
      res.status(401).json({ error: 'Unauthorized: authentication required.' });
      return;
    }
    const userRole = String(user.role || user.user_metadata?.role || '').toUpperCase();
    // SERVICE_ROLE (verified internal webhook) is allowed on explicitly permitted routes
    if (!userRole || userRole === 'ANON' || user.isAnonFallback || user.is_anonymous === true) {
      res.status(403).json({
        error: 'Forbidden: authenticated staff privileges required for this operation.',
      });
      return;
    }
    if (!normalizedAllowed.has(userRole)) {
      res.status(403).json({
        error: 'Forbidden: insufficient role privileges for this operation.',
      });
      return;
    }
    next();
  };
}

async function getJwks(projectRef: string): Promise<Jwk[]> {
  const now = Date.now();
  const cached = jwksCacheByRef.get(projectRef);
  if (cached && (now - cached.fetchedAt < CACHE_TTL)) {
    return cached.keys;
  }

  const url = `https://${projectRef}.supabase.co/auth/v1/.well-known/jwks.json`;
  const headers: Record<string, string> = {};
  if (process.env.SUPABASE_ANON_KEY) {
    headers['apikey'] = process.env.SUPABASE_ANON_KEY;
  }

  const res = await fetch(url, { headers });
  if (!res.ok) {
    throw new Error(`Failed to fetch JWKS: ${res.status} ${res.statusText}`);
  }

  const data = await res.json() as { keys: Jwk[] };
  if (!data.keys || !Array.isArray(data.keys)) {
    throw new Error('Invalid JWKS response structure');
  }

  jwksCacheByRef.set(projectRef, {
    keys: data.keys,
    fetchedAt: now
  });
  return data.keys;
}

export async function requireAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  // Support internal Edge Function / Webhook authentication via constant-time shared secret
  const webhookSecret = process.env.INTERNAL_WEBHOOK_SECRET;
  const incomingWebhookSecret = typeof req.headers['x-webhook-secret'] === 'string' ? req.headers['x-webhook-secret'] : '';
  if (webhookSecret && incomingWebhookSecret && timingSafeEqualStr(incomingWebhookSecret, webhookSecret)) {
    (req as any).user = { sub: 'internal-webhook', role: 'SERVICE_ROLE', iss: 'internal-webhook' };
    next();
    return;
  }

  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Missing or invalid Authorization header.' });
    return;
  }
  const idToken = authHeader.slice(7).trim();
  if (!idToken) {
    res.status(401).json({ error: 'Empty Bearer token.' });
    return;
  }

  // Support real MACL FMS opaque staff session tokens (any non-JWT token) verified server-side via Supabase fms_get_me
  const isJwtShape = idToken.startsWith('eyJ') && idToken.split('.').length === 3;
  if (!isJwtShape) {
    try {
      const tokenHash = crypto.createHash('sha256').update(idToken).digest('hex');
      const now = Date.now();
      const cached = staffSessionCache.get(tokenHash);
      if (cached && now < cached.expiresAt) {
        (req as any).user = cached.user;
        next();
        return;
      }

      const { data, error } = await supabase.rpc('fms_get_me', { p_token: idToken });
      if (!error && data?.authenticated && data?.staff) {
        const s = data.staff;
        const verifiedUser = {
          sub: String(s.id || s.employee_id || s.employeeId || 'staff'),
          staffId: String(s.id || ''),
          role: String(s.role || 'ITP_OPERATOR').toUpperCase(),
          name: String(s.name || ''),
          employeeId: s.employee_id || s.employeeId || undefined,
          iss: 'macl-fms-staff-session',
        };
        if (staffSessionCache.size > 2000) {
          for (const [k, v] of staffSessionCache.entries()) {
            if (now >= v.expiresAt) staffSessionCache.delete(k);
          }
        }
        staffSessionCache.set(tokenHash, { user: verifiedUser, expiresAt: now + STAFF_SESSION_CACHE_TTL_MS });
        (req as any).user = verifiedUser;
        next();
        return;
      }

      res.status(401).json({ error: 'Unauthorized: staff session expired or invalid.' });
      return;
    } catch (err: any) {
      console.error('[Auth] Staff session verification error:', err?.message || err);
      res.status(401).json({ error: 'Unauthorized: failed to verify staff session.' });
      return;
    }
  }

  try {
    const decodedToken = jwt.decode(idToken, { complete: true }) as {
      header: { alg: string; kid?: string; [key: string]: any };
      payload: { iss?: string; ref?: string; role?: string; sub?: string; is_anonymous?: boolean; [key: string]: any };
    } | null;

    if (!decodedToken || !decodedToken.header) {
      res.status(401).json({ error: 'Unauthorized: invalid or malformed JWT token structure.' });
      return;
    }

    const { alg, kid } = decodedToken.header;
    let decodedUser: any;

    if (alg === 'ES256') {
      if (!kid) {
        res.status(401).json({ error: 'Unauthorized: missing "kid" header in ES256 token.' });
        return;
      }

      // Strictly pin to configured single SUPABASE_PROJECT_REF
      const projectRef = process.env.SUPABASE_PROJECT_REF || 'pzyrstehoesmhwkhtoxd';
      const keys = await getJwks(projectRef);
      const jwk = keys.find(k => k.kid && k.kid.toLowerCase() === kid.toLowerCase());
      if (!jwk) {
        res.status(401).json({ error: 'Unauthorized: signing key not recognized.' });
        return;
      }

      const publicKey = crypto.createPublicKey({
        key: jwk as any,
        format: 'jwk'
      });
      const pem = publicKey.export({ type: 'spki', format: 'pem' });
      decodedUser = jwt.verify(idToken, pem, {
        algorithms: ['ES256'],
        issuer: `https://${projectRef}.supabase.co/auth/v1`,
      });
    } else if (alg === 'HS256') {
      const staffSecret = getStaffJwtSecret();
      const jwtSecret = process.env.SUPABASE_JWT_SECRET;
      const expectedAnonKey = process.env.SUPABASE_ANON_KEY;
      // Legacy anon fallback is strictly DISABLED by default; requires explicit opt-in outside production
      const allowLegacyAnon = process.env.NODE_ENV !== 'production' && process.env.ALLOW_LEGACY_ANON_AUTH === 'true';

      if (decodedToken.payload?.iss === 'macl-fms-staff-auth') {
        decodedUser = jwt.verify(idToken, staffSecret, {
          algorithms: ['HS256'],
          issuer: 'macl-fms-staff-auth',
        });
      } else if (allowLegacyAnon && expectedAnonKey && timingSafeEqualStr(idToken, expectedAnonKey)) {
        decodedUser = { role: 'anon', iss: 'supabase', isAnonFallback: true };
      } else if (jwtSecret) {
        try {
          const base64Secret = Buffer.from(jwtSecret, 'base64');
          decodedUser = jwt.verify(idToken, base64Secret, { algorithms: ['HS256'] });
        } catch {
          decodedUser = jwt.verify(idToken, jwtSecret, { algorithms: ['HS256'] });
        }
      } else {
        res.status(401).json({ error: 'Unauthorized: unsupported or unverified token issuer.' });
        return;
      }
    } else {
      res.status(401).json({ error: 'Unauthorized: unsupported JWT algorithm.' });
      return;
    }

    // Block anonymous Supabase Auth JWTs (signInAnonymously) from accessing protected API routes
    if (
      decodedUser?.is_anonymous === true ||
      (String(decodedUser?.role || '').toLowerCase() === 'anon' && !decodedUser?.isAnonFallback)
    ) {
      res.status(401).json({ error: 'Unauthorized: anonymous sessions are not permitted.' });
      return;
    }

    (req as any).user = decodedUser;
    next();
  } catch (err: any) {
    console.warn('[Auth] Token verification failed:', err?.name || err?.message);
    res.status(401).json({
      error: 'Unauthorized: invalid or expired authentication token.',
    });
  }
}
