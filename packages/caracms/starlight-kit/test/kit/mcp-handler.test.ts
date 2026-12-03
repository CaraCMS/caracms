/**
 * The MCP route's handler, driven with Requests. Plain Node: `mcpHandler` and `pages.ts` import
 * nothing from Astro. Search scoring is in mcp-search, the rate limiter's own rules in
 * mcp-rate-limit; a built site's `/mcp` is for a site's own built-site tests.
 */
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { mcpHandler } from '../../src/starlight-kit/mcp/handler.ts';
import { builtSite, contentSite, type McpSite } from '../../src/starlight-kit/mcp/pages.ts';
import { fakeReader, type FakePage } from './fake-reader.ts';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const GATED = Symbol.for('caracms.gated');

// --- A small site, and a way to speak MCP to it ---

const site: McpSite = {
	name: 'Example Docs',
	description: 'Guides for the product.',
	pages: [
		{ id: '/', title: 'Example Docs', markdown: '# Example Docs\n\nWelcome.\n' },
		{ id: '/guides/scheduling-guides', title: 'Scheduling Guides', markdown: '# Scheduling Guides\n\nPick a time to schedule.\n\n## Tips\n\nBe early.\n' },
		{ id: '/reviews/how-reviews-work', title: 'How Reviews Work', markdown: '# How Reviews Work\n\nSomeone reviews it.\n' },
	],
};

const ACCEPT = 'application/json, text/event-stream';
const post = (body: unknown, headers: Record<string, string> = {}, url = 'https://help.example.com/mcp') =>
	new Request(url, { method: 'POST', headers: { 'content-type': 'application/json', accept: ACCEPT, ...headers }, body: JSON.stringify(body) });

/** A response's JSON-RPC message, whether it came as plain JSON or as SSE `data:` lines. */
async function message(response: Response): Promise<any> {
	const text = await response.text();
	if ((response.headers.get('content-type') ?? '').includes('text/event-stream')) {
		const data = text.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).filter(Boolean);
		assert.ok(data.length >= 1, `no data lines in SSE body: ${text}`);
		return JSON.parse(data[data.length - 1]!);
	}
	return JSON.parse(text);
}

const INITIALIZE = {
	jsonrpc: '2.0',
	id: 1,
	method: 'initialize',
	params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } },
};
const call = (name: string, args: Record<string, unknown>, id = 2) => ({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } });

const handlerFor = (s: McpSite = site, extra: Partial<Parameters<typeof mcpHandler>[0]> = {}) =>
	mcpHandler({ site: async () => s, siteUrl: 'https://docs.example.com', dev: true, log: () => {}, ...extra });

/** The tool's single text item, parsed (or the error text). */
const toolResult = async (response: Response) => {
	const msg = await message(response);
	assert.ok(msg.result, `no result: ${JSON.stringify(msg)}`);
	const [item] = msg.result.content;
	assert.equal(msg.result.content.length, 1);
	assert.equal(item.type, 'text');
	return { isError: msg.result.isError === true, text: item.text as string, json: msg.result.isError ? null : JSON.parse(item.text), structured: msg.result.structuredContent };
};

// --- The protocol ---

test('initialize needs no session id; tools/list is exactly search and fetch, each with a description and input schema', async () => {
	const handle = handlerFor();
	const init = await handle(post(INITIALIZE));
	assert.equal(init.status, 200);
	const initMsg = await message(init);
	assert.equal(initMsg.id, 1);
	assert.ok(initMsg.result.protocolVersion);
	assert.equal(initMsg.result.serverInfo.name, 'Example Docs');
	assert.ok(initMsg.result.capabilities.tools);

	// No session id was needed, and none is handed back to be used.
	const list = await message(await handle(post({ jsonrpc: '2.0', id: 2, method: 'tools/list' })));
	const tools = list.result.tools as { name: string; description: string; inputSchema: any; annotations?: any }[];
	assert.deepEqual(tools.map((t) => t.name).sort(), ['fetch', 'search']);
	for (const tool of tools) {
		assert.ok(tool.description && tool.description.length > 10, `${tool.name} has a description`);
		assert.equal(tool.inputSchema.type, 'object');
		assert.ok(Object.keys(tool.inputSchema.properties).length >= 1, `${tool.name} has input properties`);
	}
	assert.deepEqual(tools.find((t) => t.name === 'search')!.inputSchema.required, ['query']);
	assert.deepEqual(tools.find((t) => t.name === 'fetch')!.inputSchema.required, ['id']);
});

