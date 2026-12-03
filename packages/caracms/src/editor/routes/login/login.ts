/**
 * Every `/admin/login…` page (M4 Phase 3). The logic is ../../../live/auth/login.ts;
 * this route hands it the site's brand, the editor's tokens and its face, and the
 * process's Auth. In local mode there's no sign-in: every page goes to the editor.
 */
import type { APIRoute } from 'astro';
import { site } from 'virtual:caracms/config';
import { editorMode } from '../../server/mode.ts';
import { authFor } from '../../../live/auth/index.ts';
import { handleLogin, localLoginRedirect } from '../../../live/auth/login.ts';
import { assets, brandNow } from './page-context.ts';

export const prerender = false;

export const ALL: APIRoute = async (context) => {
	const mode = editorMode();
	if (mode.kind === 'local') return localLoginRedirect();
	if (mode.kind !== 'live') return new Response("The editor isn't set up on this server yet.", { status: 503, headers: { 'Cache-Control': 'private, no-store' } });
	const auth = await authFor(site, mode.settings, context.site);
	return handleLogin(context.request, { auth, brand: await brandNow(), assets, clientAddress: () => context.clientAddress });
};
