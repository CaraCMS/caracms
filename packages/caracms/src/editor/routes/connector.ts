/**
 * /_caracms/connector: the setup page's API, for the signed-in person: their connector keys
 * on this site, make one, end one (../../connector/handler.ts → `setup`; shapes in
 * ../types.ts). Behind the sign-in guard like the rest of the editor. Local mode: 404.
 */
import type { APIRoute } from 'astro';
import { site } from 'virtual:caracms/config';
import { connectorFor, NOT_LIVE } from '../../connector/process.ts';
import { personOf } from '../../live/locals.ts';

export const prerender = false;

export const ALL: APIRoute = async (context) => {
	const connector = await connectorFor(site, context);
	return connector ? connector.setup(context.request, personOf(context.locals)) : NOT_LIVE();
};