test('tools/list gives each tool an output schema, and initialize does not advertise tools.listChanged', async () => {
	const handle = handlerFor();
	const initMsg = await message(await handle(post(INITIALIZE)));
	assert.ok(!initMsg.result.capabilities.tools.listChanged, JSON.stringify(initMsg.result.capabilities));
	const list = await message(await handle(post({ jsonrpc: '2.0', id: 2, method: 'tools/list' })));
	const tools = list.result.tools as { name: string; outputSchema: any }[];
	for (const tool of tools) assert.equal(tool.outputSchema?.type, 'object', `${tool.name} has an output schema`);
	assert.deepEqual(Object.keys(tools.find((t) => t.name === 'search')!.outputSchema.properties), ['results']);
	assert.deepEqual(Object.keys(tools.find((t) => t.name === 'fetch')!.outputSchema.properties).sort(), ['id', 'metadata', 'text', 'title', 'url']);
});

test('tool results carry structuredContent equal to the JSON in the text item; an unknown id is a text-only error', async () => {
	const handle = handlerFor();
	const found = await toolResult(await handle(post(call('search', { query: 'schedule' }))));
	assert.deepEqual(found.structured, found.json);
	assert.ok(found.structured.results.length >= 1);
	const page = await toolResult(await handle(post(call('fetch', { id: '/guides/scheduling-guides' }))));
	assert.deepEqual(page.structured, page.json);
	const missing = await toolResult(await handle(post(call('fetch', { id: '/nope' }))));
	assert.equal(missing.isError, true);
	assert.equal(missing.structured, undefined);
	assert.match(missing.text, /^No page at /);
});

test('a modern subscriptions/listen does not hold a stream open', async () => {
	const meta = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientCapabilities': {} };
	const body = { jsonrpc: '2.0', id: 1, method: 'subscriptions/listen', params: { notifications: { toolsListChanged: true }, _meta: meta } };
	const response = await handlerFor()(post(body, { 'mcp-protocol-version': '2026-07-28', 'mcp-method': 'subscriptions/listen' }));
	// The body ends (an ack, then a result); a long-lived stream would never finish reading.
	const text = await Promise.race([response.text(), new Promise<string>((resolve) => setTimeout(() => resolve('STILL OPEN'), 2000))]);
	assert.notEqual(text, 'STILL OPEN');
});

test('a failing site() writes one [mcp] error line, with the message and nothing else', async () => {
	const lines: string[] = [];
	const handle = handlerFor(site, {
		site: async () => {
			throw new Error('reader exploded');
		},
		log: (line) => lines.push(line),
	});
	const response = await handle(post(INITIALIZE));
	assert.ok(response.status >= 400 || (await message(response)).error, 'the request fails');
	const errors = lines.filter((l) => l.startsWith('[mcp] error'));
	assert.equal(errors.length, 1, lines.join('\n'));
	assert.match(errors[0]!, /reader exploded/);
	assert.ok(!errors[0]!.includes('\n'));
});

// --- The server's name ---

test('the server name is Home\'s title and its instructions open with Home\'s description (built from a content reader)', async () => {
	const read = fakeReader([
		{ path: 'index', title: 'Example Docs', description: 'How to use the product.' },
		{ path: 'guides', title: 'Guides' },
	]);
	const handle = mcpHandler({ site: contentSite(() => read, (e) => `# ${e.title}\n`), siteUrl: null, dev: true, log: () => {} });
	const msg = await message(await handle(post(INITIALIZE)));
	assert.equal(msg.result.serverInfo.name, 'Example Docs');
	assert.ok(msg.result.instructions.startsWith('How to use the product.'), msg.result.instructions);
});

test('the kit names no site of its own: its only web addresses are the AI apps\' and localhost', () => {
	const src = path.join(repo, 'src/starlight-kit');
	const hosts = new Set<string>();
	for (const file of readdirSync(src, { recursive: true, encoding: 'utf8' })) {
		if (!/\.(ts|astro)$/.test(file)) continue;
		for (const [, host] of readFileSync(path.join(src, file), 'utf8').matchAll(/https?:\/\/([a-z0-9.-]+)/gi)) hosts.add(host!.toLowerCase());
	}
	assert.deepEqual([...hosts].filter((h) => !['claude.ai', 'chatgpt.com', 'localhost'].includes(h)), []);
});

// --- fetch ---

test('fetch returns the page\'s text as is, with its url and the twin\'s full URL in metadata.markdown', async () => {
	const handle = handlerFor();
	const { json } = await toolResult(await handle(post(call('fetch', { id: '/guides/scheduling-guides' }))));
	assert.deepEqual(json, {
		id: '/guides/scheduling-guides',
		title: 'Scheduling Guides',
		text: site.pages[1]!.markdown,
		url: 'https://docs.example.com/guides/scheduling-guides',
		metadata: { markdown: 'https://docs.example.com/guides/scheduling-guides.md' },
	});
	const home = (await toolResult(await handle(post(call('fetch', { id: '/' }))))).json;
	assert.equal(home.url, 'https://docs.example.com/');
	assert.equal(home.metadata.markdown, 'https://docs.example.com/index.md');
});

