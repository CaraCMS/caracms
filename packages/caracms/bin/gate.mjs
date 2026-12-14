// The gate in front of the Node adapter's handler (M6 Decisions 2, 10, 11).
//
// Plain JavaScript with Node built-ins only: `caracms start` must run on Node 22.12
// with no flags, so nothing here may import the package's TypeScript.
//
// Its order, per request:
//   0. The visitor's IP, from the one source `CARACMS_CLIENT_IP_HEADER` names (or the
//      host's default), set as `x-caracms-client-ip` on every request, replacing any
//      copy the request brought (runs-anywhere spec, Decision 8 and Contracts). The
//      header is trusted only in a process `caracms start` marked (`GATED_MARK`).
//   1. `/robots.txt` is answered here, before the password.
//   2. The pre-launch password (`CARACMS_PRELAUNCH`), except for the editor and its
//      API, `/_astro/…` and `/health`.
//   2b. A private site (the config's `visibility`): every path but the exempt ones (the
//      editor and its API, whose guard answers for itself, `/_astro/…`, `/health`) is
//      checked by asking the app (`access`, from `dist/server/caracms-access.mjs`). No pass:
//      sign-in for a browser, 401 for anything else; the app unavailable: 503. A pass sets
//      `x-caracms-reader`, renews the cookie when due, and keeps shared caches out.
//   3. `X-Robots-Tag` on the way out, kept whatever the adapter writes.
//   4. A page beside a folder of the same name (`services/advisory.html` and
//      `services/advisory/`) is asked for by its file: the adapter would look in the
//      folder for an index.html and answer 404.
//   5. Site Settings' redirects, on what would be a 404: a prerendered 404 page never
//      reaches Astro's middleware (redirect-middleware.ts, which serves them in dev).
//   6. The adapter's own handler (static files first, then Astro).
//
// On the way out, a prerendered page of a public or unlisted site with no pre-launch
// password is sent with `s-maxage`, so the CDN in front may keep it (`CARACMS_PAGE_CACHE`).

import { createHash, timingSafeEqual } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { isIP } from 'node:net';
import { join, resolve, sep } from 'node:path';
import { CLOUDFLARE_IPV4, CLOUDFLARE_IPV6 } from './cloudflare-ips.mjs';

/** The header the gate owns. */
const ROBOTS_HEADER = 'X-Robots-Tag';
const NOINDEX = 'noindex';
const NOINDEX_NOFOLLOW = 'noindex, nofollow';

/** Used when Site Settings has no brand name, or none that survives cleaning. */
export const NEUTRAL_REALM_NAME = 'This site';

// ── Paths ───────────────────────────────────────────────────────────────────────

