// The connector in-process: a live editor on the in-memory GitHub and Redis with a fake
// clock, a stand-in for CaraCMS Cloud's key routes, and a small MCP client that calls the
// connector the way an AI tool does (JSON-RPC over POST, the key in Authorization).
import { deflateSync } from 'node:zlib';
import { createConnector, type Connector } from '../../src/connector/handler.ts';
import { connectorKeys, hashKey } from '../../src/connector/keys.ts';
import { compileAllowList, matchesAllowList } from '../../src/live/auth/allow.ts';
import { MemoryBackend } from '../../src/live/backend.ts';
import { createLiveEditor, type LiveEditor } from '../../src/live/editor.ts';
import { Tracker } from '../../src/live/github.ts';
import type { LiveSettings } from '../../src/live/mode.ts';
import { memoryRedis, type MemoryRedis } from '../../src/live/redis.ts';
import { createLiveRuntime, siteFiles } from '../../src/live/runtime.ts';
import { DEFAULT_TIMINGS } from '../../src/live/timings.ts';
import { group, list, media, number, richText, select, text, type SiteConfig } from '../../src/config.ts';
import { makeCreateSite, type CreateSite } from './create-site.ts';
import { makeMoveSiteConfig, MOVE_FILES } from './move-site.ts';

export const ORIGIN = 'https://site.test';
export const CLOUD = 'https://cloud.test';
export const SITE_KEY = `cck_${'a'.repeat(43)}`;

export const liveSettings: LiveSettings = {
	github: { kind: 'memory' },
	redisUrl: null,
	secret: 's'.repeat(32),
	allow: [],
	webhookSecret: null,
	railway: null,
	backup: null,
	runningCommit: null,
	timings: { ...DEFAULT_TIMINGS },
	production: false,
};

/** CaraCMS Cloud's four key routes, by the contract, for one site. */
export class FakeKeyCloud {
	rows: { id: string; email: string; label: string; hash: string; lastFour: string; madeAt: number; lastUsedAt: number | null; endedAt: number | null }[] = [];
	calls: { path: string; body: Record<string, unknown> }[] = [];
	/** `down`: no answer. A refusal: the site's own key refused at the front door. */
	state: 'up' | 'down' | { error: string; message: string; status: number } = 'up';
	private n = 0;
	now: () => number;
	constructor(now: () => number) {
		this.now = now;
	}
	/** A key as the cloud makes one, without a call from the site. */
	issue(email: string, label = 'test'): string {
		const key = `cek_${String(++this.n).padStart(3, '0')}${'k'.repeat(40)}`;
		this.rows.unshift({ id: `key${this.n}`, email: email.toLowerCase(), label, hash: hashKey(key), lastFour: key.slice(-4), madeAt: this.now(), lastUsedAt: null, endedAt: null });
		return key;
	}
	fetch: typeof fetch = async (input, init) => {
		const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
		if (url.origin !== CLOUD) throw new Error(`unexpected fetch to ${url.origin}`);
		if (this.state === 'down') throw new TypeError('fetch failed');
		if (this.state !== 'up') return Response.json({ error: this.state.error, message: this.state.message }, { status: this.state.status });
		const headers = new Headers(init?.headers);
		if (headers.get('authorization') !== `Bearer ${SITE_KEY}`) return Response.json({ error: 'unknown_key', message: 'That key is not known.' }, { status: 401 });
		const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
		this.calls.push({ path: url.pathname, body });
		const view = (r: (typeof this.rows)[number]) => ({ id: r.id, label: r.label, lastFour: r.lastFour, madeAt: r.madeAt, lastUsedAt: r.lastUsedAt, endedAt: r.endedAt });
		switch (url.pathname) {
			case '/v1/connector/keys/make': {
				const label = String(body.label ?? '');
				if (!label || label.length > 40) return Response.json({ error: 'bad_label', message: 'A label is 1 to 40 characters.' }, { status: 400 });
				const key = this.issue(String(body.email), label);
				const row = this.rows[0]!;
				return Response.json({ id: row.id, key, lastFour: row.lastFour, madeAt: row.madeAt });
			}
			case '/v1/connector/keys/check': {
				const row = this.rows.find((r) => r.hash === body.hash);
				if (!row) return Response.json({ ok: false, reason: 'unknown' });
				if (row.endedAt !== null) return Response.json({ ok: false, reason: 'ended' });
				row.lastUsedAt = this.now();
				return Response.json({ ok: true, id: row.id, email: row.email });
			}
			case '/v1/connector/keys/list':
				return Response.json({ keys: this.rows.filter((r) => r.email === String(body.email).toLowerCase()).map(view) });
			case '/v1/connector/keys/end': {
				const row = this.rows.find((r) => r.id === body.id && r.email === String(body.email).toLowerCase());
				if (!row) return Response.json({ error: 'not_found', message: 'There is no such key.' }, { status: 404 });
				row.endedAt ??= this.now();
				return Response.json({ ok: true, endedAt: row.endedAt });
			}
		}
		return Response.json({ error: 'not_found', message: 'No such route.' }, { status: 404 });
	};
}