test('search: search results carry id, title and url, built on the public address; without one, on the request\'s origin', async () => {
	const withUrl = await toolResult(await handlerFor()(post(call('search', { query: 'schedule' }))));
	assert.deepEqual(withUrl.json.results[0], { id: '/guides/scheduling-guides', title: 'Scheduling Guides', url: 'https://docs.example.com/guides/scheduling-guides' });
	const noUrl = await toolResult(await handlerFor(site, { siteUrl: null })(post(call('search', { query: 'schedule' }), {}, 'http://localhost:4321/mcp')));
	assert.equal(noUrl.json.results[0].url, 'http://localhost:4321/guides/scheduling-guides');
});

test('fetch reads its id loosely, any host, fragment, query, trailing slash or .md; Home from /, /index, /index.md', async () => {
	const handle = handlerFor();
	const fetchText = async (id: string) => (await toolResult(await handle(post(call('fetch', { id }))))).json;
	const want = await fetchText('/guides/scheduling-guides');
	for (const id of [
		'/guides/scheduling-guides/',
		'/guides/scheduling-guides.md',
		'https://other.example.com/guides/scheduling-guides#tips',
		'http://localhost:4321/guides/scheduling-guides?x=1',
		'guides/scheduling-guides',
	]) {
		assert.deepEqual(await fetchText(id), want, id);
	}
	for (const id of ['/', '/index', '/index.md', '', 'https://other.example.com', 'https://other.example.com/index.md']) {
		assert.equal((await fetchText(id)).id, '/', `Home for ${JSON.stringify(id)}`);
	}
});

test('fetch of an unknown id is an MCP tool error naming the page, not a 500', async () => {
	const response = await handlerFor()(post(call('fetch', { id: '/nope/missing' })));
	assert.equal(response.status, 200);
	const result = await toolResult(response);
	assert.equal(result.isError, true);
	assert.match(result.text, /^No page at \/nope\/missing/);
});

// --- Pages without a twin ---

test('a page without a twin (hidden, so not in markdownPages) is neither searchable nor fetchable', async () => {
	const pages: FakePage[] = [
		{ path: 'index', title: 'Help', description: 'Guides.' },
		{ path: 'guides/public', title: 'Public Gizmo' },
		{ path: 'guides/secret', title: 'Secret Gizmo', hidden: true },
	];
	const handle = mcpHandler({ site: contentSite(() => fakeReader(pages), (e) => `# ${e.title}\n`), siteUrl: null, dev: true, log: () => {} });
	const found = (await toolResult(await handle(post(call('search', { query: 'gizmo' }))))).json.results.map((r: { id: string }) => r.id);
	assert.deepEqual(found, ['/guides/public']);
	assert.equal((await toolResult(await handle(post(call('fetch', { id: '/guides/public' }))))).isError, false);
	assert.equal((await toolResult(await handle(post(call('fetch', { id: '/guides/secret' }))))).isError, true);
	assert.equal((await toolResult(await handle(post(call('fetch', { id: '/guides/secret.md' }))))).isError, true);
});

// --- The built server's pages ---

test('on the built server the twins are read once; a second request reads nothing', async () => {
	const files: Record<string, string> = {
		'/client/llms.txt': '# Example Docs\n\n> Guides for the product.\n\n- [Example Docs](/index.md): Guides for the product.\n- [Scheduling Guides](/guides/scheduling-guides.md)\n',
		'/client/index.md': '# Example Docs\n',
		'/client/guides/scheduling-guides.md': '# Scheduling Guides\n\nPick a time.\n',
	};
	const reads: string[] = [];
	const readText = async (p: string) => {
		reads.push(p);
		const text = files[p];
		if (text === undefined) throw new Error(`unexpected read ${p}`);
		return text;
	};
	const handle = mcpHandler({ site: builtSite('/client/', readText), siteUrl: 'https://docs.example.com', dev: true, log: () => {} });

	const first = await toolResult(await handle(post(call('fetch', { id: '/guides/scheduling-guides' }))));
	assert.equal(first.json.text, files['/client/guides/scheduling-guides.md']);
	assert.equal(reads.length, 3, `first request reads llms.txt and the two twins: ${reads}`);

	const readsAfterFirst = reads.length;
	await toolResult(await handle(post(call('fetch', { id: '/' }, 3))));
	await toolResult(await handle(post(call('search', { query: 'schedule' }, 4))));
	await message(await handle(post({ jsonrpc: '2.0', id: 5, method: 'tools/list' })));
	assert.equal(reads.length, readsAfterFirst, 'later requests read nothing');
});

