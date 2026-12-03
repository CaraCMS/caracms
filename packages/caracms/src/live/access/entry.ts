/**
 * The app's answer to `caracms start`'s gate on a private site. The build emits this file as
 * `dist/server/caracms-access.mjs` (index.ts → the `caracms:access-entry` plugin), and
 * `caracms start` imports it by path before it listens: Astro imports a built server's
 * middleware lazily, on the first request it renders, and prerendered pages never reach it, so
 * nothing the app registered from there would exist when the gate asks about the very first
 * request. The gate is plain JavaScript and can't import this TypeScript, so this is the seam:
 * one function, plain values in and out (bin/gate.mjs → `createGate({ access })`).
 *
 * The gate never checks a credential itself. It hands over the request's cookie, its
 * `Authorization` header and a key taken from the address, and says whether keys count; this
 * answers no pass, a pass (with the person, as the reader header's value, and a renewed
 * cookie when one is due), or unavailable (not live mode, unconfigured, or the start failed),
 * which the gate turns into its own 503.
 */
import { site } from 'virtual:caracms/config';
import { bakedAtBuild, editorMode } from '../../editor/server/mode.ts';
import { isCloudRefusal } from '../cloud.ts';
import { authFor } from '../auth/index.ts';
import { bearerOf } from '../auth/keys.ts';
import { readerHeaderValue } from '../../visibility.ts';

export interface AccessQuestion {
	cookie: string | null;
	authorization: string | null;
	/** A key from the address (`/mcp/<key>`), or null. */
	key: string | null;
	/** Keys count: false while the pre-launch password is on (it uses the one `Authorization` header). */
	keysOn: boolean;
}

export type AccessAnswer =
	| { kind: 'none' }
	| { kind: 'unavailable' }
	| { kind: 'pass'; role: 'editor' | 'reader'; via: 'cookie' | 'key'; reader: string; setCookie: string | null };

let loggedFailure = false;

export async function access(question: AccessQuestion): Promise<AccessAnswer> {
	const mode = editorMode();
	if (mode.kind !== 'live') return { kind: 'unavailable' };
	let auth;
	try {
		const built = bakedAtBuild().site;
		auth = await authFor(site, mode.settings, built ? new URL(built) : undefined);
		loggedFailure = false;
	} catch (error) {
		if (!loggedFailure) {
			loggedFailure = true;
			// Never the cloud's sentence to a visitor; the log says what it was.
			console.error('[caracms] private site: sign-in could not start, so every page answers 503:', isCloudRefusal(error) ? `CaraCMS Cloud (${error.error}): ${error.message}` : error);
		}
		return { kind: 'unavailable' };
	}

	const who = auth.identifyReader(question.cookie);
	if (who.state === 'in') {
		const reader = who.payload.kind === 'backup' ? readerHeaderValue({ kind: 'backup' }) : readerHeaderValue({ kind: 'person', email: who.person.email });
		return { kind: 'pass', role: who.role, via: 'cookie', reader, setCookie: who.renew };
	}
	if (!question.keysOn) return { kind: 'none' };
	const key = question.key ?? bearerOf(question.authorization);
	const byKey = auth.checkKey(key);
	if (!byKey) return { kind: 'none' };
	return { kind: 'pass', role: byKey.role, via: 'key', reader: readerHeaderValue({ kind: 'person', email: byKey.person.email }), setCookie: null };
}
