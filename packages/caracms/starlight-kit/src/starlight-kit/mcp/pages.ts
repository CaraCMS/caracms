/**
 * The pages the MCP server reads: the site's name and summary, and
 * every page with a `.md` twin, in sidebar order (Home first), each with its twin's text.
 *
 * - On the built server, from the build's client folder: `llms.txt` gives the name (its H1),
 *   the summary (its `>` line) and the pages in order (its links to `.md` files, whose link
 *   text is the title); each page's text is its prerendered twin, read from disk. Read once,
 *   on the first request, and kept for the life of the process (`builtSite`). That makes
 *   `fetch`'s text the twin's by construction, and needs nothing from caracms at run time.
 * - Under `astro dev`, rendered from the page JSON through the kit's writer on every call
 *   (`contentSite`), so a saved page shows at once.
 *
 * Runs in plain Node (no `astro:` or `virtual:` imports), so tests can call it directly.
 */
import type { DocumentReader } from 'caracms/document';
import { descriptionOf, markdownPages, markdownUrl, type PageToMarkdown } from '../llms.ts';

export type McpPage = { id: string; title: string; markdown: string };
export type McpSite = { name: string; description: string; pages: McpPage[] };

/**
 * A page's id from whatever a caller gives `fetch`: an id, or a full HTML
 * or `.md` URL on any host. Takes the pathname; drops the fragment, query, trailing slash and
 * a final `.md`; `/index` and the empty path are Home (`/`).
 */
export function pageId(input: string): string {
	let path: string;
	try {
		path = new URL(input.trim(), 'http://localhost/').pathname;
	} catch {
		path = input.trim().replace(/[?#].*$/s, '');
	}
	try {
		path = decodeURIComponent(path);
	} catch {
		// Leave a malformed escape as it is; it won't match a page.
	}
	path = path.replace(/\/+$/, '').replace(/\.md$/, '').replace(/\/+$/, '');
	if (!path.startsWith('/')) path = `/${path}`;
	return path === '/' || path === '/index' ? '/' : path;
}

/** Link text as `llms.txt` writes it (llms.ts → escapeLinkText), unescaped. */
const unescapeLinkText = (text: string): string => text.replace(/\\([\\[\]])/g, '$1');

/** Reads `llms.txt`'s name, summary and links to twins, in order. */
export function parseLlmsTxt(text: string): { name: string; description: string; links: { title: string; href: string }[] } {
	const name = /^# (.+)$/m.exec(text)?.[1].trim() ?? '';
	const description = /^> (.+)$/m.exec(text)?.[1].trim() ?? '';
	const links = [...text.matchAll(/\[((?:\\.|[^\]\\])*)\]\((\/[^)\s]*\.md)\)/g)].map((m) => ({ title: unescapeLinkText(m[1]), href: m[2] }));
	return { name, description, links };
}

export type ReadText = (path: string) => Promise<string>;

/**
 * The built site, read from `clientDir` (the build's client folder) on the first call and
 * kept after that. A failed read isn't kept, so the next request tries again.
 */
export function builtSite(clientDir: string, readText: ReadText): () => Promise<McpSite> {
	let cached: Promise<McpSite> | undefined;
	const dir = clientDir.replace(/\/+$/, '');
	const load = async (): Promise<McpSite> => {
		const { name, description, links } = parseLlmsTxt(await readText(`${dir}/llms.txt`));
		const seen = new Set<string>();
		const pages: McpPage[] = [];
		for (const link of links) {
			const id = pageId(link.href);
			if (seen.has(id)) continue;
			seen.add(id);
			pages.push({ id, title: link.title, markdown: await readText(`${dir}${markdownUrl(id)}`) });
		}
		return { name, description, pages };
	};
	return () => {
		cached ??= load().catch((error) => {
			cached = undefined;
			throw error;
		});
		return cached;
	};
}

/** The site rendered from the page JSON through the kit's writer: `astro dev`'s source, read fresh on each call. */
export function contentSite(read: () => DocumentReader, pageToMarkdown: PageToMarkdown): () => Promise<McpSite> {
	return async () => {
		const reader = read();
		const home = await reader.document('pages', 'index');
		const pages = (await markdownPages(reader)).map((entry) => ({ id: entry.url!, title: entry.title, markdown: pageToMarkdown(entry) }));
		return { name: home?.title ?? '', description: home ? descriptionOf(home) : '', pages };
	};
}
