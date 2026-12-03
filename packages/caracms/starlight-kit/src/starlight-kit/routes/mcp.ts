/// <reference types="astro/client" />
// (`import.meta.env.DEV` below is typed by Astro's client types; a site has them already.)
/**
 * `/mcp`: the site's MCP server (../mcp/handler.ts). On demand,
 * not prerendered; injected by ../integration.ts only with `starlightKit({ mcp: true })`.
 *
 * The pages: on a built server, the prerendered twins in the build's client folder, read
 * once, so the text `fetch` gives is the twin's; under `astro dev`, rendered from the page JSON on each request.
 *
 * Who's reading: on a private site, behind caracms start's gate, the person it let in, so the
 * setup page can give them a key of their own (../mcp/access.ts). Anywhere else nobody, and the
 * page is the open one.
 */
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import type { APIRoute } from 'astro';
import { contentReader } from 'caracms/content';
import { keysOff, readerKey, readerOf } from 'caracms/visibility';
import { site } from 'virtual:caracms/config';
import { build } from 'virtual:caracms/public';
import { clientDir, mcpCss, mcpExample, rootDir } from 'virtual:starlight-kit/config';
import { pageAccess } from '../mcp/access.ts';
import { mcpHandler } from '../mcp/handler.ts';
import { builtSite, contentSite } from '../mcp/pages.ts';
import { pageToMarkdown } from '../writer.ts';

export const prerender = false;

/**
 * The client folder as Astro had it at build (absolute). If the server runs from a copy of the
 * project at another path, the same folder relative to the working directory.
 */
const builtClientDir = () => (existsSync(clientDir) ? clientDir : join(process.cwd(), relative(rootDir, clientDir)));

const dev = import.meta.env.DEV;
const handle = mcpHandler({
	site: dev ? contentSite(() => contentReader(site), pageToMarkdown) : builtSite(builtClientDir(), (path) => readFile(path, 'utf8')),
	siteUrl: build.siteUrl,
	dev,
	example: mcpExample,
	css: mcpCss,
	access: (request) => pageAccess(request, { readerOf, keysOff: () => keysOff(), readerKey }),
});

export const ALL: APIRoute = ({ request }) => handle(request);
