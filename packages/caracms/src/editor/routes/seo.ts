/**
 * POST /_caracms/seo: SeoApplyRequest → `{ ok: true, applied }`, or `{ error, code }` (the
 * SEO screen's Apply; shapes: ../types.ts → SeoApplyRequest). The rules are in
 * ../server/seo-apply.ts; the store is the mode's (server/mode.ts), as for arrange: on disk
 * in local mode, autosaves under this tab's locks in live mode, where the request carries
 * `X-Caracms-Tab` and the guard has checked the session (its `/_caracms/` prefix rule).
 */
import type { APIRoute } from 'astro';
import { site } from 'virtual:caracms/config';
import { personOf } from '../../live/locals.ts';
import { handleSeoApply } from '../server/seo-apply.ts';
import { editorStore } from '../server/mode.ts';

export const prerender = false;

/** POST, and every other method (405). */
export const ALL: APIRoute = async ({ request, locals }) => handleSeoApply(request, await editorStore(site), { person: personOf(locals) });
