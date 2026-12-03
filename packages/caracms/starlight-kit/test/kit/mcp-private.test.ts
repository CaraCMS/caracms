/**
 * `/mcp` on a private site: who the setup page is for (access.ts, with stand-ins for
 * `caracms/visibility`'s functions), what each person sees, and that no `[mcp]` line holds a key.
 * The page on a public or unlisted site, and under `astro dev`, is mcp-handler's.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pageAccess, type AccessDeps, type PageAccess, type Reader } from '../../src/starlight-kit/mcp/access.ts';
import { configSnippet } from '../../src/starlight-kit/mcp/browser-page.ts';
import { mcpHandler, withoutKeys } from '../../src/starlight-kit/mcp/handler.ts';
import type { McpSite } from '../../src/starlight-kit/mcp/pages.ts';

const site: McpSite = {
	name: 'Example Docs',
	description: 'Guides for the product.',
	pages: [
		{ id: '/', title: 'Example Docs', markdown: '# Example Docs\n\nWelcome.\n' },
		{ id: '/guides/scheduling', title: 'Scheduling', markdown: '# Scheduling\n\nPick a time.\n' },
	],
};

const KEY = 'crk1_eyJlIjoicmVhZGVyQGV4YW1wbGUuY29tIn0.c2lnbmF0dXJlLWhlcmU';
const ENDPOINT = 'https://docs.example.com/mcp';

const page = () => new Request('https://docs.example.com/mcp', { headers: { accept: 'text/html,application/xhtml+xml,*/*;q=0.8' } });

/** The handler with `access` answering as given. */
const handlerWith = (access: PageAccess | null, log: (line: string) => void = () => {}) =>
	mcpHandler({ site: async () => site, siteUrl: 'https://docs.example.com', dev: true, log, ...(access ? { access: async () => access } : {}) });

const open = async (access: PageAccess | null) => {
	const response = await handlerWith(access)(page());
	return { response, html: await response.text() };
};

// --- Who the page is for ---

const deps = (reader: Reader | null, over: Partial<AccessDeps> = {}): AccessDeps & { asked: string[] } => {
	const asked: string[] = [];
	return {
		asked,
		readerOf: () => reader,
		keysOff: () => false,
		readerKey: async (email) => (asked.push(email), KEY),
		...over,
	};
};

test('nobody let in by the gate (public, unlisted, astro dev): the open page, and no key is made', async () => {
	const d = deps(null);
	assert.deepEqual(await pageAccess(page(), d), { kind: 'open' });
	assert.deepEqual(d.asked, []);
});

test('a signed-in person gets a key made for their own address', async () => {
	const d = deps({ kind: 'person', email: 'reader@example.com' });
	assert.deepEqual(await pageAccess(page(), d), { kind: 'key', key: KEY });
	assert.deepEqual(d.asked, ['reader@example.com']);
});

test('the backup account gets no key, and none is made', async () => {
	const d = deps({ kind: 'backup' });
	assert.deepEqual(await pageAccess(page(), d), { kind: 'backup' });
	assert.deepEqual(d.asked, []);
});

test('with the pre-launch password on, keys are off for everyone, the backup account included', async () => {
	for (const reader of [{ kind: 'person', email: 'reader@example.com' }, { kind: 'backup' }] as Reader[]) {
		const d = deps(reader, { keysOff: () => true });
		assert.deepEqual(await pageAccess(page(), d), { kind: 'keys-off' });
		assert.deepEqual(d.asked, []);
	}
});

test("a key that couldn't be made is said so, not shown as empty", async () => {
	assert.deepEqual(await pageAccess(page(), deps({ kind: 'person', email: 'reader@example.com' }, { readerKey: async () => null })), { kind: 'no-key' });
});

// --- What each person sees ---

test('the open page is the same with access left out and with access open, and has no cache rule of its own', async () => {
	const without = await open(null);
	const withOpen = await open({ kind: 'open' });
	assert.equal(without.html, withOpen.html);
	assert.equal(withOpen.response.headers.get('cache-control'), null);
	assert.ok(withOpen.html.includes("there's nothing to sign in to"));
	assert.ok(withOpen.html.includes('modal=add-custom-connector'));
	assert.ok(!withOpen.html.includes('crk1_'));
});

