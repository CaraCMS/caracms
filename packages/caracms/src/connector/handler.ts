/**
 * The connector's three doors, as `Request` in, `Response` out (the routes in
 * ../editor/routes/ wire them to Astro):
 *
 * - **`POST /_caracms/mcp`**: MCP over HTTP, stateless, for an AI tool holding a connector
 *   key in `Authorization: Bearer`. **It honours nothing but that header.** No cookie is
 *   read, so a page in someone's browser can't ride their session; nothing else in the
 *   request names a person. Who is calling comes from CaraCMS Cloud's answer about the
 *   key, and then the site's own editor lists, checked on every call: taking someone off
 *   the site's editors ends their key here at once.
 * - **`/_caracms/mcp/upload/<token>`**: the upload link (upload-link.ts).
 * - **`/_caracms/connector`**: the setup page's own API, for a signed-in editor: their keys
 *   on this site, make one, end one. Behind the sign-in guard like the rest of the editor.
 *
 * What a call to the connector gets before any tool runs:
 *
 * | Case | Answer |
 * |---|---|
 * | No header, a value not shaped like a connector key, a key the cloud doesn't know or has ended, an address not on the site's editor lists | 401, a JSON sentence |
 * | Ten refused keys from one address in ten minutes, or over 300 calls a minute from one | 429 with `Retry-After` |
 * | The cloud unreachable, or refusing the site's own key | 503, a sentence |
 * | A self-hosted site, or local mode | 404 |
 * | Anything but `POST` | 405 |
 */
import { createMcpHandler } from '@modelcontextprotocol/server';
import type { ResolvedSite } from '../config.ts';
import { readCapped, readCappedText } from '../body.ts';
import { images as imagesSide, type MediaContext } from '../editor/server/media/handler.ts';
import { entryOf, mediaUses } from '../editor/server/media/library.ts';
import { sniffImage } from '../editor/server/media/sniff.ts';
import { storeUpload, tooLargeMessage, uploadName, UploadRefused } from '../editor/server/media/upload.ts';
import { MEDIA_MAX_BYTES, MEDIA_NAME_HEADER, type ConnectorSetupResponse } from '../editor/types.ts';
import type { Auth } from '../live/auth/auth.ts';
import { bearerOf } from '../live/auth/keys.ts';
import { isCloudRefusal } from '../live/cloud.ts';
import type { LiveEditor } from '../live/editor.ts';
import type { Person } from '../live/messages.ts';
import { CONNECTOR_KEY_SHAPE, cloudSentence, withoutConnectorKeys, type ConnectorKeys } from './keys.ts';
import { connectorServer, type ToolsContext } from './tools.ts';
import { dropPage, LINK_BUSY, LINK_ENDED, tokenFromPath, uploadLinks, type UploadLinks } from './upload-link.ts';

export const CONNECTOR_PATH = '/_caracms/mcp';
export const CALLS_A_MINUTE = 300;
export const REFUSED_KEYS = { max: 10, windowMs: 10 * 60_000 } as const;

export const NO_KEY_MESSAGE = 'This connector needs a connector key, sent as "Authorization: Bearer <key>". Make one in the site\'s editor, under Connect Claude.';
export const BAD_KEY_MESSAGE = "That connector key isn't one this site takes: it may have been ended, or made for another site. Make a new one in the site's editor, under Connect Claude.";
export const NOT_AN_EDITOR_MESSAGE = "This key's person can no longer sign in to this site's editor, so the key doesn't work here.";
export const TOO_MANY_KEYS_MESSAGE = 'Too many keys from this address were refused. Try again later.';
export const SELF_HOSTED_MESSAGE = 'The connector needs CaraCMS Cloud, which keeps its keys. This site looks after its own services, so it has no connector: its developer can use Claude Code in the site\'s repo instead.';
export const BACKUP_MESSAGE = 'You\'re signed in with the backup account, which is shared, so it gets no key. Sign in with your own address to make one.';

