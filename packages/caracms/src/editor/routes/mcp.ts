/**
 * /_caracms/mcp: the connector, for an AI tool holding a connector key (the handler is
 * ../../connector/handler.ts → `mcp`). The sign-in guard lets this path through to do its
 * own check: it reads no cookie. Local mode: 404.
 */
import type { APIRoute } from 'astro';
import { site } from 'virtual:caracms/config';
import { connectorFor, NOT_LIVE } from '../../connector/process.ts';

export const prerender = false;

export const ALL: APIRoute = async (context) => {
	const connector = await connectorFor(site, context);
	return connector ? connector.mcp(context.request) : NOT_LIVE();
};