export interface ConnectorWorld {
	clock: { t: number };
	backend: MemoryBackend;
	redis: MemoryRedis;
	ed: LiveEditor;
	cloud: FakeKeyCloud;
	connector: Connector;
	/** CARACMS_ALLOW's entries, changeable mid-test. */
	allow: string[];
	lines: string[];
	/** The address the next calls come from. */
	ip: { value: string | null };
	/** The commit the running server says it is (null: no deploy to watch, so a publish counts as live). */
	running: { value: string | null };
	/** A second server on the same GitHub, Redis and cloud, as during a deploy: its own memory of keys and its own limits. */
	another(): Connector;
}

export async function connectorWorld(s: CreateSite, options: { selfHosted?: boolean; allow?: string[]; mediaFetch?: typeof fetch; timings?: Partial<LiveSettings['timings']> } = {}): Promise<ConnectorWorld> {
	const clock = { t: Date.parse('2026-12-13T10:00:00Z') };
	const running = { value: null as string | null };
	const now = () => clock.t;
	const backend = new MemoryBackend(new Tracker(now), { now });
	const redis = memoryRedis({ now });
	backend.seed([...(await siteFiles(s.site)), { path: 'starter/src/Page.astro', contents: 'page\n' }]);
	const rt = await createLiveRuntime({ site: s.site, settings: { ...liveSettings, timings: { ...liveSettings.timings, ...options.timings } }, backend, redis, now, log: () => {}, runningCommit: () => running.value });
	const ed = await createLiveEditor(rt, { log: () => {}, sleep: async () => {}, schedule: () => () => {} });
	const cloud = new FakeKeyCloud(now);
	const allow = options.allow ?? ['aoife@example.com', 'ciaran@example.com', '@agency.example.org'];
	const lines: string[] = [];
	const ip = { value: '203.0.113.5' as string | null };
	const warned = new Set<string>();
	const build = (): Connector =>
		createConnector({
			site: s.site,
			live: ed,
			auth: { siteOrigin: ORIGIN, whitelist: { allows: (email) => typeof email === 'string' && matchesAllowList(email, compileAllowList(allow, 'test', () => {}, warned)), reads: () => false } },
			keys: options.selfHosted ? null : connectorKeys({ key: SITE_KEY, url: CLOUD, fetch: cloud.fetch }, { memoryMs: 60_000, now }),
			clientIp: () => ip.value,
			siteName: () => 'The site',
			media: { env: { CARACMS_MEDIA: 'memory' }, production: false, ...(options.mediaFetch ? { fetch: options.mediaFetch } : {}) },
			log: (line) => lines.push(line),
			now,
			sleep: async () => {},
		});
	const connector = build();
	return { clock, backend, redis, ed, cloud, connector, allow, lines, ip, running, another: build };
}