test('a signed-in person sees their key, the address, the Claude steps with the header, the config snippet and their own ChatGPT address', async () => {
	const { response, html } = await open({ kind: 'key', key: KEY });
	assert.equal(response.status, 200);
	assert.equal(response.headers.get('cache-control'), 'no-store');
	assert.match(response.headers.get('content-type')!, /^text\/html/);
	assert.equal(response.headers.get('x-robots-tag'), 'noindex');
	// The line about the key.
	assert.match(html, /Example Docs is private\. The key below is yours: it lets an AI tool read the help as you, and it stops working when your access does\./);
	// The address and the key, each with a Copy button.
	assert.ok(html.includes(`<code>${ENDPOINT}</code><button type="button" class="quiet" data-copy="${ENDPOINT}">Copy</button>`));
	assert.ok(html.includes(`<code>${KEY}</code><button type="button" class="quiet" data-copy="${KEY}">Copy</button>`));
	// Claude: a custom connector with the Authorization header, ready to copy.
	const claude = /<section id="claude">([\s\S]*?)<\/section>/.exec(html)![1]!;
	assert.match(claude, /Request headers/);
	assert.match(claude, /<strong>Authorization<\/strong>/);
	assert.ok(claude.includes(`data-copy="Bearer ${KEY}"`));
	// The config snippet, with the address and the header filled in.
	const config = /<section id="config">([\s\S]*?)<\/section>/.exec(html)![1]!;
	assert.match(config, /Claude Code/);
	assert.match(config, /Cursor/);
	const snippet = JSON.parse(configSnippet('Example Docs', ENDPOINT, KEY));
	assert.deepEqual(snippet, { mcpServers: { 'example-docs': { type: 'http', url: ENDPOINT, headers: { Authorization: `Bearer ${KEY}` } } } });
	assert.ok(config.includes(configSnippet('Example Docs', ENDPOINT, KEY).replace(/"/g, '&quot;')), 'the snippet is on the page');
	// ChatGPT: the personal address, No authentication, and not to share it.
	const chatgpt = /<section id="chatgpt">([\s\S]*?)<\/section>/.exec(html)![1]!;
	assert.ok(chatgpt.includes(`data-copy="${ENDPOINT}/${KEY}"`));
	assert.match(chatgpt, /No authentication/);
	assert.match(chatgpt, /don't share it/);
	// Not shown: the line for public help, and the one-click install links.
	assert.ok(!html.includes('nothing to sign in to'));
	assert.ok(!html.includes('modal=add-custom-connector'));
	assert.ok(!html.includes('Connect to Claude'));
});

test('two visits are two keys: the page shows whichever key it was given', async () => {
	const other = `${KEY}x`;
	const { html } = await open({ kind: 'key', key: other });
	assert.ok(html.includes(`<code>${other}</code>`));
});

test('the backup account sees no key and why, with a way to sign out', async () => {
	const { response, html } = await open({ kind: 'backup' });
	assert.equal(response.headers.get('cache-control'), 'no-store');
	assert.match(html, /backup account, which is shared, so it gets no key\. Sign in with your own address to get one\./);
	assert.match(html, /<form method="post" action="\/admin\/login\/signout">/);
	assert.ok(!html.includes('crk1_'));
	assert.ok(!html.includes('modal=add-custom-connector'));
	assert.ok(!html.includes('nothing to sign in to'));
});

test("with keys off the page says so and shows no key or connect links", async () => {
	const { response, html } = await open({ kind: 'keys-off' });
	assert.equal(response.headers.get('cache-control'), 'no-store');
	assert.match(html, /keys are off while the site's pre-launch password is on/);
	assert.ok(!html.includes('crk1_'));
	assert.ok(!html.includes('modal=add-custom-connector'));
});

test("a key that couldn't be made: the page says to reload, and shows no key", async () => {
	const { html } = await open({ kind: 'no-key' });
	assert.match(html, /a key couldn't be made just now/);
	assert.ok(!html.includes('modal=add-custom-connector'));
});

test('POST is served whatever the access, with no sign-in of its own, and the page access is not asked for', async () => {
	let asked = 0;
	const handle = mcpHandler({
		site: async () => site,
		siteUrl: 'https://docs.example.com',
		dev: true,
		log: () => {},
		access: async () => (asked++, { kind: 'key', key: KEY }),
	});
	const response = await handle(
		new Request('https://docs.example.com/mcp', {
			method: 'POST',
			headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${KEY}` },
			body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } }),
		}),
	);
	assert.equal(response.status, 200);
	assert.equal(asked, 0);
});

// --- No key in a log line ---

test('withoutKeys blanks a key and a Bearer value out of a line, and leaves the rest', () => {
	assert.equal(withoutKeys(`[mcp] search query="use ${KEY} please" results=0`), '[mcp] search query="use crk1_… please" results=0');
	assert.equal(withoutKeys('[mcp] error "Authorization: Bearer abc.def-ghi rejected"'), '[mcp] error "Authorization: Bearer … rejected"');
	// A key cut short by the line's 100 characters is still blanked.
	assert.equal(withoutKeys(`[mcp] fetch id="/mcp/${KEY.slice(0, 20)}" results=0`), '[mcp] fetch id="/mcp/crk1_…" results=0');
	assert.equal(withoutKeys('[mcp] search query="schedule" results=1'), '[mcp] search query="schedule" results=1');
});

test('no [mcp] line holds a key: a query or id an AI pasted one into, or an error naming one', async () => {
	const lines: string[] = [];
	const handle = mcpHandler({ site: async () => site, siteUrl: 'https://docs.example.com', dev: true, log: (line) => lines.push(line) });
	const post = (body: unknown) =>
		new Request('https://docs.example.com/mcp', {
			method: 'POST',
			headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${KEY}` },
			body: JSON.stringify(body),
		});
	const call = (id: number, name: string, args: Record<string, unknown>) => ({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } });
	await (await handle(post(call(2, 'search', { query: `Bearer ${KEY}` })))).text();
	await (await handle(post(call(3, 'fetch', { id: `/mcp/${KEY}` })))).text();
	await (await handle(post(call(4, 'search', { query: `x`.repeat(90) + KEY })))).text();
	const failing = mcpHandler({
		site: async () => {
			throw new Error(`bad key ${KEY}`);
		},
		siteUrl: null,
		dev: true,
		log: (line) => lines.push(line),
	});
	await (await failing(post({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } }))).text();
	assert.ok(lines.length >= 4, lines.join('\n'));
	const secret = KEY.slice('crk1_'.length, 'crk1_'.length + 12);
	for (const line of lines) assert.ok(!line.includes(secret), `a key in: ${line}`);
});
