/**
 * The MCP server at `/mcp`: one more way to read the site's pages,
 * beside the HTML page, its `.md` twin and `llms.txt`.
 *
 * - Two read-only tools in the shape ChatGPT's connectors expect:
 *   `search` ({ query } → { results: [{ id, title, url }] }, best first, at most 8) and
 *   `fetch` ({ id } → { id, title, text, url, metadata: { markdown } }), each answering one
 *   `text` content item holding JSON. An unknown id is a tool error, not a 500.
 * - Stateless: the v2 library's `createMcpHandler`, a fresh server per request.
 * - No sign-in on a public or unlisted site: anyone can read the pages anyway. On a private site
 *   caracms start's gate has already checked every request (a session, or a reader's key as
 *   `Authorization: Bearer` or in the address `/mcp/<key>`, which the gate rewrites to `/mcp`), so
 *   this server still asks for nothing. A rate limit per client against runaway bots, off under
 *   `astro dev`.
 * - A browser (`GET` accepting HTML) gets a short setup page (browser-page.ts); on a private site,
 *   with the person's own key (`access`, access.ts), sent `Cache-Control: no-store`. Any other
 *   `GET`, and `DELETE` or any other method, gets 405 `Allow: POST`.
 * - One `[mcp]` log line per tool call, with no IP, and never a key: anything shaped like one, or
 *   like a `Bearer` value, is blanked out of every line, whatever it came in (a query an AI pasted
 *   a key into, a library's error message).
 * - The server's name is Home's title and its instructions open with Home's description.
 *
 * Runs in plain Node (no `astro:` or `virtual:` imports); routes/mcp.ts wires it to Astro.
 */
import { createMcpHandler, McpServer, type CallToolResult } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { markdownUrl } from '../llms.ts';
import type { PageAccess } from './access.ts';
import { browserPage } from './browser-page.ts';
import { pageId, type McpPage, type McpSite } from './pages.ts';
import { clientKey, createRateLimiter, tooManyRequests } from './rate-limit.ts';
import { createSearch } from './search.ts';

export type McpOptions = {
	/** The site's pages (pages.ts: builtSite on a built server, contentSite under dev). */
	site: () => Promise<McpSite>;
	/** The public address (caracms's SITE_URL), else null to use the request's origin. */
	siteUrl: string | null;
	/** Under `astro dev`: no rate limit. */
	dev: boolean;
	/** Where `[mcp]` lines go; console.log by default. */
	log?: (line: string) => void;
	/** A question someone might ask, shown on the browser page (`mcp: { example }`). */
	example?: string | null;
	/** The site's stylesheet for the browser page, as text (`mcp: { css }`). */
	css?: string | null;
	/** What the browser page shows this person (access.ts); the open page when left out. */
	access?: (request: Request) => Promise<PageAccess>;
	/** The limiter's clock, for tests. */
	now?: () => number;
};

const SEARCH_LIMIT = 8;
const VERSION = '1.0.0';

/** A value for a log line: one line, cut at 100 characters, quoted. */
const logValue = (text: string): string => {
	const line = text.replace(/\s+/g, ' ').trim();
	return JSON.stringify(line.length > 100 ? `${line.slice(0, 100)}…` : line);
};

/**
 * A reader's key (caracms's `crk1_<payload>.<mac>`, repeated here: the kit imports only what the
 * package exports) or a `Bearer` value, blanked out of a log line.
 */