export interface ConnectorDeps {
	site: ResolvedSite;
	live: LiveEditor;
	auth: Pick<Auth, 'whitelist' | 'siteOrigin'>;
	/** Null on a self-hosted site: no connector, and the setup page says why. */
	keys: ConnectorKeys | null;
	/** The caller's address, or null when it isn't known (everyone shares one bucket). */
	clientIp: (request: Request) => string | null;
	siteName: () => string;
	media?: Pick<MediaContext, 'env' | 'production' | 'fetch'>;
	log?: (line: string) => void;
	now?: () => number;
	sleep?: (ms: number) => Promise<void>;
}

const HEADERS = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' };
const json = (status: number, body: unknown, more: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { ...HEADERS, ...more } });

/** A fixed window per key from its first hit: `hit` counts one and says whether it's over. */
function windows(max: number, windowMs: number, now: () => number) {
	const seen = new Map<string, { start: number; count: number }>();
	let pruned = now();
	const current = (key: string) => {
		const t = now();
		if (t - pruned >= windowMs) {
			for (const [k, w] of seen) if (t - w.start >= windowMs) seen.delete(k);
			pruned = t;
		}
		const w = seen.get(key);
		return w && t - w.start < windowMs ? w : null;
	};
	const retryAfter = (w: { start: number }) => Math.max(1, Math.ceil((w.start + windowMs - now()) / 1000));
	return {
		/** Seconds until the window ends when the key is already over; null otherwise. Counts nothing. */
		over(key: string): number | null {
			const w = current(key);
			return w && w.count >= max ? retryAfter(w) : null;
		},
		hit(key: string): number | null {
			let w = current(key);
			if (!w) seen.set(key, (w = { start: now(), count: 0 }));
			w.count++;
			return w.count > max ? retryAfter(w) : null;
		},
	};
}

export interface Connector {
	/** `/_caracms/mcp`. */
	mcp(request: Request): Promise<Response>;
	/** `/_caracms/mcp/upload/<token>`. */
	upload(request: Request): Promise<Response>;
	/** `/_caracms/connector`, for the signed-in person. */
	setup(request: Request, person: Person | null): Promise<Response>;
	readonly uploads: UploadLinks;
}

