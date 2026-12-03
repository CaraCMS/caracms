/**
 * The sample pages, built for production and looked at as a visitor (and an AI tool) would: search, the sidebar,
 * prev and next, each page's .md copy, llms.txt, /mcp and the page actions.
 *
 * It reads this site's own sample content (Home, and the two pages in content/pages/guides/). When the samples are
 * edited or deleted, edit or delete this test with them; it's the check that a Starlight or caracms upgrade still
 * builds search and the sidebar, so keep one like it for the site's real pages.
 *
 * It builds the site (about a minute), with harness.ts beside it: a throwaway copy with no cloud key or network.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { after, before, describe, test } from 'node:test';
import { build, htmlFile, mdFile, pagination, repo, sidebar, type Built, type Server } from './harness.ts';

const SLOW = { timeout: 300_000 };
const settings = JSON.parse(readFileSync(path.join(repo, 'content/site-settings.json'), 'utf8')) as { pageOrder: Record<string, string[]> };
const GUIDES = settings.pageOrder.guides!.map((slug) => `/guides/${slug}`);

let site: Built;
let server: Server;

describe('the sample pages, built', () => {
	before(async () => {
		// Built public whatever the site's visibility: a private build with no cloud behind it answers
		// every page with 503, and these tests are about the pages.
		site = await build({}, { visibility: 'public' });
		server = await site.serve();
	}, SLOW);
	after(() => site?.close(), SLOW);

	test("the sidebar is one Guides group holding the samples in pageOrder's order, and Home isn't in it", () => {
		const { links, groups } = sidebar(site.read(htmlFile('/')));
		assert.deepEqual(groups, ['Guides']);
		assert.deepEqual(
			links.map((l) => l.replace(/\/$/, '')),
			GUIDES,
		);
	});

	test("Home's tab title is the site's name once, not \"<name> | <name>\"", () => {
		const home = JSON.parse(readFileSync(path.join(repo, 'content/pages/index.json'), 'utf8')) as { title: string };
		const title = /<title>([^<]*)<\/title>/.exec(site.read(htmlFile('/')))?.[1];
		assert.ok(title && !title.includes(' | '), `Home's <title>: ${title}`);
		assert.ok(home.title.length > 0);
	});

	test('prev and next follow the sidebar', () => {
		const [first, second] = GUIDES;
		assert.equal(pagination(site.read(htmlFile(first!))).next?.replace(/\/$/, ''), second);
		assert.equal(pagination(site.read(htmlFile(second!))).prev?.replace(/\/$/, ''), first);
	});

	test('search finds a word from a sample page', async () => {
		const pagefind = await import(pathToFileURL(path.join(site.client, 'pagefind/pagefind.js')).href);
		await pagefind.options({ basePath: `${server.url}/pagefind/` });
		try {
			const found = await pagefind.search('placeholder');
			const urls = await Promise.all(found.results.map(async (r: { data: () => Promise<{ url: string }> }) => new URL((await r.data()).url, server.url).pathname.replace(/\/$/, '')));
			assert.ok(urls.includes('/guides/the-docs-blocks'), `"placeholder" found on: ${urls.join(', ') || 'nothing'}`);
		} finally {
			await pagefind.destroy?.();
		}
	});

	test("a page's .md copy and /llms.txt answer, and llms.txt lists the samples", async () => {
		const md = await fetch(`${server.url}/${mdFile(GUIDES[0]!)}`);
		assert.equal(md.status, 200);
		assert.match(md.headers.get('content-type') ?? '', /text\/markdown/);
		assert.match(await md.text(), /^# Writing a page/m);
		const llms = await fetch(`${server.url}/llms.txt`);
		assert.equal(llms.status, 200);
		const text = await llms.text();
		for (const page of GUIDES) assert.ok(text.includes(`${page}.md`), `llms.txt lists ${page}.md`);
	});

	test('the footer links to /llms.txt', () => {
		assert.match(site.read(htmlFile(GUIDES[0]!)), /href="\/llms\.txt"/);
	});

	test("/mcp answers, and its search finds a sample page", async () => {
		const response = await fetch(`${server.url}/mcp`, {
			method: 'POST',
			headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
			body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'search', arguments: { query: 'blocks' } } }),
		});
		assert.equal(response.status, 200);
		const body = await response.text();
		const data = (response.headers.get('content-type') ?? '').includes('text/event-stream')
			? body.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).at(-1)!
			: body;
		const results = JSON.parse(JSON.parse(data).result.content[0].text).results as { url: string }[];
		assert.ok(results.some((r) => new URL(r.url).pathname.replace(/\/$/, '') === '/guides/the-docs-blocks'), `/mcp search: ${results.map((r) => r.url).join(', ')}`);
	});

	test("a sample page has the page actions, with the Connect group pointing at /mcp", () => {
		const html = site.read(htmlFile(GUIDES[0]!));
		assert.match(html, /data-copy-markdown=/);
		assert.match(html, /data-ai-menu/);
		assert.match(html, /href="\/mcp#chatgpt"/);
		assert.match(html, /data-copy-text="[^"]+\/mcp"/);
	});
});
