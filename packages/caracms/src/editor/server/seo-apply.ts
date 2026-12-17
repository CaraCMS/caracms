/**
 * The SEO screen's Apply: many documents' search title, description and share image,
 * changed in one request. The rules both stores apply, and what changes.
 *
 * - **Per part, compared first.** Each change names the parts it sets and the value each was
 *   typed over (`from`). A part whose value in the store isn't `from` any more (someone
 *   changed it since), a document that has gone or moved, or one that can't be read, refuses
 *   the whole Apply with 409 `changed` and the rows, and nothing is written. A part the
 *   request doesn't name is never rewritten: a colleague's new description stays, and so
 *   does an image's focal point when only the title changes.
 * - **Only `seo` is written.** The text is the store's own with the document's `seo` set
 *   (serialize.ts → `applyDocumentEdits`): every other byte of the file stays, Site Settings'
 *   sign-in lists and redirects included. A `seo` with nothing left is removed from the file,
 *   and a document whose text doesn't change isn't written at all.
 * - **A row is a document with an address, or Site Settings** (its `seo` is the defaults).
 *
 * The stores apply the changes as a Replace…'s are: local mode writes each file (atomic,
 * confined; no locks and no rollback), live mode takes every lock first, reads and compares
 * under them, stores each as an autosave and lands whole or rolls back
 * (live/drafts-store.ts → `applySeo`).
 */
import type { ResolvedSite } from '../../config.ts';
import type { DocumentEntry } from '../../content.ts';
import { own, parseAnyDocument, type AnyDocument } from '../../document.ts';
import type { Person } from '../../live/messages.ts';
import { SETTINGS_PATH } from '../../reserved.ts';
import { isEmptySeo, parseSeo, parseSeoImage, type Seo } from '../../seo.ts';
import { applyDocumentEdits } from '../../serialize.ts';
import { readCappedText } from '../../body.ts';
import type { SeoApplyChange, SeoApplyRequest, SeoApplyResponse, SeoPart, SeoRefusedRow } from '../types.ts';
import { refused } from './create.ts';
import { checkOrigin, seqOf, tabOf, WriteRefused, type WriteContext } from './write.ts';

type Site = Pick<ResolvedSite, 'collections' | 'blocks'>;

/** A big site's whole pass in one request: a few thousand rows of two short texts each. */
export const MAX_SEO_BODY_BYTES = 2 * 1024 * 1024;
const MAX_CHANGES = 5000;
const MAX_TEXT = 2000;

const SHAPE = '{ changes: [{ collection, path, title?: { from, to }, description?: { from, to }, image?: { from, to } }] }';
const bad = (message: string) => refused(400, 'bad-request', message);
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
// A search title or description is one line of plain text: no control characters (a line break included).
const CONTROL = /[\u0000-\u001f\u007f]/;

function textPart(raw: unknown, name: string): { from: string; to: string } {
	if (!isObject(raw) || typeof raw.from !== 'string' || typeof raw.to !== 'string') throw bad(`"${name}" must be { from, to }, both text.`);
	const from = raw.from.trim();
	const to = raw.to.trim();
	if (to.length > MAX_TEXT || from.length > MAX_TEXT) throw bad(`"${name}" is too long.`);
	if (CONTROL.test(to)) throw bad(`"${name}" can't hold a line break or another control character.`);
	return { from, to };
}

function imagePart(raw: unknown): NonNullable<SeoApplyChange['image']> {
	if (!isObject(raw) || !(raw.from === null || typeof raw.from === 'string')) throw bad('"image" must be { from, to }: "from" the old image\'s key or null.');
	if (raw.to === null) return { from: raw.from, to: null };
	const to = parseSeoImage(raw.to);
	if (!to) throw bad('"image.to" must be an image from the library ({ key, w, h }) or null.');
	return { from: raw.from, to };
}

/** Validate an Apply body's shape. Throws WriteRefused 400. */
export function parseSeoApplyBody(body: unknown): SeoApplyRequest {
	if (!isObject(body) || !Array.isArray(body.changes)) throw bad(`Malformed body. Send ${SHAPE}.`);
	if (body.changes.length === 0) throw bad('Nothing to apply: "changes" is empty.');
	if (body.changes.length > MAX_CHANGES) throw bad('Too many changes in one Apply.');
	const seen = new Set<string>();
	const changes = body.changes.map((raw): SeoApplyChange => {
		if (!isObject(raw) || typeof raw.collection !== 'string' || typeof raw.path !== 'string') throw bad(`Malformed change. Send ${SHAPE}.`);
		const id = `${raw.collection}\n${raw.path}`;
		if (seen.has(id)) throw bad(`"${raw.path}" is in the changes twice.`);
		seen.add(id);
		const out: SeoApplyChange = { collection: raw.collection, path: raw.path };
		if (raw.title !== undefined) out.title = textPart(raw.title, 'title');
		if (raw.description !== undefined) out.description = textPart(raw.description, 'description');
		if (raw.image !== undefined) out.image = imagePart(raw.image);
		if (!out.title && !out.description && !out.image) throw bad(`"${raw.path}" names no part to change.`);
		return out;
	});
	return { changes };
}

export const isSettingsRow = (c: { collection: string; path: string }) => c.collection === 'settings' && c.path === SETTINGS_PATH;

/** The listed document a change is for: one with an address, or Site Settings. Null when it's gone, moved, or has no row. */
export function seoEntry(documents: readonly DocumentEntry[], change: { collection: string; path: string }): DocumentEntry | null {
	const entry = documents.find((d) => d.collection === change.collection && d.path === change.path);
	if (!entry) return null;
	return isSettingsRow(entry) || (entry.url !== null && entry.kind !== 'shared' && entry.kind !== 'settings') ? entry : null;
}

