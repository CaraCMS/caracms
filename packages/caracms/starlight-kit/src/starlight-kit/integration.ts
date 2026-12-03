/**
 * The docs kit's Astro integration: adds the kit's Markdown routes, and `/mcp` when it's on.
 *
 *   /<page address>.md   every public page's Markdown (Home at /index.md)   routes/markdown.ts
 *   /llms.txt            the pages as links to their Markdown, like the sidebar   routes/llms.txt.ts
 *   /llms-full.txt       every page's Markdown, in sidebar order   routes/llms-full.txt.ts
 *
 * Why injected, not files in src/pages/: `caracms validate` reads any route file with a
 * rest parameter at `/` as a second catch-all, so `src/pages/[...path].md.ts` fails it (with
 * every page "served by the site's own code"), though Astro only sends it addresses ending
 * in `.md`. Routes injected here aren't in src/pages/, so validate doesn't see them.
 *
 *   /mcp                 an MCP server over the same pages, only with `mcp: true`   routes/mcp.ts
 *                        (on demand, not prerendered)
 *
 * Options: `groupLabels`, labels for sidebar groups that are folders with no page of their
 * own, keyed by the folder's path (sidebar.ts); `mcp`, switch on `/mcp` (default off, so a
 * site copying the kit doesn't get a public endpoint by surprise), `true` or
 * `{ product, example, css }`. The kit's code reads them from `virtual:starlight-kit/config` (typed
 * in virtual.d.ts), along with the build's client folder, where the built server's `/mcp`
 * reads the prerendered twins.
 *
 * Assumes: listed in astro.config's `integrations` beside caracms's (whose
 * `virtual:caracms/config` the routes read).
 */
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AstroIntegration } from 'astro';
import type { GroupLabels } from './sidebar.ts';

/**
 * `/mcp` on, optionally with the site's own words: `product`, the product the help is about
 * (the "Ask your AI about …" card), and `example`, a question someone might ask (the setup page).
 * `css` is a stylesheet for the setup page (what a browser gets at `/mcp`), as a path from the
 * project root: the page is plain and stands alone, so this is how it takes the site's look
 * (mcp/browser-page.ts lists what there is to style). It goes through Vite, so its `url()`s
 * (a font, say) resolve like any other stylesheet's.
 */
export type McpOptions = boolean | { product?: string; example?: string; css?: string };
export type StarlightKitOptions = { groupLabels?: GroupLabels; mcp?: McpOptions };

const VIRTUAL = 'virtual:starlight-kit/config';

export function starlightKit(options: StarlightKitOptions = {}): AstroIntegration {
	// Set at astro:config:done; the virtual module is loaded later, when a route imports it.
	let clientDir = '';
	let rootDir = '';
	const mcpOn = options.mcp === true || (typeof options.mcp === 'object' && options.mcp !== null);
	const mcpWords = typeof options.mcp === 'object' && options.mcp !== null ? options.mcp : {};
	const config = () =>
		[
			`export const groupLabels = ${JSON.stringify(options.groupLabels ?? {})};`,
			`export const mcp = ${JSON.stringify(mcpOn)};`,
			`export const mcpProduct = ${JSON.stringify(mcpWords.product?.trim() || null)};`,
			`export const mcpExample = ${JSON.stringify(mcpWords.example?.trim() || null)};`,
			// The stylesheet's text, inlined by Vite (`?inline`), so the route has it as a string.
			mcpWords.css?.trim()
				? `export { default as mcpCss } from ${JSON.stringify(`${resolve(rootDir, mcpWords.css.trim())}?inline`)};`
				: `export const mcpCss = null;`,
			`export const clientDir = ${JSON.stringify(clientDir)};`,
			`export const rootDir = ${JSON.stringify(rootDir)};`,
		].join('\n');
	return {
		name: 'starlight-kit',
		hooks: {
			'astro:config:setup': ({ injectRoute, updateConfig }) => {
				updateConfig({
					vite: {
						plugins: [
							{
								name: 'starlight-kit-config',
								resolveId: (id: string) => (id === VIRTUAL ? `\0${VIRTUAL}` : undefined),
								load: (id: string) => (id === `\0${VIRTUAL}` ? config() : undefined),
							},
						],
					},
				});
				const at = (file: string) => new URL(`./routes/${file}`, import.meta.url);
				injectRoute({ pattern: '/[...path].md', entrypoint: at('markdown.ts'), prerender: true });
				injectRoute({ pattern: '/llms.txt', entrypoint: at('llms.txt.ts'), prerender: true });
				injectRoute({ pattern: '/llms-full.txt', entrypoint: at('llms-full.txt.ts'), prerender: true });
				if (mcpOn) injectRoute({ pattern: '/mcp', entrypoint: at('mcp.ts'), prerender: false });
			},
			'astro:config:done': ({ config: astro }) => {
				clientDir = fileURLToPath(astro.build.client);
				rootDir = fileURLToPath(astro.root);
			},
		},
	};
}
