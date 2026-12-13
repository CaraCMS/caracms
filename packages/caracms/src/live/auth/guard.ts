/**
 * The guard (M4 Decision 14): **one check on path prefixes**, `/admin` and
 * `/_caracms/`, in live mode only. It knows no list of the editor's routes, so every
 * route Phase 2 adds under those prefixes is covered without this file changing.
 *
 * - **Let through**: the sign-in pages, exactly (`/admin/login` and its own subpages,
 *   letters and hyphens only, no encoding), `POST /_caracms/github` (the webhook,
 *   which checks GitHub's signature instead, Decision 14), `POST /_caracms/form`
 *   (the public forms' endpoint, M6 Decision 5: anyone, from anywhere), and the connector's
 *   two doors (`isConnectorDoor`), which check a connector key or an upload link's token.
 * - **Every write** (any method but GET and HEAD) **also requires the same origin**
 *   (request.ts → isSameOrigin), else 403, checked before the session.
 * - **No session**: a page (`/admin…`) redirects to sign-in with `next`; an API
 *   (`/_caracms/…`) answers 401 JSON, `{ error, code: 'signed-out', reason, signIn }`. **When the cookie is
 *   valid but the address is no longer on the whitelist, `reason` is `removed`**
 *   (Decision 11); otherwise `signed-out`. The page redirect is the same for everyone.
 * - **A pass** gives the person (the caller records it with `setPerson`) and, when the
 *   cookie is over an hour old, a renewed one to set.
 *
 * Which paths count is decided on a normalised path (percent-decoded, lower-cased,
 * repeated slashes collapsed), so `/ADMIN`, `/%61dmin` and `//admin` are guarded too.
 * **The path is decoded until it stops changing**, and every form it takes on the way is
 * looked at: the server does the same before it picks a route, so a path encoded twice
 * (`/%2561dmin`) reaches the editor's route and must reach this check as the editor's path
 * too. A path that won't decode, or is still changing after ten decodes, is guarded. The
 * let-through is decided on the raw path.
 */
import type { Person } from '../messages.ts';
import type { Auth, SignedOutReason } from './auth.ts';
import { addressMismatch, isRead, isSameOrigin } from './request.ts';
import { cleanNext, LOGIN_PATH, loginHref } from './session.ts';

/** The most times a path is decoded. A real address is encoded once, at most twice. */
const MAX_DECODES = 10;

const normalise = (path: string) => path.replace(/\\/g, '/').replace(/\/{2,}/g, '/').toLowerCase();

/**
 * Every form the path takes as it's decoded until it stops changing, each normalised
 * (backslashes as slashes, repeated slashes collapsed, lower case). Null when it won't
 * decode at all, or is still changing after `MAX_DECODES`. A path that stops decoding
 * part-way (a literal `%` came out) ends at the last form that decoded.
 */
function decodedViews(rawPathname: string): string[] | null {
	const views: string[] = [];
	let path = rawPathname;
	for (let i = 0; i <= MAX_DECODES; i++) {
		let decoded: string;
		try {
			decoded = decodeURIComponent(path);
		} catch {
			return i === 0 ? null : views;
		}
		views.push(normalise(decoded));
		if (decoded === path) return views;
		path = decoded;
	}
	return null;
}

const isEditorView = (path: string) => path === '/admin' || path.startsWith('/admin/') || path.startsWith('/admin.') || path === '/_caracms' || path.startsWith('/_caracms/');

/** Whether the guard looks at this path at all. */
export function isGuardedPath(rawPathname: string): boolean {
	const views = decodedViews(rawPathname);
	return views === null || views.some(isEditorView);
}

const LOGIN_RE = /^\/admin\/login(?:\/[a-z-]+)?\/?$/;

/** The sign-in pages, the webhook and the form endpoint: reached with no session. */
export function isLetThrough(rawPathname: string, method: string): boolean {
	if (LOGIN_RE.test(rawPathname)) return true;
	if (isConnectorDoor(rawPathname, method)) return true;
	if (method !== 'POST') return false;
	return rawPathname === '/_caracms/github' || rawPathname === '/_caracms/github/' || isFormEndpoint(rawPathname);
}

/**
 * The connector's two doors, which do their own check and read no cookie: `/_caracms/mcp`
 * exactly, with any method (it answers 405 to all but POST, never a sign-in refusal), and
 * the upload link `/_caracms/mcp/upload/<token>` for GET and POST. Nothing else under
 * `/_caracms/mcp` is let through: a key in the address reaches no route.
 */