let rpcId = 0;
/** One JSON-RPC call to the connector. `key: null` sends no header. */
export async function rpc(w: ConnectorWorld, key: string | null, method: string, params: Record<string, unknown> = {}, headers: Record<string, string> = {}): Promise<{ status: number; body: any; response: Response }> {
	const response = await w.connector.mcp(
		new Request(`${ORIGIN}/_caracms/mcp`, {
			method: 'POST',
			headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(key === null ? {} : { authorization: `Bearer ${key}` }), ...headers },
			body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method, params }),
		}),
	);
	const text = await response.text();
	let body: any = null;
	if ((response.headers.get('content-type') ?? '').includes('text/event-stream')) {
		const data = text.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim());
		body = data.length ? JSON.parse(data[data.length - 1]!) : null;
	} else {
		try {
			body = JSON.parse(text);
		} catch {
			body = text;
		}
	}
	return { status: response.status, body, response };
}

/** Call a tool; answers its structured content (or its text, parsed when it's JSON) and whether it was an error. */
export async function tool(w: ConnectorWorld, key: string, name: string, args: Record<string, unknown> = {}): Promise<{ error: boolean; value: any; text: string; content: any[] }> {
	const { status, body } = await rpc(w, key, 'tools/call', { name, arguments: args });
	if (status !== 200 || !body?.result) throw new Error(`tools/call ${name} answered ${status}: ${JSON.stringify(body)}`);
	const result = body.result;
	const text = (result.content ?? []).filter((c: any) => c.type === 'text').map((c: any) => c.text).join('\n');
	let value = result.structuredContent ?? null;
	if (value === null) {
		try {
			value = JSON.parse(text);
		} catch {
			value = null;
		}
	}
	return { error: result.isError === true, value, text, content: result.content ?? [] };
}

/**
 * The move site with a `card` block holding one of each kind of field a change can be
 * refused for (a number with a range, a select, rich text with no links, an image, a group
 * and a list of rows), and a page of that block already in the form saving writes, so a
 * change that touches one field can be compared byte for byte with the file before it.
 */
export const CARD_BLOCK = {
	component: 'Block.astro',
	fields: {
		n: number({ min: 0, max: 10 }),
		mood: select({ options: ['calm', 'busy'] }),
		story: richText({ links: false }),
		photo: media({ only: 'image' }),
		place: group({ city: text(), street: text() }),
		team: list({ name: text(), role: text() }),
	},
};
export const CARD_PAGE = `${JSON.stringify(
	{
		title: 'Card',
		blocks: [
			{ type: 'card', n: 3, mood: 'calm', place: { city: 'Old town', street: 'Main Street' }, team: [{ name: 'Aoife', role: 'Owner' }, { name: 'Ciaran', role: 'Cook' }] },
			{ type: 'text', heading: 'Second', body: 'Plain words.' },
		],
	},
	null,
	2,
)}\n`;

export function makeCardSite(extraFiles: Record<string, string> = {}): CreateSite {
	return makeCreateSite({
		repoPath: 'starter',
		link: false,
		extend: (c) => {
			const moved = makeMoveSiteConfig(c);
			return { ...moved, blocks: { ...moved.blocks, card: CARD_BLOCK } } as SiteConfig;
		},
		files: { ...MOVE_FILES, 'content/pages/card.json': CARD_PAGE, ...extraFiles },
	});
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
	let c = n;
	for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
	return c >>> 0;
});
const crc32 = (bytes: Uint8Array): number => {
	let c = 0xffffffff;
	for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff]! ^ (c >>> 8);
	return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type: string, data: Uint8Array): Buffer => {
	const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
	const out = Buffer.alloc(12 + data.length);
	out.writeUInt32BE(data.length, 0);
	body.copy(out, 4);
	out.writeUInt32BE(crc32(body), 8 + data.length);
	return out;
};

/**
 * A small real PNG, solid colour, so a test can make as many different pictures as it
 * needs. `declared`: the size the header claims, for a picture that is far too big (the
 * header only; no pixels follow).
 */
export function pngOf(width: number, height: number, [r, g, b]: [number, number, number], declared?: { w: number; h: number }): Buffer {
	const header = Buffer.alloc(13);
	header.writeUInt32BE(declared?.w ?? width, 0);
	header.writeUInt32BE(declared?.h ?? height, 4);
	header.set([8, 2, 0, 0, 0], 8);
	const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: width }, () => [r, g, b]).flat())]);
	const raw = Buffer.concat(Array.from({ length: height }, () => row));
	return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
