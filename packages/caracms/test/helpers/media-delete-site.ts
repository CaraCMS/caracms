/**
 * The site the media library's Delete tests share (media-delete-*.test.ts): two pages and
 * a collection of case studies on a temp folder, with images and a file link in use, and
 * the keys the tests refer to. Only the Delete tests use it, so a change to it doesn't
 * pick every test.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after } from 'node:test';
import { fileURLToPath } from 'node:url';
import { defineSite, link, list, media, resolveSite, text, type SiteConfig } from '../../src/config.ts';
import type { MediaDeleteResponse } from '../../src/editor/types.ts';
import { handleMedia, type MediaContext } from '../../src/editor/server/media/handler.ts';
import { fileAddress } from '../../src/files.ts';

export const ORIGIN = 'http://site.test';

/** In use: A on Home's hero, B on About's gallery (and the case study's cover), RATE (a file) on Home's brochure link. */
export const A = 'uploads/aaaaaaaaaaaa/harbour.jpg';
export const B = 'uploads/bbbbbbbbbbbb/kiln.png';
export const RATE = 'uploads/121212121212/rates.pdf';
/** Not used anywhere. */
export const C = 'uploads/cccccccccccc/spare.jpg';
export const D = 'uploads/dddddddddddd/bench.jpg';
export const E = 'uploads/eeeeeeeeeeee/shopfront.jpg';
export const F = 'uploads/ffffffffffff/lamp.png';
export const MENU = 'uploads/343434343434/menu.pdf';

const fixtures = fileURLToPath(new URL('../fixtures/', import.meta.url));
export const root = mkdtempSync(join(tmpdir(), 'caracms-media-delete-'));
after(() => rmSync(root, { recursive: true, force: true }));

export const files: Record<string, unknown> = {
	'content/pages/index.json': {
		title: 'Home',
		brochure: { label: 'Rates', href: fileAddress(RATE) },
		blocks: [{ type: 'hero', heading: 'Hello', media: { key: A, alt: 'The harbour wall', w: 4000, h: 2667 } }],
	},
	'content/pages/about.json': {
		title: 'About',
		blocks: [{ type: 'gallery', heading: 'Around the studio', images: [{ key: B, alt: 'A kiln' }] }],
	},
	'content/case-studies/kiln.json': { title: 'The kiln', cover: { key: B, alt: '' }, summary: 'A story' },
	'content/site-settings.json': { title: 'Site Settings', editors: ['aoife@example.com'] },
};

export function writeSiteFiles(target: string, extra: Record<string, string> = {}): void {
	for (const [file, value] of Object.entries(files)) {
		mkdirSync(join(target, file, '..'), { recursive: true });
		writeFileSync(join(target, file), JSON.stringify(value, null, 2) + '\n');
	}
	for (const [file, contents] of Object.entries(extra)) {
		mkdirSync(join(target, file, '..'), { recursive: true });
		writeFileSync(join(target, file), contents);
	}
	writeFileSync(join(target, 'Block.astro'), '---\n---\n');
}
writeSiteFiles(root);

const display = {
	family: 'Bricolage Grotesque',
	cssVariable: '--font-display',
	fontFile: { measure: join(fixtures, 'fonts/BricolageGrotesque.ttf'), web: join(fixtures, 'fonts/BricolageGrotesque.ttf') },
	weightRange: '200 800',
	axes: { wght: 700, wdth: 100, opsz: 96 },
	sizePx: 96,
	minSizePx: 28,
	trackingEm: 0.04,
	leading: 1,
	textTransform: 'uppercase',
} as const;

export const site = resolveSite(
	defineSite({
		repoPath: 'starter',
		collections: {
			pages: { kind: 'sections', folder: 'content/pages', urlBase: '/', nested: true, fields: { brochure: link() } },
			'case-studies': { kind: 'fields', folder: 'content/case-studies', urlBase: '/work/', component: 'Block.astro', fields: { cover: media({ only: 'image', label: 'Cover image' }), summary: text() } },
		},
		blocks: {
			hero: { label: 'Hero', component: 'Block.astro', fields: { heading: text({ heading: true }), media: media({ play: 'loop' }) } },
			gallery: { label: 'Gallery', component: 'Block.astro', fields: { heading: text(), images: list(media({ only: 'image' }), { min: 1, max: 9 }) } },
		},
		textStyles: { display },
		page: 'Block.astro',
	} as SiteConfig),
	root,
);

export const MEMORY = { CARACMS_MEDIA: 'memory' };

/** A delete request as the editor sends it. */
export function deleteRequest(keys: unknown, init: { origin?: string | null; method?: string; contentType?: string | null; body?: BodyInit } = {}): Request {
	const headers: Record<string, string> = {};
	if (init.origin !== null) headers.origin = init.origin ?? ORIGIN;
	if (init.contentType !== null) headers['content-type'] = init.contentType ?? 'application/json';
	return new Request(`${ORIGIN}/_caracms/media/delete`, { method: init.method ?? 'POST', headers, body: init.method === 'GET' ? null : (init.body ?? JSON.stringify({ keys })) });
}

export const getRequest = (path: string) => new Request(`${ORIGIN}/_caracms/media/${path}`, { headers: { origin: ORIGIN } });

export async function call<T>(req: Request, ctx: MediaContext): Promise<{ status: number; body: T; res: Response }> {
	const res = await handleMedia(req, ctx);
	const raw = await res.text();
	return { status: res.status, body: (raw ? JSON.parse(raw) : null) as T, res };
}

export type DeleteAnswer = MediaDeleteResponse;

/** The delete lines in a server log, as the route words them. */
export const deleteLines = (log: readonly string[]) => log.filter((l) => l.startsWith('[caracms] media delete'));