const UPLOAD_LINK_RE = /^\/_caracms\/mcp\/upload\/[A-Za-z0-9_-]{43}\/?$/;
export const isConnectorDoor = (rawPathname: string, method: string): boolean =>
	rawPathname === '/_caracms/mcp' || rawPathname === '/_caracms/mcp/' || ((method === 'GET' || method === 'POST') && UPLOAD_LINK_RE.test(rawPathname));

/** `/_caracms/form`, exactly (a trailing slash allowed, no encoding): public in every mode (M6 Decision 5). */
export const isFormEndpoint = (rawPathname: string): boolean => rawPathname === '/_caracms/form' || rawPathname === '/_caracms/form/';

/** An API path: answered with JSON, never a redirect. */
const isApi = (rawPathname: string) => !(decodedViews(rawPathname) ?? [normalise(rawPathname)]).some((view) => /^\/admin(?:[/.]|$)/.test(view));

/** The 401 body an API answers with no session. Phase 4's signed-out state reads it. */
export interface SignedOutBody {
	error: string;
	/** Always `signed-out`: types.ts → ApiError's code for a 401. */
	code: 'signed-out';
	/** `removed`: the cookie was valid but the address is no longer on the whitelist (Decision 11). */
	reason: SignedOutReason;
	/** Where "Sign in again" goes (opened in a new tab). */
	signIn: string;
}

/** A reader's call to the editor's API (403). */
export interface ReaderBody {
	error: string;
	code: 'reader';
}

export const READER_MESSAGE = 'You can read this site, but not edit it.';

export interface ForbiddenBody {
	error: string;
	code: 'cross-origin';
}

const NO_STORE = { 'Cache-Control': 'private, no-store' };
const json = (status: number, body: unknown) =>
	new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...NO_STORE } });

export const SIGNED_OUT_MESSAGE: Record<SignedOutReason, string> = {
	'signed-out': "You're signed out. Sign in again to keep editing.",
	removed: "You can no longer sign in to this site, so your latest changes couldn't be kept.",
};

export type GuardResult =
	| { kind: 'skip' }
	| { kind: 'pass'; person: Person; setCookie: string | null }
	| { kind: 'respond'; response: Response }
	/** A private site's reader on an editor page: the caller answers with the can-read-not-edit page (login.ts → `readerResponse`). */
	| { kind: 'reader'; email: string };

export function guard(request: Request, auth: Auth): GuardResult {
	const url = new URL(request.url);
	const raw = url.pathname;
	if (!isGuardedPath(raw) || isLetThrough(raw, request.method)) return { kind: 'skip' };
	const api = isApi(raw);

	if (!isRead(request.method) && !isSameOrigin(request)) {
		// Runs-anywhere Decision 7: the editor's own write, refused because the site's address isn't the one in use.
		const error = addressMismatch(request, auth.siteOrigin) ?? 'This only takes requests from the editor on this site.';
		if (api) return { kind: 'respond', response: json(403, { error, code: 'cross-origin' } satisfies ForbiddenBody) };
		return { kind: 'respond', response: new Response(error, { status: 403, headers: { 'Content-Type': 'text/plain; charset=utf-8', ...NO_STORE } }) };
	}

	const who = auth.identify(request.headers.get('cookie'));
	if (who.state === 'in') return { kind: 'pass', person: who.person, setCookie: who.renew };

	// A private site's reader: signed in to read, never to edit. Refused here, by the guard,
	// so no route under /admin or /_caracms/ has to know readers exist.
	if (auth.privateSite) {
		const reader = auth.identifyReader(request.headers.get('cookie'));
		if (reader.state === 'in') {
			if (api) return { kind: 'respond', response: json(403, { error: READER_MESSAGE, code: 'reader' } satisfies ReaderBody) };
			return { kind: 'reader', email: reader.person.email };
		}
	}

	if (api) {
		const body: SignedOutBody = { error: SIGNED_OUT_MESSAGE[who.reason], code: 'signed-out', reason: who.reason, signIn: LOGIN_PATH };
		return { kind: 'respond', response: json(401, body) };
	}
	// A page: the same redirect for everyone (the sign-in pages never say why).
	const next = cleanNext(`${raw}${url.search}`);
	return { kind: 'respond', response: new Response(null, { status: 303, headers: { Location: loginHref({}, next), ...NO_STORE } }) };
}