export const withoutKeys = (line: string): string => line.replace(/crk1_[A-Za-z0-9_-]*(\.[A-Za-z0-9_-]*)?/g, 'crk1_…').replace(/\b(Bearer)\s+[^\s"',;]+/gi, '$1 …');

/** A tool's answer: the object as `structuredContent`, and the same value as JSON in one `text` item (what ChatGPT's connectors read). */
const json = (value: Record<string, unknown>): CallToolResult => ({ content: [{ type: 'text', text: JSON.stringify(value) }], structuredContent: value });

const searchOutput = z.object({ results: z.array(z.object({ id: z.string(), title: z.string(), url: z.string() })) });
const fetchOutput = z.object({ id: z.string(), title: z.string(), text: z.string(), url: z.string(), metadata: z.object({ markdown: z.string() }) });

/** The search index for a site, built once per site object (the built server keeps one; dev makes one per request). */
const searches = new WeakMap<McpSite, (query: string, limit?: number) => McpPage[]>();
const searchFor = (site: McpSite) => {
	let search = searches.get(site);
	if (!search) searches.set(site, (search = createSearch(site.pages)));
	return search;
};

function server(site: McpSite, base: string, log: (line: string) => void): McpServer {
	const name = site.name || 'Docs';
	const urlOf = (id: string) => `${base}${id}`;
	const mcp = new McpServer(
		{ name, title: name, version: VERSION },
		{
			// No `listChanged`: the pages only change with a deploy, and advertising it lets a client hold a `subscriptions/listen` stream open.
			capabilities: { tools: { listChanged: false } },
			instructions: [
				site.description,
				`Use \`search\` to find pages of ${name} by words, then \`fetch\` with a result's id to read that page in full as Markdown. Answer from the pages, and link the page you used by its url.`,
			]
				.filter(Boolean)
				.join('\n\n'),
		},
	);
	const readOnly = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };

	mcp.registerTool(
		'search',
		{
			title: `Search ${name}`,
			description: `Search the pages of ${name} by words. Returns up to ${SEARCH_LIMIT} pages, best match first, each with an id to pass to \`fetch\`, its title and its url. Matching is by plain words (not meaning), so use the words a page would use.`,
			inputSchema: z.object({ query: z.string().describe('Words to look for, e.g. "schedule a post".') }),
			outputSchema: searchOutput,
			annotations: readOnly,
		},
		async ({ query }) => {
			const results = searchFor(site)(query, SEARCH_LIMIT).map((page) => ({ id: page.id, title: page.title, url: urlOf(page.id) }));
			log(`[mcp] search query=${logValue(query)} results=${results.length}`);
			return json({ results });
		},
	);

	mcp.registerTool(
		'fetch',
		{
			title: `Read a page of ${name}`,
			description: `Read one page of ${name} in full, as Markdown. Pass an id from \`search\` (a page's address, like "/"), or the page's URL.`,
			inputSchema: z.object({ id: z.string().describe('The page id from search, or its URL.') }),
			outputSchema: fetchOutput,
			annotations: readOnly,
		},
		async ({ id }) => {
			const wanted = pageId(id);
			const page = site.pages.find((p) => p.id === wanted);
			log(`[mcp] fetch id=${logValue(id)} results=${page ? 1 : 0}`);
			if (!page) return { content: [{ type: 'text', text: `No page at ${wanted}` }], isError: true };
			return json({ id: page.id, title: page.title, text: page.markdown, url: urlOf(page.id), metadata: { markdown: `${base}${markdownUrl(page.id)}` } });
		},
	);
	return mcp;
}

/** The `/mcp` route's handler: `request` in, `Response` out. */
export function mcpHandler(options: McpOptions): (request: Request) => Promise<Response> {
	const { dev: inDev, example, css } = options;
	const write = options.log ?? ((line: string) => console.log(line));
	const log = (line: string) => write(withoutKeys(line));
	const limiter = inDev ? null : createRateLimiter(options.now ? { now: options.now } : {});
	const baseOf = (request: Request) => (options.siteUrl ?? new URL(request.url).origin).replace(/\/+$/, '');

	// The per-request factory reads the base from the request it's serving.
	const handler = createMcpHandler(
		async (ctx) => {
			const request = ctx.requestInfo;
			return server(await options.site(), request ? baseOf(request) : (options.siteUrl ?? '').replace(/\/+$/, ''), log);
		},
		{ onerror: (error) => log(`[mcp] error ${logValue(error instanceof Error ? error.message : String(error))}`) },
	);

	return async (request) => {
		if (request.method === 'POST') {
			if (limiter) {
				const hit = limiter.hit(clientKey(request));
				if (!hit.ok) return tooManyRequests(hit.retryAfter);
			}
			return handler.fetch(request);
		}
		if (request.method === 'GET' && (request.headers.get('accept') ?? '').includes('text/html')) {
			const site = await options.site();
			const access: PageAccess = options.access ? await options.access(request) : { kind: 'open' };
			// A private site's page is the person's own (it may hold their key): no cache keeps it.
			const personal: Record<string, string> = access.kind === 'open' ? {} : { 'Cache-Control': 'no-store' };
			return new Response(browserPage(site.name, `${baseOf(request)}/mcp`, example ?? null, css ?? null, access), {
				headers: { 'Content-Type': 'text/html; charset=utf-8', Vary: 'Accept', 'X-Robots-Tag': 'noindex', ...personal },
			});
		}
		return new Response('Method not allowed. This MCP server takes POST.', {
			status: 405,
			headers: { Allow: 'POST', Vary: 'Accept', 'Content-Type': 'text/plain; charset=utf-8' },
		});
	};
}