test('a failed first read is not kept; the next request tries again', async () => {
	let fail = true;
	let reads = 0;
	const load = builtSite('/client', async (p) => {
		reads++;
		if (fail) throw new Error('disk');
		return p.endsWith('llms.txt') ? '# Name\n\n> Desc.\n\n- [Name](/index.md)\n' : '# Name\n';
	});
	await assert.rejects(load(), /disk/);
	fail = false;
	assert.equal((await load()).pages.length, 1);
	const after = reads;
	await load();
	assert.equal(reads, after);
});

// --- Under dev ---

test('under dev, contentSite reads fresh on each call, so a saved change shows in the next fetch', async () => {
	let pages: FakePage[] = [
		{ path: 'index', title: 'Help', description: 'Guides.' },
		{ path: 'guides/a', title: 'Old Title' },
	];
	const load = contentSite(() => fakeReader(pages), (e) => `# ${e.title}\n\nbody of ${e.path}\n`);
	assert.equal((await load()).pages.find((p) => p.id === '/guides/a')!.title, 'Old Title');

	pages = [pages[0]!, { path: 'guides/a', title: 'New Title' }, { path: 'guides/b', title: 'Added Page' }];
	const next = await load();
	assert.equal(next.pages.find((p) => p.id === '/guides/a')!.title, 'New Title');
	assert.ok(next.pages.some((p) => p.id === '/guides/b'));

	// ... and through the handler, the next fetch and search see it without making a new handler.
	const handle = mcpHandler({ site: contentSite(() => fakeReader(pages), (e) => `# ${e.title}\n`), siteUrl: null, dev: true, log: () => {} });
	assert.equal((await toolResult(await handle(post(call('fetch', { id: '/guides/a' }))))).json.text, '# New Title\n');
	pages = [pages[0]!, { path: 'guides/a', title: 'Newest Title' }, { path: 'guides/c', title: 'Zebra Page' }];
	assert.equal((await toolResult(await handle(post(call('fetch', { id: '/guides/a' }, 3))))).json.text, '# Newest Title\n');
	const found = (await toolResult(await handle(post(call('search', { query: 'zebra' }, 4))))).json.results;
	assert.deepEqual(found.map((r: { id: string }) => r.id), ['/guides/c']);
});

// --- The rate limit ---

test('under dev there is no rate limit, however many POSTs', async () => {
	const handle = handlerFor(site, { dev: true });
	for (let i = 0; i < 350; i++) {
		const response = await handle(post({ jsonrpc: '2.0', id: i, method: 'tools/list' }));
		assert.notEqual(response.status, 429, `POST ${i + 1}`);
	}
});

test('built, with no gate, everyone shares one bucket and x-caracms-client-ip is ignored', async () => {
	const before = (globalThis as Record<symbol, unknown>)[GATED];
	delete (globalThis as Record<symbol, unknown>)[GATED];
	try {
		const clock = 5_000_000;
		const handle = handlerFor(site, { dev: false, now: () => clock });
		for (let i = 0; i < 300; i++) {
			// A different claimed IP each time: with no gate they must all count together.
			const response = await handle(post({ jsonrpc: '2.0', id: i, method: 'tools/list' }, { 'x-caracms-client-ip': `10.0.${i >> 8}.${i & 255}` }));
			assert.equal(response.status, 200, `POST ${i + 1}`);
		}
		const refused = await handle(post({ jsonrpc: '2.0', id: 999, method: 'tools/list' }, { 'x-caracms-client-ip': '203.0.113.9' }));
		assert.equal(refused.status, 429);
		assert.ok(Number(refused.headers.get('retry-after')) >= 1);
		assert.deepEqual(await refused.json(), { jsonrpc: '2.0', error: { code: -32000, message: 'Too many requests' }, id: null });
	} finally {
		if (before !== undefined) (globalThis as Record<symbol, unknown>)[GATED] = before;
	}
});

test('the browser page and 405s are not counted against the limit', async () => {
	delete (globalThis as Record<symbol, unknown>)[GATED];
	const handle = handlerFor(site, { dev: false, now: () => 1 });
	for (let i = 0; i < 400; i++) {
		const response = await handle(new Request('https://help.example.com/mcp', { headers: { accept: 'text/html' } }));
		assert.equal(response.status, 200);
	}
	assert.equal((await handle(post({ jsonrpc: '2.0', id: 1, method: 'tools/list' }))).status, 200);
});

