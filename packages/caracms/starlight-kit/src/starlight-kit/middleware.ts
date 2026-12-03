/// <reference types="astro/client" />
/**
 * On an unlisted or private site, each built page's head as visibility.ts's `hideFromSearch`
 * leaves it: `noindex`, and no canonical link, `og:url` or sitemap link. Starlight writes the
 * head from the site's address and has no switch to leave those out, so the kit edits its
 * output here. Added by integration.ts on every site; on a public one it passes the page through
 * untouched.
 *
 * Only prerendered HTML (the docs pages and the 404), so the server's on-demand pages (the editor,
 * sign-in, `/mcp`) are never held back to be read whole.
 */
import { defineMiddleware } from 'astro:middleware';
import { site } from 'virtual:caracms/config';
import { hiddenFromSearch, hideFromSearch, visibilityOf } from './visibility.ts';

const hidden = hiddenFromSearch(visibilityOf(site));

export const onRequest = defineMiddleware(async (context, next) => {
	const response = await next();
	if (!hidden || !context.isPrerendered || !/\btext\/html\b/i.test(response.headers.get('content-type') ?? '')) return response;
	const headers = new Headers(response.headers);
	headers.delete('content-length');
	return new Response(hideFromSearch(await response.text()), { status: response.status, statusText: response.statusText, headers });
});