/** A document's own `seo`: a page's is beside its blocks, Site Settings' is among its keys. */
const seoIn = (document: AnyDocument): Seo => parseSeo(document.kind === 'settings' ? document.data.seo : (document as { seo?: unknown }).seo);
const withSeo = (document: AnyDocument, seo: Seo): AnyDocument => (document.kind === 'settings' ? { ...document, data: { ...document.data, seo } } : ({ ...document, seo } as AnyDocument));

export interface SeoWritten {
	file: string;
	collection: string;
	path: string;
	title: string;
	text: string;
}

const changedMessage = (rows: readonly SeoRefusedRow[]): string => {
	const names = rows.map((r) => r.label);
	const list = names.length < 3 ? names.join(' and ') : `${names.slice(0, 2).join(', ')} and ${names.length - 2} more`;
	return `${list} changed since you typed over ${rows.length === 1 ? 'it' : 'them'}, so nothing was applied. Look at what's there now, then apply again.`;
};

/**
 * Every document whose text changes, from the store's own texts (`readText` by site-relative
 * file; live mode's has the autosaves on top, and is read once the locks are held). Throws
 * WriteRefused 409 `changed` with every row that can't be applied as asked, before any text
 * is given back.
 */
export async function seoChanges(site: Site, request: SeoApplyRequest, documents: readonly DocumentEntry[], readText: (file: string) => Promise<string | null>): Promise<SeoWritten[]> {
	const out: SeoWritten[] = [];
	const rows: SeoRefusedRow[] = [];
	for (const change of request.changes) {
		const asked = (['title', 'description', 'image'] as const).filter((p) => change[p] !== undefined);
		const entry = seoEntry(documents, change);
		const collection = entry ? own(site.collections, entry.collection) : undefined;
		const text = entry && collection ? await readText(entry.file) : null;
		if (!entry || !collection || text === null) {
			rows.push({ collection: change.collection, path: change.path, label: entry?.url ?? change.path, parts: asked, gone: true });
			continue;
		}
		const label = isSettingsRow(entry) ? 'The site defaults' : (entry.url ?? entry.label);
		let document: AnyDocument;
		try {
			document = parseAnyDocument(JSON.parse(text), site, collection);
		} catch {
			rows.push({ collection: entry.collection, path: entry.path, label, parts: asked, unreadable: true });
			continue;
		}
		const now = seoIn(document);
		const next: Seo = { ...now };
		const moved: SeoPart[] = [];
		for (const part of ['title', 'description'] as const) {
			const c = change[part];
			if (!c) continue;
			if ((now[part] ?? '') !== c.from) moved.push(part);
			else if (c.to) next[part] = c.to;
			else delete next[part];
		}
		if (change.image) {
			if ((now.image?.key ?? null) !== change.image.from) moved.push('image');
			else if (change.image.to) next.image = change.image.to;
			else delete next.image;
		}
		if (moved.length) {
			rows.push({ collection: entry.collection, path: entry.path, label, parts: moved });
			continue;
		}
		const after = applyDocumentEdits(text, withSeo(document, next), site, collection);
		if (after !== text) out.push({ file: entry.file, collection: entry.collection, path: entry.path, title: entry.label, text: after });
	}
	if (rows.length) throw new WriteRefused(409, changedMessage(rows), { code: 'changed', rows });
	return out;
}

export const seoApplyResponse = (changes: readonly SeoWritten[]): SeoApplyResponse => ({ ok: true, applied: changes.map(({ collection, path }) => ({ collection, path })) });

/** Whoever holds a document the Apply needs: the refusal's `held` rows (live mode). */
export interface SeoHeld {
	collection: string;
	path: string;
	label: string;
	person: Person;
}

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
	new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers } });

/** What the route needs of the drafts store. */
export interface AppliesSeo {
	applySeo(request: SeoApplyRequest, context?: WriteContext): Promise<SeoApplyResponse>;
}

/** POST /_caracms/seo: a Request in, a Response out, through the mode's store (the arrange route's handling, the same checks: the paths come from the browser). */
export async function handleSeoApply(request: Request, store: AppliesSeo, who: { person?: Person | null } = {}): Promise<Response> {
	try {
		if (request.method !== 'POST') throw new WriteRefused(405, 'The SEO route only takes POST.');
		checkOrigin(request);
		const type = request.headers.get('content-type') ?? '';
		if (!/^application\/json\s*(;|$)/i.test(type)) throw new WriteRefused(415, 'Send JSON (Content-Type: application/json).');
		const raw = await readCappedText(request, MAX_SEO_BODY_BYTES);
		if (raw === null) throw new WriteRefused(413, 'That body is too large.');
		let body: unknown;
		try {
			body = JSON.parse(raw);
		} catch {
			throw bad("Malformed body: it isn't valid JSON.");
		}
		const context: WriteContext = { person: who.person ?? null, tab: tabOf(request), release: false, seq: seqOf(request) };
		return json(200, await store.applySeo(parseSeoApplyBody(body), context));
	} catch (error) {
		if (error instanceof WriteRefused) return json(error.status, { error: error.message, ...error.body }, error.status === 405 ? { Allow: 'POST' } : {});
		console.error('[caracms] SEO apply failed:', error);
		return json(500, { error: `That didn't work (${error instanceof Error ? error.message : String(error)}).` });
	}
}
