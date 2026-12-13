/**
 * /_caracms/mcp/upload/<token>: the connector's upload link (../../connector/upload-link.ts).
 * Let through the sign-in guard: the token in the address is the whole check. Local mode: 404.
 */
import type { APIRoute } from 'astro';
import { site } from 'virtual:caracms/config';
import { connectorFor, NOT_LIVE } from '../../connector/process.ts';

export const prerender = false;

export const ALL: APIRoute = async (context) => {
	const connector = await connectorFor(site, context);
	return connector ? connector.upload(context.request) : NOT_LIVE();
};
