import crypto from 'node:crypto';
import fs from 'node:fs';
import { dataPath, writeFileWhole } from '@/lib/data-dir';

export interface StoredUser {
  id: string;
  name: string;
  email: string;
  passwordHash: string;
  createdAt: string;
}

export interface PublicUser {
  id: string;
  name: string;
  email: string;
  createdAt: string;
}

export const SESSION_COOKIE_NAME = 'veritas_session';
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

declare global {
  var __veritasAuthUsers: Map<string, StoredUser> | undefined;
  var __veritasAuthSecret: string | undefined;
}

/** A random key made on first use. Anything others can know, such as the shared password, would let them forge a session. */
function storedSecret(): string {
  const file = dataPath('session-secret');
  try {
    if (!fs.existsSync(file)) writeFileWhole(file, crypto.randomBytes(32).toString('hex'));
    return fs.readFileSync(file, 'utf8');
  } catch {
    // Read-only disk: sessions last until the server restarts
    return crypto.randomBytes(32).toString('hex');
  }
}

function getAuthSecret(): string {
  if (!globalThis.__veritasAuthSecret) {
    globalThis.__veritasAuthSecret = process.env.AUTH_SECRET || storedSecret();
  }
  return globalThis.__veritasAuthSecret;
}

function getUsersFilePath(): string {
  return dataPath('users.json');
}

function getUsersMap(): Map<string, StoredUser> {
  if (!globalThis.__veritasAuthUsers) {
    const map = new Map<string, StoredUser>();
    try {
      const file = getUsersFilePath();
      if (fs.existsSync(file)) {
        const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as StoredUser[];
        for (const u of parsed) {
          if (u && u.email) {
            map.set(u.email.toLowerCase(), u);
          }
        }
      }
    } catch {
      // Non-fatal fallback to in-memory store
    }
    globalThis.__veritasAuthUsers = map;
  }
  return globalThis.__veritasAuthUsers;
}

function persistUsers(map: Map<string, StoredUser>): void {
  try {
    writeFileWhole(getUsersFilePath(), JSON.stringify(Array.from(map.values()), null, 2));
  } catch {
    // Ignore read-only filesystem edge cases
  }
}

function hashPassword(password: string, salt?: string): string {
  const s = salt || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, s, 64).toString('hex');
  return `${s}:${derived}`;
}

function verifyPassword(password: string, storedHash: string): boolean {
  const [salt, expectedHex] = storedHash.split(':');
  if (!salt || !expectedHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function toPublicUser(u: StoredUser): PublicUser {
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    createdAt: u.createdAt,
  };
}

export function registerUser(
  name: string,
  email: string,
  password: string
): { user?: PublicUser; error?: string } {
  const cleanName = name.trim();
  const cleanEmail = email.trim().toLowerCase();
  if (cleanName.length < 2) {
    return { error: 'Name must be at least 2 characters.' };
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    return { error: 'Please enter a valid email address.' };
  }
  if (password.length < 6) {
    return { error: 'Password must be at least 6 characters.' };
  }

  const users = getUsersMap();
  if (users.has(cleanEmail)) {
    return { error: 'An account with this email already exists.' };
  }

  const user: StoredUser = {
    id: crypto.randomUUID(),
    name: cleanName,
    email: cleanEmail,
    passwordHash: hashPassword(password),
    createdAt: new Date().toISOString(),
  };
  users.set(cleanEmail, user);
  persistUsers(users);
  return { user: toPublicUser(user) };
}

export function authenticateUser(
  email: string,
  password: string
): { user?: PublicUser; error?: string } {
  const cleanEmail = email.trim().toLowerCase();
  const users = getUsersMap();
  const user = users.get(cleanEmail);
  if (!user || !verifyPassword(password, user.passwordHash)) {
    return { error: 'Invalid email or password.' };
  }
  return { user: toPublicUser(user) };
}

export function createSessionToken(user: PublicUser): string {
  const payload = Buffer.from(
    JSON.stringify({
      id: user.id,
      name: user.name,
      email: user.email,
      exp: Date.now() + SESSION_TTL_MS,
    }),
    'utf8'
  ).toString('base64url');
  const sig = crypto
    .createHmac('sha256', getAuthSecret())
    .update(payload)
    .digest('base64url');
  return `${payload}.${sig}`;
}

export function verifySessionToken(token: string | undefined): PublicUser | null {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', getAuthSecret())
    .update(payload)
    .digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(
      Buffer.from(payload, 'base64url').toString('utf8')
    ) as { id: string; name: string; email: string; exp: number };
    if (!parsed.exp || Date.now() > parsed.exp) return null;
    return {
      id: parsed.id,
      name: parsed.name,
      email: parsed.email,
      createdAt: '',
    };
  } catch {
    return null;
  }
}