export function createConnector(deps: ConnectorDeps): Connector {
	const { site, live, auth, keys } = deps;
	const now = deps.now ?? Date.now;
	const write = deps.log ?? ((line: string) => console.log(line));
	const log = (line: string) => write(withoutConnectorKeys(line));
	const calls = windows(CALLS_A_MINUTE, 60_000, now);
	const refused = windows(REFUSED_KEYS.max, REFUSED_KEYS.windowMs, now);
	const uploads = uploadLinks(live.runtime.redis, now);
	const originOf = (request: Request) => (auth.siteOrigin ?? new URL(request.url).origin).replace(/\/+$/, '');
	const tooMany = (retryAfter: number, message: string) => json(429, { error: message }, { 'Retry-After': String(retryAfter) });

	const mcp = async (request: Request): Promise<Response> => {
		if (!keys) return json(404, { error: SELF_HOSTED_MESSAGE });
		if (request.method !== 'POST') return json(405, { error: 'This is an MCP server: it takes POST.' }, { Allow: 'POST' });
		const ip = deps.clientIp(request) ?? 'shared';
		const blocked = refused.over(ip);
		if (blocked !== null) return tooMany(blocked, TOO_MANY_KEYS_MESSAGE);
		const busy = calls.hit(ip);
		if (busy !== null) return tooMany(busy, 'Too many calls from this address. Try again in a minute.');

		const key = bearerOf(request.headers.get('authorization'));
		if (key === null) return json(401, { error: NO_KEY_MESSAGE });
		const refuse = () => {
			refused.hit(ip);
			return json(401, { error: BAD_KEY_MESSAGE });
		};
		// A reader's key, the site's own key, anything else: refused here, with no call to the cloud.
		if (!CONNECTOR_KEY_SHAPE.test(key)) return refuse();
		const answer = await keys.check(key);
		if (answer.kind === 'unavailable') return json(503, { error: answer.message }, { 'Retry-After': '30' });
		if (answer.kind === 'refused') return refuse();
		// The cloud says whose key it is; whether they may edit this site is the site's to say, now.
		if (!auth.whitelist.allows(answer.email)) return json(401, { error: NOT_AN_EDITOR_MESSAGE });

		const ctx: ToolsContext = { site, live, origin: originOf(request), siteName: deps.siteName, uploads, log, ...(deps.media ? { media: deps.media } : {}), ...(deps.sleep ? { sleep: deps.sleep } : {}) };
		const caller = { person: { email: answer.email }, keyId: answer.id };
		const handler = createMcpHandler(async () => connectorServer(ctx, caller), {
			onerror: (error) => log(`[connector] error ${JSON.stringify(String(error instanceof Error ? error.message : error).slice(0, 200))}`),
		});
		return handler.fetch(request);
	};

	const ended = (asPage: boolean) =>
		asPage
			? new Response(`<!doctype html><meta charset="utf-8"><meta name="robots" content="noindex"><title>This link has ended</title><body style="font:16px/1.5 system-ui,sans-serif;max-width:640px;margin:40px auto;padding:0 20px"><h1 style="font-size:24px">This link has ended</h1><p>${LINK_ENDED}</p>`, {
					status: 410,
					headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' },
				})
			: json(410, { error: LINK_ENDED });

	const upload = async (request: Request): Promise<Response> => {
		if (!keys) return json(404, { error: SELF_HOSTED_MESSAGE });
		const token = tokenFromPath(new URL(request.url).pathname);
		if (request.method === 'GET') {
			const link = token ? await uploads.read(token) : null;
			if (!link || link.left <= 0 || !auth.whitelist.allows(link.email)) return ended(true);
			return new Response(dropPage(deps.siteName(), link.left, link.expiresAt, MEDIA_NAME_HEADER), {
				headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex', 'Referrer-Policy': 'no-referrer' },
			});
		}
		if (request.method !== 'POST') return json(405, { error: 'This link takes a file with POST.' }, { Allow: 'GET, POST' });
		if (!token) return ended(false);
		const place = await uploads.enter(token);
		if (place === 'ended') return ended(false);
		if (place === 'busy') return json(429, { error: LINK_BUSY }, { 'Retry-After': '2' });
		let kept = false;
		try {
			if (!auth.whitelist.allows(place.email)) return ended(false);
			const side = imagesSide({ site, store: live.store, mode: 'live', person: { email: place.email }, ...(deps.media ?? {}) });
			if (side instanceof Response) return side;
			const body = await readCapped(request, MEDIA_MAX_BYTES);
			if (!body.ok) return json(413, { error: tooLargeMessage(body.size), code: 'too-large' });
			// The upload route also takes PDFs and Office files; this link takes pictures only.
			if (!sniffImage(body.bytes).ok) return json(415, { error: 'This link takes images only (JPEG, PNG, WebP, AVIF, HEIC, GIF or SVG).', code: 'not-an-image' });
			const stored = await storeUpload(side.library.bucket, { bytes: body.bytes, name: uploadName(request), by: place.email }, { head: (key) => side.library.metaOf(key) });
			if (stored.created) side.library.added(stored.key, stored.meta);
			kept = true;
			log(`[connector] ${place.email} upload_link took ${JSON.stringify(stored.key)}`);
			return json(stored.created ? 201 : 200, entryOf(side.signing, stored.key, stored.meta, await mediaUses(live.store, site)));
		} catch (error) {
			if (error instanceof UploadRefused) return json(error.status, { error: error.message, code: error.code });
			if (isCloudRefusal(error)) return json(502, { error: error.message });
			log(`[connector] upload failed: ${error instanceof Error ? error.message : String(error)}`);
			return json(502, { error: "The file couldn't be stored. Try it again." });
		} finally {
			await place.done(kept).catch(() => {});
		}
	};

	const setup = async (request: Request, person: Person | null): Promise<Response> => {
		if (!person) return json(401, { error: 'signed-out', code: 'signed-out' });
		const address = `${originOf(request)}${CONNECTOR_PATH}`;
		const base = { address, site: deps.siteName(), you: person.email };
		if (!keys) return json(200, { ...base, state: 'self-hosted', message: SELF_HOSTED_MESSAGE, keys: [] } satisfies ConnectorSetupResponse);
		if (/@backup\.invalid$/i.test(person.email)) return json(200, { ...base, state: 'backup', message: BACKUP_MESSAGE, keys: [] } satisfies ConnectorSetupResponse);
		const email = person.email.toLowerCase();
		const unavailable = (error: unknown) => {
			if (!isCloudRefusal(error)) log(`[connector] setup failed: ${error instanceof Error ? error.message : String(error)}`);
			// A refusal the cloud answered with its own sentence (the team is switched off) is shown as it came; the page
			// would otherwise blame the cloud for not answering. The site's own key refused is the developer's to fix, and
			// says nothing a person here can act on, so it reads as the cloud not being reached.
			const reason = cloudSentence(error);
			const badRequest = isCloudRefusal(error) && ['bad_label', 'not_found'].includes(error.error);
			const message = reason ?? (badRequest && isCloudRefusal(error) ? error.message : "CaraCMS Cloud couldn't be reached, so keys can't be made or listed right now. Try again in a minute.");
			return { message, reason, status: badRequest ? 400 : 503 };
		};
		try {
			if (request.method === 'GET') return json(200, { ...base, state: 'ready', keys: await keys.list(email) } satisfies ConnectorSetupResponse);
			if (request.method !== 'POST') return json(405, { error: 'This route takes GET or POST.' }, { Allow: 'GET, POST' });
			const raw = await readCappedText(request, 4096);
			let body: Record<string, unknown> = {};
			try {
				body = JSON.parse(raw || '{}') as Record<string, unknown>;
			} catch {
				return json(400, { error: 'Send a JSON object.' });
			}
			if (body.action === 'make') {
				const label = typeof body.label === 'string' ? body.label.trim() : '';
				if (!label || label.length > 40) return json(400, { error: 'Give the key a label of 1 to 40 characters, so you can tell it from your others.', code: 'bad-label' });
				const made = await keys.make(email, label);
				log(`[connector] ${email} made a key (${made.id})`);
				// The key is shown once, now: a list that fails after it was made must not lose it, so it stands alone as the list.
				const listed = await keys.list(email).catch((error: unknown) => {
					log(`[connector] listing keys after making one failed: ${error instanceof Error ? error.message : String(error)}`);
					return [{ id: made.id, label, lastFour: made.lastFour, madeAt: made.madeAt, lastUsedAt: null, endedAt: null }];
				});
				return json(200, { ...base, state: 'ready', made: { id: made.id, key: made.key, label }, keys: listed } satisfies ConnectorSetupResponse);
			}
			if (body.action === 'end' && typeof body.id === 'string') {
				await keys.end(body.id, email);
				log(`[connector] ${email} ended a key (${body.id})`);
				return json(200, { ...base, state: 'ready', keys: await keys.list(email) } satisfies ConnectorSetupResponse);
			}
			return json(400, { error: 'action must be "make" (with a label) or "end" (with an id).' });
		} catch (error) {
			const { message, reason, status } = unavailable(error);
			if (request.method === 'GET') return json(200, { ...base, state: 'unavailable', message, ...(reason ? { reason } : {}), keys: [] } satisfies ConnectorSetupResponse);
			return json(status, { error: message, code: 'unavailable' });
		}
	};

	return { mcp, upload, setup, uploads };
}
