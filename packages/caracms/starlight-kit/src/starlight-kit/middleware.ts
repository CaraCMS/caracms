/// <reference types="astro/client" />
/**
 * What the kit changes in the head Starlight writes, on each built page. Starlight has no switch
 * for either, so the kit edits its output here. Added by integration.ts on every site; a page
 * neither applies to passes through untouched.
 *
 * - On an unlisted or private site, the head as visibility.ts's `hideFromSearch` leaves it:
 *   `noindex`, and no canonical link, `og:url` or sitemap link.
 * - With a tab icon uploaded in Site Settings, that icon in place of Starlight's (tab-icon.ts).
 *
 * Only prerendered HTML (the docs pages and the 404), so the server's on-demand pages (the editor,
 * sign-in, `/mcp`) are never held back to be read whole.
 */
import { defineMiddleware } from 'astro:middleware';
import { siteTabIcon } from 'caracms/content';
import { site } from 'virtual:caracms/config';
import { withTabIcon } from './tab-icon.ts';
import { hiddenFromSearch, hideFromSearch, visibilityOf } from './visibility.ts';

const hidden = hiddenFromSearch(visibilityOf(site));

export const onRequest = defineMiddleware(async (context, next) => {
	const response = await next();
	if (!context.isPrerendered || !/\btext\/html\b/i.test(response.headers.get('content-type') ?? '')) return response;
	// Read per page, from the render's own source: in dev the icon may have changed since the last page.
	const icon = await siteTabIcon(site, context.locals);
	if (!hidden && !icon) return response;
	let html = await response.text();
	if (hidden) html = hideFromSearch(html);
	if (icon) html = withTabIcon(html, icon);
	const headers = new Headers(response.headers);
	headers.delete('content-length');
	return new Response(html, { status: response.status, statusText: response.statusText, headers });
});
