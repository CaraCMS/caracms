/**
 * Site visibility for a site's own code (`caracms/visibility`): the docs kit reads it to hide
 * what a private site can't offer, and to show a signed-in reader their key on `/mcp`.
 *
 * On a private site `caracms start`'s gate checks every request before the app sees it, and
 * passes the person on as `x-caracms-reader`, replacing any copy the request brought, the way
 * it passes the visitor's IP. That header is trusted only in a process `caracms start`
 * marked (`GATED_MARK`): anywhere else `readerOf` is null, whatever the request carries.
 */
import { site } from 'virtual:caracms/config';
import type { Visibility } from './config.ts';
import { editorMode, bakedAtBuild } from './editor/server/mode.ts';
import { authFor } from './live/auth/index.ts';
import { isGatedProcess } from './live/auth/request.ts';

export type { Visibility };

/** The header the gate owns (bin/gate.mjs → `READER_HEADER`). */
export const READER_HEADER = 'x-caracms-reader';

/** Who the gate let in: a person by address, or the backup account (which gets no key). */
export type Reader = { kind: 'person'; email: string } | { kind: 'backup' };

/** The site's visibility, from its config. */
export const visibility = (): Visibility => site.visibility;

/** The header's value for a reader: `backup`, or `link:` and the address, percent-encoded. */
export function readerHeaderValue(reader: Reader): string {
	return reader.kind === 'backup' ? 'backup' : `link:${encodeURIComponent(reader.email)}`;
}

/** Parses the header's value; null for anything else. */
export function parseReaderHeader(value: string | null): Reader | null {
	if (value === 'backup') return { kind: 'backup' };
	if (!value?.startsWith('link:')) return null;
	try {
		const email = decodeURIComponent(value.slice(5));
		return email.includes('@') ? { kind: 'person', email } : null;
	} catch {
		return null;
	}
}

/** The person the gate let in for this request: only on a private site, behind the gate. */
export function readerOf(request: Request): Reader | null {
	if (site.visibility !== 'private' || !isGatedProcess()) return null;
	return parseReaderHeader(request.headers.get(READER_HEADER));
}

/** True while the pre-launch password is on: it uses the `Authorization` header, so keys are off. */
export function keysOff(env: Record<string, string | undefined> = process.env): boolean {
	const value = (env.CARACMS_PRELAUNCH ?? '').trim();
	const colon = value.indexOf(':');
	return colon > 0 && colon < value.length - 1;
}

/**
 * A new key for this address (one each time; nothing is stored), or null when the site isn't
 * private, keys are off, or sign-in isn't running. The site logs the address, never the key.
 */
export async function readerKey(email: string): Promise<string | null> {
	if (site.visibility !== 'private' || keysOff()) return null;
	const mode = editorMode();
	if (mode.kind !== 'live') return null;
	const built = bakedAtBuild().site;
	const auth = await authFor(site, mode.settings, built ? new URL(built) : undefined);
	return auth.issueKey(email);
}