// --- GET and other methods ---

test('GET with Accept text/html is the plain page with the full connector URL, Vary: Accept and noindex', async () => {
	const handle = handlerFor();
	const response = await handle(new Request('https://help.example.com/mcp', { headers: { accept: 'text/html,application/xhtml+xml,*/*;q=0.8' } }));
	assert.equal(response.status, 200);
	assert.match(response.headers.get('content-type')!, /^text\/html/);
	assert.match(response.headers.get('vary')!, /Accept/i);
	const html = await response.text();
	assert.match(html, /<meta name="robots" content="noindex">/);
	assert.ok(html.includes('https://docs.example.com/mcp'), 'the connector URL uses the public address');
	assert.ok(html.includes('Example Docs'));
	assert.match(html, /prefers-color-scheme: dark/);
	// Without a configured address, the request's own origin.
	const noUrl = await handlerFor(site, { siteUrl: null })(new Request('http://localhost:4321/mcp', { headers: { accept: 'text/html' } }));
	assert.ok((await noUrl.text()).includes('http://localhost:4321/mcp'));
});

test("the browser page takes the site's stylesheet after its own styles, and has no second style block without one", async () => {
	const get = () => new Request('https://help.example.com/mcp', { headers: { accept: 'text/html' } });
	const plain = await (await handlerFor()(get())).text();
	assert.equal(plain.match(/<style>/g)?.length, 1);
	const css = ':root { --bg: #fffdf6; } /* </style><script>x</script> */';
	const html = await (await handlerFor(site, { css })(get())).text();
	assert.equal(html.match(/<style>/g)?.length, 2);
	assert.ok(html.indexOf('--bg: #fffdf6') > html.indexOf('prefers-color-scheme: dark'), "the site's styles come after the page's own");
	assert.equal(html.match(/<\/style>/g)?.length, 2, "a </style> inside the stylesheet doesn't close the block");
});

test('any other GET, and DELETE (and other methods), are 405 with Allow: POST', async () => {
	const handle = handlerFor();
	for (const [method, accept] of [
		['GET', undefined],
		['GET', 'text/event-stream'],
		['GET', 'application/json'],
		['DELETE', undefined],
		['DELETE', 'text/html'],
		['PUT', undefined],
	] as const) {
		const response = await handle(new Request('https://help.example.com/mcp', { method, headers: accept ? { accept } : {} }));
		assert.equal(response.status, 405, `${method} ${accept}`);
		assert.equal(response.headers.get('allow'), 'POST', `${method} ${accept}`);
	}
});

// --- The log ---

test('one [mcp] line per tool call: the tool, the query cut at 100 characters on one line (or the id), the result count, no IP', async () => {
	const lines: string[] = [];
	const line = (n: number): string => lines[n]!;
	const handle = handlerFor(site, { log: (line) => lines.push(line) });
	const headers = { 'x-caracms-client-ip': '203.0.113.77', 'x-forwarded-for': '198.51.100.5', 'x-real-ip': '192.0.2.8' };

	await message(await handle(post(INITIALIZE, headers)));
	await message(await handle(post({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, headers)));
	assert.deepEqual(lines, [], 'initialize and tools/list log nothing');

	await toolResult(await handle(post(call('search', { query: 'schedule' }, 3), headers)));
	assert.equal(lines.length, 1);
	assert.match(line(0), /^\[mcp\] search query="schedule" results=1$/);

	const long = `line one\nline two ${'x'.repeat(200)}`;
	await toolResult(await handle(post(call('search', { query: long }, 4), headers)));
	assert.equal(lines.length, 2);
	assert.ok(!line(1).includes('\n'), 'one line');
	assert.match(line(1), /^\[mcp\] search query="line one line two x+…" results=\d+$/);
	const logged = /query=(".*") results/.exec(line(1))![1]!;
	assert.equal(JSON.parse(logged).replace(/…$/, '').length, 100, 'cut at 100 characters');

	await toolResult(await handle(post(call('fetch', { id: '/guides/scheduling-guides' }, 5), headers)));
	await toolResult(await handle(post(call('fetch', { id: '/gone' }, 6), headers)));
	assert.equal(lines.length, 4);
	assert.match(line(2), /^\[mcp\] fetch id="\/guides\/scheduling-guides" results=1$/);
	assert.match(line(3), /^\[mcp\] fetch id="\/gone" results=0$/);

	for (const line of lines) {
		assert.ok(!/203\.0\.113|198\.51\.100|192\.0\.2/.test(line), `no IP in ${line}`);
	}
});