/** The path part of a request target, or null for anything but origin-form (`/…`). */
function rawPathOf(url) {
	if (typeof url !== 'string' || !url.startsWith('/')) return null;
	const end = url.search(/[?#]/);
	return end === -1 ? url : url.slice(0, end);
}

const safeDecode = (s) => {
	try {
		return decodeURIComponent(s);
	} catch {
		return null;
	}
};

/** Resolves `.` and `..` segments on an absolute path, never above the root. */
function resolveDots(path) {
	const out = [];
	const parts = path.split('/');
	for (let i = 1; i < parts.length; i++) {
		const part = parts[i];
		if (part === '.') {
			if (i === parts.length - 1) out.push('');
		} else if (part === '..') {
			out.pop();
			if (i === parts.length - 1) out.push('');
		} else out.push(part);
	}
	return '/' + out.join('/');
}

/**
 * Two views of a path, and the gate only exempts what both agree on:
 * - `app`: what Astro's router and the guard see. The adapter builds the request's
 *   URL from the raw target (WHATWG resolves dot segments, `%2e` ones too), then the
 *   guard decodes, turns backslashes into slashes and collapses repeated slashes.
 * - `full`: decoded first, then slashes collapsed and dot segments resolved, so
 *   `/_astro/..%2Fcontact` is `/contact`.
 * Either is null when the path won't decode (or isn't a path at all).
 *
 * `clean` is true only for a path written plainly: no backslash, no doubled slash, no `.` or
 * `..` segment and no encoded dot, slash or backslash. The adapter's static handler reads a
 * path a third way (posix-normalised as sent, then decoded), so a dressed-up path can be an
 * exempt one to the two views above and a page to the handler (`/_astro/x\y/../../guide/`).
 * Only a clean path is ever exempt; anything else is checked like a page.
 */
export function pathViews(url) {
	const raw = rawPathOf(url);
	if (raw === null) return { app: null, full: null, clean: false, raw: null };
	let app = null;
	try {
		const decoded = safeDecode(new URL('http://gate.invalid' + raw).pathname);
		if (decoded !== null) app = decoded.replace(/\\/g, '/').replace(/\/{2,}/g, '/');
	} catch {}
	const decoded = safeDecode(raw);
	const full = decoded === null ? null : resolveDots(decoded.replace(/\\/g, '/').replace(/\/{2,}/g, '/'));
	return { app, full, clean: isCleanPath(raw), raw };
}

/** A path as sent with nothing a normaliser would change: see `pathViews`. */
function isCleanPath(raw) {
	if (/[\\\u0000-\u001f\u007f]/.test(raw) || raw.includes('//')) return false;
	if (/%(?:2e|2f|5c|00)/i.test(raw)) return false;
	return !raw.split('/').some((segment) => segment === '.' || segment === '..');
}

/** The guard's prefix rule (`live/auth/guard.ts` → isGuardedPath) on a normalised path. */
function isGuardedView(view) {
	const path = view.toLowerCase();
	return path === '/admin' || path.startsWith('/admin/') || path.startsWith('/admin.') || path === '/_caracms' || path.startsWith('/_caracms/');
}

/**
 * The editor and its API: a path that won't decode counts, as in the guard. The router decodes
 * a path until it stops changing, so `/%2561dmin` is `/admin` to it: each further decoding is
 * looked at too, and a path still changing after ten counts, as in the guard.
 */
export function isGuarded(views) {
	if (views.app === null || views.full === null) return true;
	if (isGuardedView(views.app) || isGuardedView(views.full)) return true;
	let view = views.app;
	for (let i = 0; i < 10; i++) {
		const decoded = safeDecode(view);
		if (decoded === null) return false;
		const next = decoded.replace(/\\/g, '/').replace(/\/{2,}/g, '/');
		if (next === view) return false;
		if (isGuardedView(next)) return true;
		view = next;
	}
	return true;
}

function isExemptView(view) {
	return isGuardedView(view) || view.startsWith('/_astro/') || view === '/health';
}

/** Reached without the site's password (or a private site's pass): only a clean path both views agree on. */
export function isPasswordExempt(views) {
	if (views.app === null || views.full === null || views.clean !== true) return false;
	return isExemptView(views.app) && isExemptView(views.full);
}

const isRobotsTxt = (views) => views.full === '/robots.txt';

/** Who can read a site (the config's `visibility`, from the build info). */
export const VISIBILITIES = ['public', 'unlisted', 'private'];

/**
 * An unlisted site's robots.txt on its own address: closed to everyone but the fetchers that
 * read a page because a person asked their assistant about it, so Ask Claude and Ask ChatGPT
 * still work while search engines and AI trainers stay out.
 */
export const ROBOTS_UNLISTED = 'User-agent: *\nDisallow: /\n\nUser-agent: Claude-User\nAllow: /\n\nUser-agent: ChatGPT-User\nAllow: /\n';

/** The header the gate owns on a private site: who it let in (src/visibility.ts → `READER_HEADER`, `readerHeaderValue`). */
export const READER_HEADER = 'x-caracms-reader';

/** The key in a ChatGPT connector's address, `/mcp/<key>` (src/live/auth/keys.ts → the key's shape), or null. */
export function keyInAddress(views) {
	if (views.app === null || views.full === null || views.app !== views.full) return null;
	const match = /^\/mcp\/(crk1_[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)\/?$/.exec(views.full);
	return match ? match[1] : null;
}

/** A browser asking for a page: sent to sign-in rather than given a 401. */
const wantsPage = (req) => (req.method === 'GET' || req.method === 'HEAD') && /\btext\/html\b/i.test(String(req.headers.accept ?? ''));

/** One plain sentence: never the cloud's message or its install link (a signed-out stranger reads it). */
export const PRIVATE_UNAVAILABLE = "This site is private, and its sign-in isn't working right now. Try again in a few minutes.\n";

/** How long the gate waits for the app's answer before it says 503. A cold start's first answer builds sign-in. */
export const ACCESS_TIMEOUT_MS = 30_000;

// ── Settings, read once at start ────────────────────────────────────────────────

/** Strips what can't go in a quoted header value: quotes, backslashes, controls, non-ASCII. */
export function cleanRealmName(name) {
	if (typeof name !== 'string') return '';
	return name
		.replace(/[^\x20-\x7e]/g, '')
		.replace(/["\\]/g, '')
		.replace(/ {2,}/g, ' ')
		.trim();
}

/** The pre-launch value with surrounding whitespace and newlines dropped (as `SITE_URL` is trimmed), or '' when it isn't a string. */
const trimPrelaunch = (value) => (typeof value === 'string' ? value.trim() : '');

/** `user:password`, split at the first colon, after trimming the whole value. Null unless both are there. */
export function parsePrelaunch(raw) {
	const value = trimPrelaunch(raw);
	if (value === '') return null;
	const colon = value.indexOf(':');
	if (colon <= 0 || colon === value.length - 1) return null;
	return { user: value.slice(0, colon) };
}

/**
 * What's wrong with `CARACMS_PRELAUNCH`, or null: unset or empty is fine (no password), and so
 * is `user:password`. Anything else is someone who meant to set a password, so the server
 * says so and doesn't start, rather than serving the site with none. The value isn't repeated.
 */
export function prelaunchProblem(raw) {
	if (trimPrelaunch(raw) === '' || parsePrelaunch(raw)) return null;
	return "CARACMS_PRELAUNCH is set, but it isn't `user:password` (a name, a colon, then the password), so the site would have no password. Set it as `user:password`, or unset it to serve the site without one.";
}

/** Wrong pre-launch passwords one visitor may send in a window before the gate stops checking theirs. */
export const PRELAUNCH_ATTEMPTS = { max: 10, windowMs: 10 * 60 * 1000 };

/** Who a limit counts an address as: an IPv6 address is its /64 (one line or server has the whole of it), anything else is itself. */
export function visitorOf(ip) {
	return isIP(ip) === 6 ? `${(ipv6ToBigInt(ip.split('%')[0]) >> 64n).toString(16)}/64` : ip;
}

/**
 * The count of wrong passwords per visitor, in this process's memory: a window starts with a
 * visitor's first wrong one and isn't extended. `over` only looks; `wrong` counts one.
 * @param {{ now?: () => number, max?: number, windowMs?: number }} [options]
 */
export function passwordAttempts({ now = Date.now, max = PRELAUNCH_ATTEMPTS.max, windowMs = PRELAUNCH_ATTEMPTS.windowMs } = {}) {
	/** @type {Map<string, { count: number, until: number }>} */
	const counts = new Map();
	const KEPT = 5000;
	const live = (visitor) => {
		const held = counts.get(visitor);
		if (held && held.until <= now()) counts.delete(visitor);
		return counts.get(visitor);
	};
	return {
		over: (ip) => (live(visitorOf(ip))?.count ?? 0) >= max,
		wrong(ip) {
			const visitor = visitorOf(ip);
			const held = live(visitor);
			if (held) held.count++;
			else counts.set(visitor, { count: 1, until: now() + windowMs });
			if (counts.size > KEPT) {
				for (const [k, v] of counts) if (v.until <= now()) counts.delete(k);
				// Still too many: the oldest go first (a Map keeps the order they were added in).
				for (const k of counts.keys()) {
					if (counts.size <= KEPT) break;
					counts.delete(k);
				}
			}
		},
	};
}

/**
 * The file the build writes beside the server's entry (`BUILD_INFO_FILE` in the package's
 * src/index, runs-anywhere Decisions 7 and 9): `{ "site": "https://…" | null, "commit": … }`,
 * `site` being Astro's `site` as built, `visibility` the config's (public when missing). Read by
 * path, since this file imports only built-ins.
 */
export const BUILD_INFO_FILE = 'caracms-build.json';

/** Astro's `build.format` values. */
const PAGE_FORMATS = ['directory', 'file', 'preserve'];

/** The app's answer to a private site's gate, emitted beside the server's entry (src/live/access/entry.ts; index.ts → `ACCESS_ENTRY_FILE`). */
export const ACCESS_ENTRY_FILE = 'caracms-access.mjs';

/**
 * `dist/server/caracms-build.json` under `root`, or null when it's missing, unreadable or
 * not an object (a site built before the file existed): the address chain then starts at
 * `SITE_URL`.
 * @returns {{ site: string | null, commit: string | null, visibility: 'public' | 'unlisted' | 'private', pages: { format: string, base: string } } | null}
 */
export function readBuildInfo(root) {
	let info;
	try {
		info = JSON.parse(readFileSync(join(root, 'dist/server', BUILD_INFO_FILE), 'utf8'));
	} catch {
		return null;
	}
	if (!info || typeof info !== 'object' || Array.isArray(info)) return null;
	const text = (v) => (typeof v === 'string' && v.trim() !== '' ? v.trim() : null);
	const visibility = VISIBILITIES.includes(info.visibility) ? info.visibility : 'public';
	// How the build laid its pages out (Astro's `build.format` and `base`): `prerenderedPage` reads them.
	const format = PAGE_FORMATS.includes(info.pages?.format) ? info.pages.format : 'directory';
	const base = typeof info.pages?.base === 'string' && info.pages.base.startsWith('/') ? info.pages.base : '/';
	return { site: text(info.site), commit: text(info.commit), visibility, pages: { format, base } };
}

/**
 * The site's public address at run time, by Decision 7's whole chain: Astro's `site` as
 * built (from `caracms-build.json`: the config's `site`, else `SITE_URL` at build), then
 * `SITE_URL`, then Railway's `RAILWAY_PUBLIC_DOMAIN`. The same order as `addressFrom()` in
 * the package's src/live/mode, which takes the built `site` through a define instead. A
 * built `site` that isn't an http(s) URL is passed over, as `addressFrom()` does.
 * @param {{ site?: string | null } | null} [built] what `readBuildInfo()` read
 * @returns {{ value: string, from: "Astro's site" | 'SITE_URL' | 'RAILWAY_PUBLIC_DOMAIN' } | null}
 */
export function publicAddress(env = process.env, built = null) {
	const astroSite = typeof built?.site === 'string' ? built.site.trim() : '';
	if (astroSite && parseSiteUrl(astroSite)) return { value: astroSite, from: "Astro's site" };
	const siteUrl = typeof env.SITE_URL === 'string' ? env.SITE_URL.trim() : '';
	if (siteUrl) return { value: siteUrl, from: 'SITE_URL' };
	const railway = typeof env.RAILWAY_PUBLIC_DOMAIN === 'string' ? env.RAILWAY_PUBLIC_DOMAIN.trim() : '';
	if (railway) return { value: `https://${railway}`, from: 'RAILWAY_PUBLIC_DOMAIN' };
	return null;
}

/** Hosts' own addresses, never indexable whatever `SITE_URL` says (Decision 13): the domain itself or any name under it. */
const PLATFORM_DOMAINS = ['localhost', 'up.railway.app', 'onrender.com', 'fly.dev'];

/** True for a hostname a search engine should never index: localhost, a host's platform address, or a bare IP. */
export function isNeverIndexableHostname(hostname) {
	const name = String(hostname).toLowerCase().replace(/\.+$/, '');
	if (name === '' || isIP(name.replace(/^\[|\]$/g, '')) !== 0) return true;
	return PLATFORM_DOMAINS.some((domain) => name === domain || name.endsWith('.' + domain));
}

/** `SITE_URL`'s host and origin, or null when it's unset or not an http(s) URL. */
export function parseSiteUrl(value) {
	if (typeof value !== 'string' || value.trim() === '') return null;
	let url;
	try {
		url = new URL(value.trim());
	} catch {
		return null;
	}
	if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
	const indexable = !isNeverIndexableHostname(url.hostname);
	return { host: url.host.toLowerCase(), origin: url.origin, indexable };
}

// ── Pages beside a folder, and redirects ────────────────────────────────────────

const isFile = (path) => {
	try {
		return statSync(path).isFile();
	} catch {
		return false;
	}
};
const isDirectory = (path) => {
	try {
		return statSync(path).isDirectory();
	} catch {
		return false;
	}
};

/**
 * The file to serve for a page whose address is also a folder: with `build.format:
 * 'file'`, `/services/advisory` is `services/advisory.html`, beside a `services/advisory/`
 * folder of the pages under it. The adapter sees the folder, looks for its index.html
 * and answers 404, so the gate asks for the `.html` itself. Null for anything else: a
 * path the two views don't agree on, `/`, a trailing slash, a file extension, a folder
 * with its own index.html, or no such file under `clientDir`.
 */
export function pageBesideFolder(clientDir, views) {
	const path = views.full;
	if (!clientDir || path === null || views.app !== path || path === '/' || path.endsWith('/')) return null;
	if (/\.[^/]*$/.test(path.slice(path.lastIndexOf('/')))) return null;
	const root = resolve(clientDir);
	const folder = resolve(root, '.' + path);
	if (!folder.startsWith(root + sep)) return null;
	if (!isDirectory(folder) || isFile(join(folder, 'index.html')) || !isFile(folder + '.html')) return null;
	return path + '.html';
}

const hasDotSegment = (path) => path.split('/').some((segment) => segment.startsWith('.'));

/**
 * Whether the adapter's static handler will answer this request with a prerendered page: an
 * `.html` file under `clientDir`, found the way the handler finds it (@astrojs/node →
 * serve-static). Decided from the file on disk, never from the response's headers: a site's
 * own on-demand route can send the very headers a static page carries, and the edge must
 * never keep one of those. False for anything in doubt: a path the two views don't agree on
 * or that isn't written plainly, a dot segment (the handler refuses dotfiles and hands the
 * request on), a file that isn't `.html`.
 * @param {{ format?: string, base?: string }} [pages] the build's `build.format` and `base`
 */
export function prerenderedPage(clientDir, views, pages = {}) {
	let path = views.full;
	if (!clientDir || path === null || views.app !== path || !views.clean) return false;
	const base = typeof pages.base === 'string' ? pages.base.replace(/\/+$/, '') : '';
	if (base) {
		// The handler takes the base off the path as sent, so `/%64ocs/…` is no page under `/docs` to it.
		if (typeof views.raw !== 'string' || (views.raw !== base && !views.raw.startsWith(base + '/'))) return false;
		if (path !== base && !path.startsWith(base + '/')) return false;
		path = path.slice(base.length) || '/';
	}
	if (hasDotSegment(path)) return false;
	const root = resolve(clientDir);
	const under = (rel) => {
		const file = resolve(root, '.' + rel);
		return file.startsWith(root + sep) ? file : null;
	};
	const page = (rel) => {
		const file = under(rel);
		return file !== null && isFile(file);
	};
	if (path.endsWith('/')) return page(path + 'index.html');
	const last = path.slice(path.lastIndexOf('/') + 1);
	if (last.includes('.')) return /\.html$/i.test(last) && page(path);
	const folder = under(path);
	if (folder !== null && isDirectory(folder)) return page(path + '/index.html');
	// Only these formats write `about.html` for /about, and only then does the handler try it.
	return (pages.format === 'file' || pages.format === 'preserve') && page(path + '.html');
}

/**
 * Site Settings' redirects, as the package reads them (src/redirects.ts; kept in step by
 * gate.slow.test.ts): `/path` addresses without a trailing slash; an entry that isn't two of
 * them, goes nowhere or repeats a `from` is dropped.
 */
export function redirectAddress(value) {
	if (typeof value !== 'string') return null;
	const v = value.trim();
	// No backslash (a browser reads one as a slash, so `/\\host` is another site) and no control character.
	if (!/^\/(?![/\\])[^\s?#\\\x00-\x1f\x7f]*$/.test(v)) return null;
	const trimmed = v.replace(/\/+$/, '');
	return trimmed === '' ? '/' : trimmed;
}

export function parseRedirects(raw) {
	if (!Array.isArray(raw)) return [];
	const same = (a, b) => a.toLowerCase() === b.toLowerCase();
	const out = [];
	for (const entry of raw) {
		if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
		const from = redirectAddress(entry.from);
		const to = redirectAddress(entry.to);
		if (!from || !to || same(from, to) || out.some((r) => same(r.from, from))) continue;
		out.push({ from, to });
	}
	return out;
}

/** Where a request for `pathname` (as sent) goes, or null: matched decoded, without a trailing slash; letter case counts. */
export function redirectFor(list, pathname) {
	let path = pathname;
	try {
		path = decodeURI(pathname);
	} catch {}
	path = path.replace(/\/+$/, '') || '/';
	return list.find((r) => r.from === path)?.to ?? null;
}

/** `content/site-settings.json` → `redirects` under `root`, read once at start (the file is the build's). Empty when it's missing or unreadable. */
export function readRedirects(root) {
	try {
		return parseRedirects(JSON.parse(readFileSync(join(root, 'content/site-settings.json'), 'utf8'))?.redirects);
	} catch {
		return [];
	}
}

// ── The visitor's IP (Decision 8) ───────────────────────────────────────────────

/** The header the gate sets on every request; `clientIp()` (src/live/auth/request.ts) reads only this in production. */
export const CLIENT_IP_HEADER = 'x-caracms-client-ip';

/**
 * The mark that says this process is behind the gate: `globalThis[Symbol.for('caracms.gated')] === true`.
 * `caracms start` sets it (`markProcessGated()`) before it imports the built site, which
 * runs in this same process, and `clientIp()` (src/live/auth/request.ts, `GATED_MARK`)
 * trusts `x-caracms-client-ip` in production only when it's there. Without it, a server
 * started some other way (`node dist/server/entry.mjs`) has nothing replacing the header,
 * so a visitor could send their own copy and pick their IP for the limits; with the mark
 * off, that server answers 503 instead, whatever the request carries. A request can't set
 * it: it lives in the process, not on the wire.
 */
export const GATED_MARK = Symbol.for('caracms.gated');

/** Marks this process as gated. Only `caracms start` calls it, and only once the adapter's own server is off, so every request reaches the site through the gate. */
export function markProcessGated() {
	globalThis[GATED_MARK] = true;
}

/** The exact fix, printed when no source is known or the one set isn't allowed. `caracms init` and the hosting docs print the same. */
export const CLIENT_IP_FIX =
	'Set CARACMS_CLIENT_IP_HEADER to the header your proxy sets: x-real-ip for nginx with `proxy_set_header X-Real-IP $remote_addr`, x-forwarded-for for Caddy, or socket if nothing sits in front of this server.';

/**
 * Where the IP may come from. `socket`: the connection's own address. `x-forwarded-for`:
 * its last entry, the one the nearest proxy added. Any other: a header the nearest proxy
 * sets and overwrites. (Render documents no such header, so it has none here.)
 */
export const CLIENT_IP_SOURCES = ['socket', 'x-forwarded-for', 'x-real-ip', 'fly-client-ip', 'cf-connecting-ip'];

/**
 * Hosts detected from a variable they set, with their default source.
 * - Railway: its edge overwrites X-Real-IP (relied on since M4).
 * - Fly: its proxy sets Fly-Client-IP (docs.fly.io/networking/request-headers) and
 *   replaces a forged one (checked against debug.fly.dev, 2026-10-24). Its
 *   X-Forwarded-For can't be used: Fly's docs say the last entry is the app's own address.
 * - Render: no overwritten header is documented, so the spec's fallback: X-Forwarded-For's last entry.
 */
export const HOST_DEFAULTS = [
	{ variable: 'RAILWAY_ENVIRONMENT_ID', host: 'Railway', source: 'x-real-ip' },
	{ variable: 'FLY_APP_NAME', host: 'Fly', source: 'fly-client-ip' },
	{ variable: 'RENDER', host: 'Render', source: 'x-forwarded-for' },
];

/**
 * Hosts a platform's own health check sends as `Host`. A health check reaches the server from
 * inside the platform, not through its edge, so it never carries the client-IP header: it
 * still gets its socket's address, but isn't what the "came without" line is about.
 * - Railway: docs.railway.com/deployments/healthchecks#healthcheck-hostname (checked 2026-11-10).
 */
export const HEALTH_CHECK_HOSTS = new Set(['healthcheck.railway.app']);

const isHealthCheck = (req) => typeof req.headers.host === 'string' && HEALTH_CHECK_HOSTS.has(req.headers.host.toLowerCase());

const isSet = (value) => typeof value === 'string' && value.trim() !== '';

/**
 * Reads `CARACMS_CLIENT_IP_HEADER`, or the detected host's default. A set value always
 * wins. `problem` is the sentence `caracms start` exits with.
 * @returns {{ source: string, from: string, problem: null } | { source: null, from: null, problem: string }}
 */
export function readClientIpSource(env = process.env) {
	const raw = env.CARACMS_CLIENT_IP_HEADER;
	if (raw !== undefined && raw.trim() !== '') {
		const source = raw.trim().toLowerCase();
		if (!CLIENT_IP_SOURCES.includes(source)) {
			return { source: null, from: null, problem: `CARACMS_CLIENT_IP_HEADER is "${raw.trim()}", which isn't one caracms can use. ${CLIENT_IP_FIX}` };
		}
		return { source, from: 'CARACMS_CLIENT_IP_HEADER', problem: null };
	}
	const detected = HOST_DEFAULTS.find((h) => isSet(env[h.variable]));
	if (detected) return { source: detected.source, from: `${detected.host}'s default, from ${detected.variable}`, problem: null };
	return { source: null, from: null, problem: `no host was detected, so caracms can't tell where a visitor's IP comes from. ${CLIENT_IP_FIX}` };
}

/** The line `caracms start` prints. */
export function describeClientIpSource({ source, from }) {
	const where = source === 'socket' ? 'the socket' : source === 'x-forwarded-for' ? "X-Forwarded-For's last entry" : headerName(source);
	return source === 'cf-connecting-ip' ? `${where} (${from})` : `${where} (${from}); CF-Connecting-IP when that address is Cloudflare's, on the site's own domain`;
}

const headerName = (lower) => lower.replace(/(^|-)([a-z])/g, (_, dash, c) => dash + c.toUpperCase()).replace(/\bIp\b/, 'IP').replace(/^Cf-/, 'CF-');

/** An address in canonical form (IPv4-mapped IPv6 as IPv4, IPv6 lowercased), or null when it isn't one. Brackets and an IPv4 port are dropped. */
export function normaliseIp(value) {
	if (typeof value !== 'string') return null;
	let text = value.trim();
	const bracketed = /^\[([^\]]+)\](?::\d+)?$/.exec(text);
	if (bracketed) text = bracketed[1];
	else if (/^\d{1,3}(\.\d{1,3}){3}:\d+$/.test(text)) text = text.slice(0, text.lastIndexOf(':'));
	const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(text);
	if (mapped) text = mapped[1];
	const kind = isIP(text);
	if (kind === 4) return text;
	if (kind === 6) return text.toLowerCase();
	return null;
}

function ipv4ToInt(ip) {
	return ip.split('.').reduce((n, part) => n * 256 + Number(part), 0);
}

function ipv6ToBigInt(ip) {
	let text = ip;
	// A trailing dotted quad (`::1.2.3.4`) as two groups.
	const quad = /(\d{1,3}(?:\.\d{1,3}){3})$/.exec(text);
	if (quad) {
		const n = ipv4ToInt(quad[1]);
		text = text.slice(0, -quad[1].length) + ((n >>> 16) & 0xffff).toString(16) + ':' + (n & 0xffff).toString(16);
	}
	const [head, tail] = text.split('::');
	const headParts = head ? head.split(':') : [];
	const tailParts = tail === undefined ? [] : tail ? tail.split(':') : [];
	const groups = tail === undefined ? headParts : [...headParts, ...Array(8 - headParts.length - tailParts.length).fill('0'), ...tailParts];
	return groups.reduce((n, g) => (n << 16n) + BigInt(parseInt(g, 16)), 0n);
}

const V4_RANGES = CLOUDFLARE_IPV4.map((cidr) => {
	const [base, bits] = cidr.split('/');
	const size = 2 ** (32 - Number(bits));
	const start = Math.floor(ipv4ToInt(base) / size) * size;
	return [start, start + size];
});
const V6_RANGES = CLOUDFLARE_IPV6.map((cidr) => {
	const [base, bits] = cidr.split('/');
	const shift = BigInt(128 - Number(bits));
	return [ipv6ToBigInt(base) >> shift, shift];
});

/** True when a normalised address is in Cloudflare's published ranges (cloudflare-ips.mjs). */
export function isCloudflareIp(ip) {
	const kind = isIP(ip);
	if (kind === 4) {
		const n = ipv4ToInt(ip);
		return V4_RANGES.some(([start, end]) => n >= start && n < end);
	}
	if (kind === 6) {
		const n = ipv6ToBigInt(ip);
		return V6_RANGES.some(([prefix, shift]) => n >> shift === prefix);
	}
	return false;
}

/** The last comma-separated entry of a header (Node joins repeated lines with ", "), normalised. */
function lastEntry(value) {
	if (Array.isArray(value)) value = value.join(',');
	if (typeof value !== 'string') return null;
	const entries = value.split(',');
	return normaliseIp(entries[entries.length - 1]);
}

/**
 * True when the request's Host is a host's own address (Decision 13's list: localhost,
 * `*.up.railway.app`, `*.onrender.com`, `*.fly.dev`, a bare IP), or missing or unreadable.
 */
export function isPlatformHost(host) {
	if (typeof host !== 'string' || host.trim() === '') return true;
	let hostname;
	try {
		hostname = new URL(`http://${host.trim()}`).hostname;
	} catch {
		return true;
	}
	return isNeverIndexableHostname(hostname);
}

/**
 * The visitor's IP for one request: from `source`; then, when that address is
 * Cloudflare's and the request's Host isn't a host's own address, from CF-Connecting-IP
 * (kept as the Cloudflare address if that's missing or not an address). `missing` is
 * true when the source header was missing or held no address, so the socket's address
 * was used instead.
 *
 * Why the Host matters: a Cloudflare Worker's fetch to an origin outside Cloudflare
 * leaves from Cloudflare's ranges and may set CF-Connecting-IP to anything
 * (developers.cloudflare.com/fundamentals/reference/http-headers/). So anyone's Worker
 * calling `x.up.railway.app` or `x.fly.dev` directly arrives with a Cloudflare address in
 * the host's header and a CF-Connecting-IP of its choosing. A site behind Cloudflare's
 * proxy is reached at its own domain, where the request passes through the site's zone
 * and Cloudflare sets CF-Connecting-IP itself, a Worker's fetch included. On a host's own
 * address the Cloudflare address is kept: those requests share one bucket, which is
 * what a Worker hammering it deserves.
 * @param {{ headers: Record<string, string | string[] | undefined>, socket?: { remoteAddress?: string } }} req
 */
export function resolveClientIp(req, source) {
	const socketIp = normaliseIp(req.socket?.remoteAddress) ?? 'unknown';
	let ip = source === 'socket' ? socketIp : lastEntry(req.headers[source]);
	const missing = ip === null;
	if (missing) ip = socketIp;
	if (source !== 'cf-connecting-ip' && isCloudflareIp(ip) && !isPlatformHost(req.headers.host)) {
		const viaCloudflare = lastEntry(req.headers['cf-connecting-ip']);
		if (viaCloudflare) ip = viaCloudflare;
	}
	return { ip, missing };
}

/** Puts the IP on the request as the only `x-caracms-client-ip`, in `headers` and `rawHeaders` alike. */
function setClientIp(req, ip) {
	setOwnHeader(req, CLIENT_IP_HEADER, ip);
}

/** Makes `value` the request's only copy of a header the gate owns (null: none at all), in `headers` and `rawHeaders` alike. */
function setOwnHeader(req, name, value) {
	if (value === null) delete req.headers[name];
	else req.headers[name] = value;
	const raw = req.rawHeaders;
	if (Array.isArray(raw)) {
		const kept = [];
		for (let i = 0; i < raw.length; i += 2) if (String(raw[i]).toLowerCase() !== name) kept.push(raw[i], raw[i + 1]);
		if (value !== null) kept.push(name, value);
		raw.splice(0, raw.length, ...kept);
	}
}

const sha256 = (buf) => createHash('sha256').update(buf).digest();

/**
 * The headers the gate puts on every response unless the site set its own: a response keeps
 * whatever value the site's code gave it (its middleware, a route, the sign-in pages' own
 * stricter ones), and the gate fills in only what is missing.
 *
 * - Everywhere: the browser takes a file's type from `Content-Type` alone, and another site
 *   is sent this site's origin as the referrer, never the page's path.
 * - The editor and its API (`/admin`, `/_caracms/`): only this site's own pages may frame
 *   them. `'self'`, not `'none'`: the editor shows the preview in a frame of its own.
 *   Public pages carry no frame rule, so a site embedded elsewhere on purpose still is.
 * - Over https (the proxy's `X-Forwarded-Proto`): the browser keeps to https for a year.
 *   This host only, no `includeSubDomains` and no `preload`. A browser ignores it over
 *   plain http, so a request that only claims https gains nothing.
 */
export const SECURITY_HEADERS = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin' };
export const EDITOR_FRAME_HEADERS = { 'Content-Security-Policy': "frame-ancestors 'self'", 'X-Frame-Options': 'SAMEORIGIN' };
export const HSTS_HEADER = { 'Strict-Transport-Security': 'max-age=31536000' };

/** `CARACMS_SECURITY_HEADERS`: unset is `on`; `no-hsts` leaves out the one a browser remembers; `off` adds none. */
export const SECURITY_HEADERS_MODES = ['on', 'no-hsts', 'off'];

/** The mode a `CARACMS_SECURITY_HEADERS` value asks for, or a sentence saying what's wrong with it. */
export function securityHeadersMode(raw) {
	const value = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
	if (value === '') return { mode: 'on' };
	if (SECURITY_HEADERS_MODES.includes(value)) return { mode: value };
	return { problem: `CARACMS_SECURITY_HEADERS must be "off", "no-hsts", "on" or unset (got "${String(raw).trim()}"). Unset, the server adds nosniff, a referrer policy, a frame rule on the editor and, over https, Strict-Transport-Security; "no-hsts" leaves that last one out.` };
}

/** How long the edge keeps a page when `CARACMS_PAGE_CACHE` doesn't say: a day. */
export const PAGE_CACHE_SECONDS = 86400;

/**
 * `CARACMS_PAGE_CACHE`: whether prerendered pages are sent with `s-maxage`, and for how long.
 * Unset, it is on for a day on Railway, whose CDN clears its pages after every deploy, and off
 * anywhere else: any shared cache in front reads `s-maxage`, and one that isn't cleared on
 * deploy would show old pages after a Publish. `off`, or a whole number of seconds, says so on
 * any host. `seconds` is null when off; `problem` is the sentence `caracms start` exits with.
 * @returns {{ seconds: number | null, from: 'Railway' | 'host' | 'CARACMS_PAGE_CACHE', problem?: undefined } | { problem: string }}
 */
export function pageCacheSetting(env = process.env) {
	const raw = env.CARACMS_PAGE_CACHE;
	const value = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
	if (value === '') return isSet(env.RAILWAY_ENVIRONMENT_ID) ? { seconds: PAGE_CACHE_SECONDS, from: 'Railway' } : { seconds: null, from: 'host' };
	if (value === 'off') return { seconds: null, from: 'CARACMS_PAGE_CACHE' };
	if (/^\d+$/.test(value) && Number(value) >= 1 && Number.isSafeInteger(Number(value))) return { seconds: Number(value), from: 'CARACMS_PAGE_CACHE' };
	return { problem: `CARACMS_PAGE_CACHE must be "off", a whole number of seconds (1 or more) or unset (got "${String(raw).trim()}"). It is how long a CDN in front of the site may keep a page: unset, a day on Railway and off elsewhere.` };
}

/** The gate's own headers on this response: `on404` leaves them on when it replaces what the site wrote. */
const KEPT_HEADERS = Symbol('caracms.keptHeaders');

const isHttps = (req) => {
	const proto = req.headers['x-forwarded-proto'];
	return typeof proto === 'string' && proto.split(',')[0].trim().toLowerCase() === 'https';
};

/**
 * The gate, as `(req, res) => void` around the adapter's `handler`.
 * @param {{ handler: (req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse) => unknown,
 *   clientIpSource: string, siteUrl?: string, prelaunch?: string, brandName?: string,
 *   clientDir?: string, redirects?: { from: string, to: string }[], log?: (line: string) => void,
 *   visibility?: 'public' | 'unlisted' | 'private',
 *   access?: ((question: { cookie: string | null, authorization: string | null, key: string | null, keysOn: boolean }) => Promise<
 *     { kind: 'none' } | { kind: 'unavailable' } | { kind: 'pass', via: 'cookie' | 'key', reader: string, setCookie: string | null }>) | null,
 *   accessTimeoutMs?: number, securityHeaders?: string, pageCache?: number | null,
 *   pages?: { format?: string, base?: string } }} options
 *   `access` is the app's answer (src/live/access/entry.ts), null when it couldn't be loaded: a
 *   private site then answers 503 on every checked path. `securityHeaders` is one of
 *   `SECURITY_HEADERS_MODES`. `pageCache` is the seconds a CDN may keep a prerendered page
 *   (`pageCacheSetting`), null for never; `pages` is how the build laid its pages out.
 */
export function createGate({ handler, clientIpSource, siteUrl, prelaunch, brandName, clientDir, redirects = [], log = (line) => console.error(line), visibility = 'public', access = null, accessTimeoutMs = ACCESS_TIMEOUT_MS, securityHeaders = 'on', pageCache = null, pages = {} }) {
	if (!SECURITY_HEADERS_MODES.includes(securityHeaders)) throw new Error(`createGate: securityHeaders must be one of ${SECURITY_HEADERS_MODES.join(', ')}.`);
	if (!VISIBILITIES.includes(visibility)) throw new Error(`createGate: visibility must be one of ${VISIBILITIES.join(', ')}.`);
	if (!CLIENT_IP_SOURCES.includes(clientIpSource)) throw new Error(`createGate: clientIpSource must be one of ${CLIENT_IP_SOURCES.join(', ')}.`);
	let warnedMissing = false;
	const site = parseSiteUrl(siteUrl);
	const badPassword = prelaunchProblem(prelaunch);
	if (badPassword) throw new Error(`createGate: ${badPassword}`);
	const password = parsePrelaunch(prelaunch) ? sha256(Buffer.from(trimPrelaunch(prelaunch), 'utf8')) : null;
	if (pageCache !== null && !(Number.isSafeInteger(pageCache) && pageCache >= 1)) throw new Error('createGate: pageCache must be a whole number of seconds, 1 or more, or null.');
	// The edge answers before the gate does, so a page it keeps is a page anyone can read: never
	// on a private site, and never while the pre-launch password is on.
	const cacheSeconds = visibility !== 'private' && !password ? pageCache : null;
	const attempts = passwordAttempts();
	const realm = `${cleanRealmName(brandName) || NEUTRAL_REALM_NAME} (not launched yet)`;

	const robotsIndexable = site ? `User-agent: *\nDisallow: /admin\nDisallow: /_caracms/\nSitemap: ${site.origin}/sitemap.xml\n` : '';
	const robotsClosed = 'User-agent: *\nDisallow: /\n';

	const isOwnHost = (req) => {
		if (!site) return false;
		const host = req.headers.host;
		return typeof host === 'string' && host.toLowerCase() === site.host;
	};
	// Only a public site is ever indexable; an unlisted or private one says noindex on every host.
	const isIndexableHost = (req) => visibility === 'public' && !!site && site.indexable && isOwnHost(req);

	/** The password a request sent, as bytes, or null when it sent none. */
	const sentPassword = (req) => {
		const header = req.headers.authorization;
		if (typeof header !== 'string') return null;
		const match = /^\s*basic\s+(\S+)\s*$/i.exec(header);
		return match ? Buffer.from(match[1], 'base64') : null;
	};
	// Hashing both sides first gives equal lengths, so the comparison is constant-time
	// whatever was sent.
	const isPassword = (sent) => timingSafeEqual(sha256(sent), password);
	const rightPassword = (req) => {
		const sent = sentPassword(req);
		return sent !== null && isPassword(sent);
	};

	const gate = (req, res) => {
		// 0. The visitor's IP, before anything can answer.
		const { ip, missing } = resolveClientIp(req, clientIpSource);
		setClientIp(req, ip);
		if (missing && !warnedMissing && !isHealthCheck(req)) {
			warnedMissing = true;
			log(`caracms start: a request came without ${headerName(clientIpSource)}, so its socket's address was used. If every request says so, CARACMS_CLIENT_IP_HEADER doesn't match the proxy in front. (Said once.)`);
		}

		// Who the gate let in is the gate's to say: any copy the request brought goes, on every site.
		setOwnHeader(req, READER_HEADER, null);

		const views = pathViews(req.url);
		const indexable = isIndexableHost(req);
		const guarded = isGuarded(views);

		// The headers every response carries unless the site sets its own. Set before anything
		// answers, so the gate's own answers have them too; what the site writes later replaces them.
		if (securityHeaders !== 'off') {
			const added = { ...SECURITY_HEADERS, ...(guarded ? EDITOR_FRAME_HEADERS : {}), ...(securityHeaders === 'on' && isHttps(req) ? HSTS_HEADER : {}) };
			for (const [name, value] of Object.entries(added)) res.setHeader(name, value);
			res[KEPT_HEADERS] = new Set(Object.keys(added).map((name) => name.toLowerCase()));
		}

		// 1. robots.txt, before the password.
		if (isRobotsTxt(views)) {
			const headers = { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=300' };
			if (!indexable) headers[ROBOTS_HEADER] = NOINDEX;
			if (req.method !== 'GET' && req.method !== 'HEAD') {
				res.writeHead(405, { ...headers, Allow: 'GET, HEAD' });
				res.end();
				return;
			}
			const body = indexable ? robotsIndexable : visibility === 'unlisted' && isOwnHost(req) ? ROBOTS_UNLISTED : robotsClosed;
			res.writeHead(200, { ...headers, 'Content-Length': Buffer.byteLength(body) });
			res.end(req.method === 'HEAD' ? undefined : body);
			return;
		}

		// 2. The password.
		// A visitor past the limit on wrong passwords isn't checked again until their window ends,
		// right or wrong, so the answers say nothing about a guess. One who sends none is still asked.
		const sent = password && !isPasswordExempt(views) ? sentPassword(req) : null;
		if (sent && attempts.over(ip)) {
			plain(res, 429, 'Too many wrong passwords from here. Try again in a few minutes.\n', {
				[ROBOTS_HEADER]: guarded ? NOINDEX_NOFOLLOW : NOINDEX,
				'Retry-After': String(Math.ceil(PRELAUNCH_ATTEMPTS.windowMs / 1000)),
			});
			return;
		}
		const passed = sent ? isPassword(sent) : false;
		if (sent && !passed) attempts.wrong(ip);
		if (password && !isPasswordExempt(views) && !passed) {
			const body = "This site isn't launched yet.\n";
			res.writeHead(401, {
				'WWW-Authenticate': `Basic realm="${realm}"`,
				[ROBOTS_HEADER]: guarded ? NOINDEX_NOFOLLOW : NOINDEX,
				'Content-Type': 'text/plain; charset=utf-8',
				'Content-Length': Buffer.byteLength(body),
				'Cache-Control': 'no-store',
			});
			res.end(req.method === 'HEAD' ? undefined : body);
			return;
		}

		// 2b. A private site: only signed-in readers and editors, or a reader's key.
		if (visibility === 'private' && !isPasswordExempt(views)) {
			checkPrivate(req, res, views, guarded);
			return;
		}

		// A path let through without the password (or a private site's pass) shows a visitor who has
		// neither only what is really there: the site's own 404 page carries its name and its menu.
		const unchecked = isPasswordExempt(views) && (visibility === 'private' || (password !== null && !rightPassword(req)));
		// What the password let through is for the people who have it: the request carried a
		// credential, and a shared cache may still keep a `public` answer to one.
		if (passed) keepPrivate(res, null);
		serve(req, res, views, guarded, indexable, unchecked);
	};

	const serve = (req, res, views, guarded, indexable, unchecked = false) => {
		// 3. The header, kept on whatever the adapter writes.
		const robots = guarded ? NOINDEX_NOFOLLOW : indexable ? null : NOINDEX;
		if (robots) holdHeader(res, ROBOTS_HEADER, robots);
		if (unchecked) bare404ForPage(res, req.method === 'HEAD');

		if (req.method === 'GET' || req.method === 'HEAD') {
			// 4. A page beside a folder of the same name, by its file.
			// (As sent, plus `.html`: the views are decoded, the request target mustn't be.)
			const file = guarded ? null : pageBesideFolder(clientDir, views);
			const raw = rawPathOf(req.url);
			const beside = file !== null && raw !== null;
			// A page beside a folder is a file too, but only a plainly written address is sure to be
			// answered from it: the handler refuses a dressed-up one and hands the request to the app.
			const page = beside ? views.clean && !hasDotSegment(file) : prerenderedPage(clientDir, views, pages);
			if (cacheSeconds !== null && !guarded && !unchecked && page) cachePage(res, cacheSeconds);
			if (beside) {
				req.url = raw + '.html' + req.url.slice(raw.length);
			} else if (!guarded && redirects.length) {
				// 5. A redirect, only where the site answers 404: a real page always wins.
				const to = raw === null ? null : redirectFor(redirects, raw);
				if (to) {
					const query = req.url.indexOf('?');
					redirectOn404(res, to + (query === -1 ? '' : req.url.slice(query)));
				}
			}
		}

		// 6. The adapter.
		try {
			const result = handler(req, res);
			if (result && typeof result.catch === 'function') result.catch((err) => fail(res, err));
		} catch (err) {
			fail(res, err);
		}
	};
	const plain = (res, status, body, headers = {}) => {
		res.writeHead(status, {
			[ROBOTS_HEADER]: NOINDEX,
			'Content-Type': 'text/plain; charset=utf-8',
			'Content-Length': Buffer.byteLength(body),
			'Cache-Control': 'no-store',
			...headers,
		});
		res.end(body);
	};

	const checkPrivate = (req, res, views, guarded) => {
		const key = keyInAddress(views);
		// The key in the address does what /mcp does and nothing else: a browser opening it gets no page and no key.
		if (key !== null && req.method !== 'POST') {
			plain(res, 405, '', { Allow: 'POST' });
			return;
		}
		const keysOn = !password;
		const question = {
			cookie: typeof req.headers.cookie === 'string' ? req.headers.cookie : null,
			authorization: keysOn && typeof req.headers.authorization === 'string' ? req.headers.authorization : null,
			key: keysOn ? key : null,
			keysOn,
		};
		let timer;
		const timeout = new Promise((resolve) => {
			timer = setTimeout(() => resolve({ kind: 'unavailable' }), accessTimeoutMs);
			timer.unref?.();
		});
		const asked = access ? Promise.resolve().then(() => access(question)) : Promise.resolve({ kind: 'unavailable' });
		Promise.race([asked, timeout])
			.catch((err) => {
				log(`caracms start: the private site's sign-in check failed: ${err instanceof Error ? err.message : String(err)}`);
				return { kind: 'unavailable' };
			})
			.then((answer) => {
				clearTimeout(timer);
				if (res.headersSent || res.destroyed) return;
				if (!answer || answer.kind === 'unavailable') {
					plain(res, 503, req.method === 'HEAD' ? '' : PRIVATE_UNAVAILABLE);
					return;
				}
				if (answer.kind !== 'pass' || typeof answer.reader !== 'string') {
					if (key === null && wantsPage(req)) {
						// Back to the address it asked for once signed in (the app checks `next`: src/live/auth/session.ts → cleanNext).
						const next = rawPathOf(req.url) === null ? '/' : req.url;
						res.writeHead(303, { Location: `/admin/login?next=${encodeURIComponent(next)}`, [ROBOTS_HEADER]: NOINDEX, 'Cache-Control': 'no-store', 'Content-Length': 0 });
						res.end();
					} else plain(res, 401, '');
					return;
				}
				// Only a signed-in browser is named to the app: a pass by key reads what the reader may
				// read, but is never "who is here", so the /mcp page can't hand a key a fresh key.
				if (answer.via !== 'key') setOwnHeader(req, READER_HEADER, answer.reader);
				// The key leaves the address before anything else sees it: the app, its routes and their logs get /mcp.
				if (key !== null) {
					const query = req.url.indexOf('?');
					req.url = '/mcp' + (query === -1 ? '' : req.url.slice(query));
				}
				keepPrivate(res, typeof answer.setCookie === 'string' ? answer.setCookie : null);
				serve(req, res, pathViews(req.url), guarded, false);
			});
	};

	return gate;
}

/**
 * Folds `writeHead`'s headers argument (an object, `[k, v]` pairs or a flat list) into the
 * response and takes it out of `rest`, so the head about to go out can be read and adjusted.
 */
function foldHeaders(res, rest) {
	const i = rest.findIndex((a) => a !== undefined && typeof a !== 'string');
	if (i === -1) return;
	const headers = rest[i];
	rest.splice(i, 1);
	const pairs = !Array.isArray(headers)
		? Object.entries(headers ?? {})
		: headers.length > 0 && Array.isArray(headers[0])
			? headers
			: headers.flatMap((v, j) => (j % 2 ? [] : [[v, headers[j + 1]]]));
	const seen = new Set();
	for (const [name, value] of pairs) {
		const lower = String(name).toLowerCase();
		if (seen.has(lower) && typeof res.appendHeader === 'function') res.appendHeader(name, value);
		else res.setHeader(name, value);
		seen.add(lower);
	}
}

/**
 * A prerendered page may be kept by the CDN in front for `seconds`: browsers still check
 * back on every visit (`max-age=0`), and the edge answers them. Only the page itself (200 as
 * HTML) and the 304 that answers a conditional request for it: a cache takes its stored
 * headers from a 304, so one without `s-maxage` would have the edge asking on every request
 * once its copy ran out. Left alone: a response that sets a cookie, one that already says
 * `private` or `no-store`, and one that names its own `s-maxage`.
 */
function cachePage(res, seconds) {
	const writeHead = res.writeHead;
	res.writeHead = function (status, ...rest) {
		if (!res.headersSent && (status === 200 || status === 304)) {
			foldHeaders(res, rest);
			const html = status === 304 || /^text\/html\b/i.test(String(res.getHeader('content-type') ?? ''));
			const cache = String(res.getHeader('cache-control') ?? '');
			if (html && res.getHeader('set-cookie') === undefined && !/\b(private|no-store|s-maxage)\b/i.test(cache)) {
				res.setHeader('Cache-Control', `public, max-age=0, s-maxage=${seconds}`);
			}
		}
		return writeHead.call(res, status, ...rest);
	};
}

/**
 * A private site's responses are for one person (and so is what the pre-launch password let
 * through): whatever the handler says, a shared cache never keeps one (`private`, revalidated each time, unless the handler already said
 * `private` or `no-store`: the files route's own private rule, the `/mcp` page's no-store).
 * `setCookie` (a renewed session) is added to whatever cookies the handler sets.
 */
function keepPrivate(res, setCookie) {
	const writeHead = res.writeHead;
	res.writeHead = function (status, ...rest) {
		if (!res.headersSent) {
			foldHeaders(res, rest);
			const cache = String(res.getHeader('cache-control') ?? '');
			if (!/\b(private|no-store)\b/i.test(cache)) res.setHeader('Cache-Control', 'private, no-cache');
			if (setCookie) {
				const current = res.getHeader('set-cookie');
				res.setHeader('Set-Cookie', [...(current === undefined ? [] : Array.isArray(current) ? current : [String(current)]), setCookie]);
			}
		}
		return writeHead.call(res, status, ...rest);
	};
}


/**
 * Answers in the handler's place if it answers 404 (and `when` agrees), however it writes it
 * (`writeHead`, or a status and an implicit head on the first write or end): the 404's own
 * headers and body are dropped and `answer` writes the response with the response's own
 * `writeHead` and `end`. The held robots header stays. `when` is given `writeHead`'s arguments
 * after the status (none for an implicit head).
 */
function on404(res, answer, when = () => true) {
	const writeHead = res.writeHead.bind(res);
	const write = res.write.bind(res);
	const end = res.end.bind(res);
	let replaced = false;
	const replace = () => {
		replaced = true;
		for (const name of res.getHeaderNames()) if (!res[KEPT_HEADERS]?.has(name)) res.removeHeader(name);
		answer(writeHead, end);
	};
	const callback = (args) => {
		const cb = args.find((a) => typeof a === 'function');
		if (cb) queueMicrotask(cb);
	};
	const is404 = () => !res.headersSent && res.statusCode === 404 && when([]);
	res.writeHead = (status, ...rest) => {
		if (replaced) return res;
		if (status === 404 && !res.headersSent && when(rest)) {
			replace();
			return res;
		}
		return writeHead(status, ...rest);
	};
	res.write = (...args) => {
		if (!replaced && is404()) replace();
		if (replaced) {
			callback(args);
			return true;
		}
		return write(...args);
	};
	res.end = (...args) => {
		if (!replaced && is404()) replace();
		if (replaced) {
			callback(args);
			return res;
		}
		return end(...args);
	};
}

/** Turns the response into a 301 to `location` if the handler answers 404. */
function redirectOn404(res, location) {
	on404(res, (writeHead, end) => {
		writeHead(301, { Location: location, 'Cache-Control': 'no-cache', 'Content-Length': 0 });
		end();
	});
}

/** The `Content-Type` a response is about to carry: from `writeHead`'s headers (an object or a flat list) when they name one, else the one set on it. */
function contentTypeOf(res, rest) {
	const headers = rest.find((a) => a !== undefined && typeof a !== 'string');
	if (Array.isArray(headers)) {
		const flat = headers.length && Array.isArray(headers[0]) ? headers.flat() : headers;
		for (let i = 0; i + 1 < flat.length; i += 2) if (String(flat[i]).toLowerCase() === 'content-type') return String(flat[i + 1]);
	} else if (headers && typeof headers === 'object') {
		for (const [key, value] of Object.entries(headers)) if (key.toLowerCase() === 'content-type') return String(value);
	}
	return String(res.getHeader('content-type') ?? '');
}

/**
 * Turns the site's own 404 page into a bare 404. Only a page (`text/html`): the editor's API
 * answers 404 with JSON of its own that the editor reads, and that is left as it is.
 */
function bare404ForPage(res, head) {
	const body = 'Not found.\n';
	on404(
		res,
		(writeHead, end) => {
			writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Content-Length': Buffer.byteLength(body), 'Cache-Control': 'no-store' });
			end(head ? undefined : body);
		},
		(rest) => /^text\/html\b/i.test(contentTypeOf(res, rest).trim()),
	);
}

function fail(res, err) {
	console.error('caracms start: the request failed:', err);
	if (!res.headersSent) {
		res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
		res.end('Internal server error');
	} else res.destroy();
}

/**
 * Sets a header and keeps it: whatever the handler sets, appends, removes or passes
 * to `writeHead` under that name is replaced by this value.
 */
function holdHeader(res, name, value) {
	const lower = name.toLowerCase();
	const isIt = (key) => typeof key === 'string' && key.toLowerCase() === lower;
	const setHeader = res.setHeader.bind(res);
	setHeader(name, value);

	res.setHeader = (key, v) => (isIt(key) ? setHeader(name, value) : setHeader(key, v));
	if (typeof res.appendHeader === 'function') {
		const appendHeader = res.appendHeader.bind(res);
		res.appendHeader = (key, v) => (isIt(key) ? setHeader(name, value) : appendHeader(key, v));
	}
	const removeHeader = res.removeHeader.bind(res);
	res.removeHeader = (key) => (isIt(key) ? undefined : removeHeader(key));

	const writeHead = res.writeHead.bind(res);
	res.writeHead = (status, ...rest) => {
		const i = rest.findIndex((a) => a !== undefined && typeof a !== 'string');
		if (i !== -1) rest[i] = withHeader(rest[i], name, value, isIt);
		if (!res.headersSent) setHeader(name, value);
		return writeHead(status, ...rest);
	};
}

/** A `writeHead` headers argument (object, `[k, v]` pairs or a flat list) with the held value. */
function withHeader(headers, name, value, isIt) {
	if (Array.isArray(headers)) {
		if (headers.length > 0 && Array.isArray(headers[0])) {
			return [...headers.filter(([k]) => !isIt(k)), [name, value]];
		}
		const out = [];
		for (let i = 0; i < headers.length; i += 2) if (!isIt(headers[i])) out.push(headers[i], headers[i + 1]);
		out.push(name, value);
		return out;
	}
	if (headers && typeof headers === 'object') {
		const out = {};
		for (const key of Object.keys(headers)) if (!isIt(key)) out[key] = headers[key];
		out[name] = value;
		return out;
	}
	return headers;
}
