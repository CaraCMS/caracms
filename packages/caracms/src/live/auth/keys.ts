/**
 * Reader keys: a private site's pass for a program (an MCP client, a script). A key names an
 * email address and the site's address and is good for a year. Nothing is stored: the site
 * signs it with a key derived from `CARACMS_SECRET`, apart from the session's, so a session
 * cookie is never a key and a key never a cookie. Each use checks the address against the
 * lists again (the caller's job), so taking someone off the lists ends their keys too;
 * changing `CARACMS_SECRET` ends every key.
 *
 * Shape: `crk1_<payload>.<mac>`, both base64url, the payload `{ e, s, x }` (address, site
 * origin, expiry in ms). Only characters that are safe in a URL path segment and a header,
 * since ChatGPT's connector carries it in the address (`/mcp/<key>`).
 *
 * A key is a secret: nothing that logs may print one.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';

export const KEY_PREFIX = 'crk1_';
export const KEY_LIFETIME_MS = 365 * 24 * 60 * 60 * 1000;
/** Longer than any key this file makes; a longer value is refused before any work. */
const MAX_KEY_LENGTH = 1024;

const keyMac = (secret: string) => createHmac('sha256', secret).update('caracms reader key v1').digest();

/** The site's origin as a key names it: lower-cased, no trailing slash. */
const originOf = (site: string) => {
	try {
		return new URL(site).origin.toLowerCase();
	} catch {
		return null;
	}
};

export function issueKey(input: { email: string; site: string; secret: string; now: number }): string {
	const origin = originOf(input.site);
	if (!origin) throw new Error("a key needs the site's public address");
	const body = Buffer.from(JSON.stringify({ e: input.email, s: origin, x: input.now + KEY_LIFETIME_MS })).toString('base64url');
	const mac = createHmac('sha256', keyMac(input.secret)).update(body).digest('base64url');
	return `${KEY_PREFIX}${body}.${mac}`;
}

/** The address a key names, if it's ours, intact, for this site and not past its year; else null. */
export function verifyKey(value: unknown, input: { site: string | null; secret: string; now: number }): string | null {
	if (typeof value !== 'string' || value.length > MAX_KEY_LENGTH || !value.startsWith(KEY_PREFIX)) return null;
	const rest = value.slice(KEY_PREFIX.length);
	const dot = rest.indexOf('.');
	if (dot <= 0 || dot !== rest.lastIndexOf('.')) return null;
	const body = rest.slice(0, dot);
	// The mac compared as written, not decoded: base64url decoding forgives trailing bits and
	// stray characters, and a key altered anywhere must fail.
	const given = Buffer.from(rest.slice(dot + 1), 'utf8');
	const expected = Buffer.from(createHmac('sha256', keyMac(input.secret)).update(body).digest('base64url'), 'utf8');
	if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
	let payload: unknown;
	try {
		payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
	} catch {
		return null;
	}
	if (!payload || typeof payload !== 'object') return null;
	const { e, s, x } = payload as Record<string, unknown>;
	if (typeof e !== 'string' || typeof s !== 'string' || typeof x !== 'number') return null;
	if (x <= input.now) return null;
	const origin = input.site ? originOf(input.site) : null;
	if (!origin || s !== origin) return null;
	return e;
}

/** `Authorization: Bearer <key>`'s key, or null. */
export function bearerOf(header: string | null | undefined): string | null {
	if (typeof header !== 'string') return null;
	const match = /^\s*bearer\s+(\S+)\s*$/i.exec(header);
	return match ? match[1]! : null;
}
