/**
 * What the site's visibility (caracms.config's `visibility`) changes in the docs kit. Pure, so the
 * tests drive it without a build; the components, the middleware and the integration call it.
 *
 * - **Public** (the default): nothing changes.
 * - **Unlisted and private** are kept out of search: each page's head says `noindex` and has no
 *   canonical link, `og:url` or sitemap link, and the build has no Starlight sitemap. Starlight
 *   writes those from the site's address and has no switch to leave them out, so the kit takes
 *   them out of each page on the way out (middleware.ts) and deletes the sitemap after the build
 *   (integration.ts).
 * - **Private** pages are read by signed-in people only, so what hands a page or `/mcp` to an AI
 *   service with no pass goes: Ask Claude and Ask ChatGPT (the service fetches the page signed
 *   out) and the one-click Connect links (they hand over `/mcp` with no key). Copy page, Copy
 *   connector URL and How it works stay (the `/mcp` page gives a signed-in person their key),
 *   and a Sign out control is added.
 */
export type Visibility = 'public' | 'unlisted' | 'private';

/** caracms's sign-out: a plain form post, same origin, that clears the session cookie. */
export const SIGN_OUT_PATH = '/admin/login/signout';

/** The site's visibility, `'public'` when the config predates the setting. */
export const visibilityOf = (site: { visibility?: string }): Visibility =>
	site.visibility === 'unlisted' || site.visibility === 'private' ? site.visibility : 'public';

/** True for a site kept out of search: unlisted or private. */
export const hiddenFromSearch = (visibility: Visibility): boolean => visibility !== 'public';

/** What the page actions and the Ask your AI card offer on a site with this visibility. */
export function aiOffers(visibility: Visibility): { ask: boolean; connect: boolean; signOut: boolean } {
	const open = visibility !== 'private';
	return { ask: open, connect: open, signOut: !open };
}

const NOINDEX = '<meta name="robots" content="noindex">';

/** The tags that point search engines at the page's address: the canonical link, `og:url`, the sitemap link. */
const ADDRESS_TAGS = [/<link\b[^>]*\brel=["']?canonical["']?[^>]*>/gi, /<meta\b[^>]*\bproperty=["']?og:url["']?[^>]*>/gi, /<link\b[^>]*\brel=["']?sitemap["']?[^>]*>/gi];

/**
 * A page's HTML as an unlisted or private site serves it: no canonical link, `og:url` or sitemap
 * link, and a `noindex` robots tag in the head (unless one is there already). Only the head is
 * touched, so a page's own text that quotes such a tag stays as written.
 */
export function hideFromSearch(html: string): string {
	const end = html.search(/<\/head>/i);
	if (end === -1) return html;
	let head = html.slice(0, end);
	for (const tag of ADDRESS_TAGS) head = head.replace(tag, '');
	if (!/<meta\b[^>]*\bname=["']?robots["']?/i.test(head)) head += NOINDEX;
	return head + html.slice(end);
}

/** Starlight's sitemap files (`@astrojs/sitemap`'s defaults): the index and its numbered parts. */
export const isSitemapFile = (name: string): boolean => /^sitemap-(index|\d+)\.xml$/.test(name);
