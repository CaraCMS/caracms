/**
 * The library (M5b Decision 7): the bucket's `uploads/` as `LibraryImage`s, newest first,
 * each with where it's used and an alt text already used for it.
 *
 * - **Where it's used** is worked out from the store on every listing (`mediaUses`): each
 *   document in the store's listing (the `drafts` copy with autosaves in live mode, the
 *   disk in local mode), read whole, any value with an image `key` or a clip `video` in
 *   it, in any block, a kept unknown one and the brand's logo included (the content still
 *   names it, so it's used). **An alt text already used** is the first non-empty one in
 *   the listing's document order, decorative ones skipped (nothing records which was
 *   written last).
 *   **A focal point already set** is chosen the same way, on its own: the first one in the
 *   listing's document order, whether or not that use has the alt text, decorative ones
 *   included (a focal point is a spot on the photo, not on a crop or a meaning).
 * - **Cost:** the bucket's listing is kept per process for 60 seconds, and this process's
 *   own uploads are added at once (an upload from another place the site runs shows within
 *   a minute). **An object's metadata is kept by key until the key is deleted**: a key
 *   never changes what it points at, but it can go (media library Decision 17a). A fresh
 *   listing is the bucket's truth plus only the uploads this process made while it was on
 *   its way, so a key another process deleted leaves within the 60 seconds. No paging in v1.
 * - **Delete** (media library Decisions 12 and 17a): `usesForDelete` is the strict reading
 *   of where things are used, in the store's content and in the published copy, and it
 *   throws rather than skip a document it can't read. `Library.remove` is the one way to
 *   the bucket's `delete`: afterwards, however it went, this process forgets every key it
 *   was asked for and its listing expires.
 * - **M6c G4: files** (`caracms/files`' types) are listed beside the images, each with the
 *   documents that **link** to it, found by schema (relink.ts → `fileLinksIn`: link fields,
 *   buttons and rich text, in blocks, page fields, fields documents, shared blocks and
 *   Site Settings), so a plain-text mention of its address doesn't count (Decision 8).
 * - **Thumbnails are signed URLs in the listing** (`thumbnail`, `thumbnail2x`: `rs:fit` at
 *   320 and 640, rungs of the page's ladder, so they share its cache). The signing key
 *   never leaves the server; the bucket key is in every image path anyway.
 */
import { join } from 'node:path';
import { SETTINGS_PATH, type ResolvedSite } from '../../../config.ts';
import { listDocuments, type ContentSource } from '../../../content.ts';
import { fileTypeOf, isFileKey } from '../../../files.ts';
import { isClipValue, isImageValue, parseFocal } from '../../../media-value.ts';
import { thumbnailUrl, type MediaSettings } from '../../../media.ts';
import { fileLinksIn } from '../../../relink.ts';
import type { FileUse, LibraryFile, LibraryImage, MediaUse } from '../../types.ts';
import type { DraftsStore } from '../drafts-store.ts';
import type { Bucket, BucketObject, DeleteResult, ObjectMeta } from './bucket.ts';
import { onMediaReset } from './memory.ts';

/** The prefix every upload goes under (Decision 6). */
export const UPLOADS = 'uploads/';
export const LISTING_TTL_MS = 60_000;
const IMAGE_KEY = /^uploads\/[^/]+\/[^/]+\.(?:jpe?g|png|webp|avif|heic|heif|gif|svg)$/i;
const HEAD_CONCURRENCY = 8;

/**
 * Media library Decision 16a: the one shape of key that can be deleted, the upload's own,
 * `uploads/<12 hex>/<name>.<ext>`. **Copied from CaraCMS Cloud's rule for an upload's key**
 * (its `uploadKeyOk`, with what its path check refuses first): change one, change the other.
 * An odd key an old import left under `uploads/` lists, and stays.
 */
export function deletableKey(key: string): boolean {
	if (/[\u0000-\u001f\u007f%\\]/.test(key) || key.split('/').includes('..')) return false;
	const match = /^uploads\/[0-9a-f]{12}\/([^/]+)\.([a-z0-9]{1,8})$/.exec(key);
	if (!match) return false;
	const name = match[1]!;
	return [...name].length <= 200 && !/\s/u.test(name) && !name.startsWith('.');
}

export interface MediaUses {
	/** Image key → the documents that use it, the first non-empty alt text and the first focal point. */
	images: Map<string, { usedIn: MediaUse[]; alt: string | null; focal: [number, number] | null }>;
	/** Playback ID → the documents that use it. */
	clips: Map<string, MediaUse[]>;
	/** M6c G4: a file's key → the documents that link to it (by schema), with how many links each. */
	files: Map<string, FileUse[]>;
}

/** Every image and clip the store's documents name, and every file they link to, in the listing's order. */
export async function mediaUses(store: DraftsStore, site: Pick<ResolvedSite, 'root' | 'collections' | 'blocks'>): Promise<MediaUses> {
	const entries = await store.list();
	const source = await store.source();
	const texts = await Promise.all(entries.map((e) => source.readText(join(site.root, e.file)).catch(() => null)));
	const uses = emptyUses();
	entries.forEach((entry, i) => {
		const text = texts[i];
		if (!text) return;
		let raw: unknown;
		try {
			raw = JSON.parse(text);
		} catch {
			return;
		}
		addUses(uses, site, { collection: entry.collection, path: entry.path, title: entry.label }, text, raw);
	});
	return uses;
}

const emptyUses = (): MediaUses => ({ images: new Map(), clips: new Map(), files: new Map() });

/** One document's images, clips and file links, added to `uses`. */
function addUses(uses: MediaUses, site: Pick<ResolvedSite, 'collections' | 'blocks'>, use: MediaUse, text: string, raw: unknown, tooDeep?: () => void): void {
	const { images, clips, files } = uses;
	const collection = site.collections[use.collection];
	if (collection) {
		for (const link of fileLinksIn(text, site, collection)) {
			let list = files.get(link.key);
			if (!list) files.set(link.key, (list = []));
			const mine = list.find((u) => u.collection === use.collection && u.path === use.path);
			if (mine) mine.links++;
			else list.push({ ...use, links: 1 });
		}
	}
	const add = (list: MediaUse[]) => {
		if (!list.some((u) => u.collection === use.collection && u.path === use.path)) list.push(use);
	};
	walk(raw, (value) => {
		if (isImageValue(value)) {
			const key = value.key.trim();
			let found = images.get(key);
			if (!found) images.set(key, (found = { usedIn: [], alt: null, focal: null }));
			add(found.usedIn);
			const alt = typeof value.alt === 'string' ? value.alt.trim() : '';
			if (found.alt === null && alt && value.decorative !== true) found.alt = alt;
			found.focal ??= parseFocal(value.focal) ?? null;
		}
		if (isClipValue(value)) {
			const playbackId = value.video.trim();
			let found = clips.get(playbackId);
			if (!found) clips.set(playbackId, (found = []));
			add(found);
		}
	}, tooDeep);
}

/** Where things are used couldn't be worked out for certain, so nothing may be deleted (media library Decision 12: it fails closed). */
export class UsesUnknown extends Error {
	constructor(why: string) {
		super(why);
		this.name = 'UsesUnknown';
	}
}

/**
 * Media library Decision 12: every image and file link in `source`, read strictly. Unlike
 * `mediaUses` (a label's reading, which skips what it can't read), this reads every `.json`
 * file in every collection's folder, listed or not, and **throws `UsesUnknown` for one it
 * can't read or parse**: a document nobody can read might name the picture.
 */
export async function usesForDelete(site: Pick<ResolvedSite, 'root' | 'collections' | 'blocks'>, source: ContentSource, side: string): Promise<MediaUses> {
	const uses = emptyUses();
	let listed: Awaited<ReturnType<typeof listDocuments>>;
	try {
		listed = await listDocuments(site, undefined, source);
	} catch (error) {
		throw new UsesUnknown(`${side}: the documents couldn't be listed (${error instanceof Error ? error.message : String(error)})`);
	}
	const labels = new Map(listed.map((e) => [`${e.collection}\n${e.path}`, e.label]));
	for (const collection of Object.values(site.collections)) {
		let names: string[];
		try {
			names = await source.listJson(collection.dir, collection.nested);
		} catch (error) {
			throw new UsesUnknown(`${side}: ${collection.name}'s folder couldn't be listed (${error instanceof Error ? error.message : String(error)})`);
		}
		if (collection.kind === 'settings') names = names.filter((n) => n === `${SETTINGS_PATH}.json`);
		for (const name of names.filter((n) => !n.split('/').some((part) => part.startsWith('.'))).sort()) {
			const path = name.slice(0, -'.json'.length);
			let text: string | null;
			try {
				text = await source.readText(join(collection.dir, name));
			} catch (error) {
				throw new UsesUnknown(`${side}: ${collection.name}/${path} couldn't be read (${error instanceof Error ? error.message : String(error)})`);
			}
			if (text === null) throw new UsesUnknown(`${side}: ${collection.name}/${path} went away while it was being read`);
			let raw: unknown;
			try {
				raw = JSON.parse(text);
			} catch {
				throw new UsesUnknown(`${side}: ${collection.name}/${path} isn't readable JSON`);
			}
			addUses(uses, site, { collection: collection.name, path, title: labels.get(`${collection.name}\n${path}`) ?? path }, text, raw, () => {
				throw new UsesUnknown(`${side}: ${collection.name}/${path} is nested too deeply to read whole`);
			});
		}
	}
	return uses;
}

/**
 * Every object in `value`, depth first in document order (an object before what's inside it).
 * The descent never stops at an image- or clip-shaped object: `key` and `video` aren't
 * reserved field names, so a document's own `key` or `video` text field makes the document
 * itself look like one, and the pictures beside and under it still count (media library
 * Decision 12).
 */
function walk(value: unknown, visit: (value: Record<string, unknown>) => void, tooDeep?: () => void, depth = 0): void {
	if (!value || typeof value !== 'object') return;
	// Past 64 levels the walk gives up; the strict reading is told, so it can refuse rather than miss a picture.
	if (depth > 64) return tooDeep?.();
	if (Array.isArray(value)) {
		for (const item of value) walk(item, visit, tooDeep, depth + 1);
		return;
	}
	const object = value as Record<string, unknown>;
	visit(object);
	for (const child of Object.values(object)) walk(child, visit, tooDeep, depth + 1);
}

/** The bucket's listing and metadata, cached as Decision 7 says. One per bucket, per process. */
export class Library {
	private listing: { at: number; objects: Map<string, BucketObject> } | null = null;
	private loading: Promise<Map<string, BucketObject>> | null = null;
	private readonly meta = new Map<string, ObjectMeta>();
	/** This process's uploads since the listing now on its way began (null: none is on its way). */
	private arriving: Map<string, BucketObject> | null = null;
	/** Keys a delete was asked for since the listing now on its way began (null: none is on its way). */
	private leaving: Set<string> | null = null;
	/** Bumped by every delete: a listing that was on its way when one ran is used once and not kept. */
	private deletes = 0;
	/** Keys being deleted now, each with whether it went (two deletes of one key at once are one). */
	private readonly removing = new Map<string, Promise<boolean>>();

	readonly bucket: Bucket;
	private readonly now: () => number;

	constructor(bucket: Bucket, now: () => number = () => Date.now()) {
		this.bucket = bucket;
		this.now = now;
	}

	/** The objects under `uploads/`: the bucket's listing, at most 60 s old, with this process's uploads in it. */
	async objects(): Promise<BucketObject[]> {
		if (!this.listing || this.now() - this.listing.at >= LISTING_TTL_MS) {
			if (!this.loading) {
				const arriving = (this.arriving = new Map<string, BucketObject>());
				const leaving = (this.leaving = new Set<string>());
				const deletes = this.deletes;
				this.loading = this.bucket
					.list(UPLOADS)
					.then((list) => {
						const objects = new Map(list.filter((o) => IMAGE_KEY.test(o.key) || isFileKey(o.key)).map((o) => [o.key, o]));
						// Only an upload this process made while the listing was on its way is carried into it
						// (media library Decision 17a): anything else the bucket no longer lists is gone.
						for (const [key, o] of arriving) if (!objects.has(key)) objects.set(key, o);
						// A delete ran meanwhile: the bucket may have listed a key just before it went. Answer
						// with this listing less what this process has since forgotten, and don't keep it.
						for (const key of leaving) objects.delete(key);
						const stale = deletes !== this.deletes;
						this.listing = { at: stale ? Number.NEGATIVE_INFINITY : this.now(), objects };
						return objects;
					})
					.finally(() => {
						this.loading = null;
						if (this.arriving === arriving) this.arriving = null;
						if (this.leaving === leaving) this.leaving = null;
					});
			}
			return [...(await this.loading).values()];
		}
		return [...this.listing.objects.values()];
	}

	/** An object's metadata: kept for the process once read (a key never changes). Null: no such object. */
	async metaOf(key: string): Promise<ObjectMeta | null> {
		const kept = this.meta.get(key);
		if (kept) return kept;
		const meta = await this.bucket.head(key);
		if (meta) this.meta.set(key, meta);
		return meta;
	}

	/** This process's own upload: in the listing and the metadata at once. */
	added(key: string, meta: ObjectMeta): void {
		this.meta.set(key, meta);
		const object = { key, lastModified: meta.lastModified, size: meta.size };
		this.listing?.objects.set(key, object);
		this.arriving?.set(key, object);
	}

	/**
	 * Media library Decisions 17 and 17a: remove these keys from the bucket. A key another
	 * request in this process is deleting right now waits for that one instead of asking
	 * again. **However it goes** (deleted, kept, or the bucket not reached), this process
	 * forgets every key it was asked for and its listing expires, so the next listing is
	 * the bucket's truth. Throws what the bucket threw when none of the keys is known gone.
	 */
	async remove(keys: readonly string[]): Promise<DeleteResult> {
		const mine = [...new Set(keys)].filter((key) => !this.removing.has(key));
		const theirs = [...new Set(keys)].filter((key) => this.removing.has(key)).map((key) => [key, this.removing.get(key)!] as const);
		const result: DeleteResult = { deleted: [], kept: [] };
		let failure: unknown = null;
		if (mine.length > 0) {
			const call = this.bucket.delete(mine);
			const gone = call.then(
				(r) => new Set(r.deleted),
				() => new Set<string>(),
			);
			for (const key of mine) this.removing.set(key, gone.then((set) => set.has(key)));
			try {
				const answer = await call;
				const deleted = new Set(answer.deleted);
				for (const key of mine) (deleted.has(key) ? result.deleted : result.kept).push(key);
			} catch (error) {
				failure = error;
				result.kept.push(...mine);
			} finally {
				for (const key of mine) this.removing.delete(key);
				this.forget(keys);
			}
		}
		for (const [key, pending] of theirs) ((await pending) ? result.deleted : result.kept).push(key);
		this.forget(keys);
		if (failure && result.deleted.length === 0) throw failure;
		return result;
	}

	/** Drop these keys from everything this process remembers, and expire the listing. */
	private forget(keys: readonly string[]): void {
		this.deletes++;
		for (const key of keys) {
			this.meta.delete(key);
			this.arriving?.delete(key);
			this.leaving?.add(key);
			this.listing?.objects.delete(key);
		}
		if (this.listing) this.listing.at = Number.NEGATIVE_INFINITY;
	}

	/** The library's images, newest first, each with where it's used. */
	async images(signing: MediaSettings, uses: MediaUses): Promise<LibraryImage[]> {
		return (await this.read((key) => !isFileKey(key))).map(([key, meta]) => entryOf(signing, key, meta, uses));
	}

	/** M6c G4: the library's files, newest first, each with what links to it. */
	async files(uses: MediaUses): Promise<LibraryFile[]> {
		return (await this.read(isFileKey)).map(([key, meta]) => fileEntryOf(key, meta, uses));
	}

	/** The listing's objects that `which` keeps, with their metadata, newest first (one gone since the listing is left out). */
	private async read(which: (key: string) => boolean): Promise<[string, ObjectMeta][]> {
		const objects = (await this.objects()).filter((o) => which(o.key));
		const metas = await mapLimit(objects, HEAD_CONCURRENCY, (o) => this.metaOf(o.key));
		const out: [string, ObjectMeta][] = [];
		objects.forEach((o, i) => {
			const meta = metas[i];
			if (meta === null) return; // gone between listing and reading: not shown
			out.push([o.key, { ...meta!, lastModified: o.lastModified ?? meta!.lastModified, size: o.size ?? meta!.size }]);
		});
		return out.sort(([ak, a], [bk, b]) => (b.lastModified ?? '').localeCompare(a.lastModified ?? '') || ak.localeCompare(bk));
	}
}

/** M6c G4: one file's library entry. */
export function fileEntryOf(key: string, meta: ObjectMeta, uses: MediaUses): LibraryFile {
	return {
		kind: 'file',
		key,
		name: meta.name || key.slice(key.lastIndexOf('/') + 1),
		type: fileTypeOf(key)?.label ?? '',
		bytes: meta.size,
		uploadedAt: meta.lastModified,
		by: meta.by || null,
		usedIn: uses.files.get(key) ?? [],
		deletable: deletableKey(key),
	};
}

/** One image's library entry. */
export function entryOf(signing: MediaSettings, key: string, meta: ObjectMeta, uses: MediaUses): LibraryImage {
	const used = uses.images.get(key);
	return {
		kind: 'image',
		key,
		name: meta.name || key.slice(key.lastIndexOf('/') + 1),
		w: meta.w,
		h: meta.h,
		bytes: meta.size,
		uploadedAt: meta.lastModified,
		by: meta.by || null,
		thumbnail: thumbnailUrl(signing, key, 320),
		thumbnail2x: thumbnailUrl(signing, key, 640),
		usedIn: used?.usedIn ?? [],
		alt: used?.alt ?? null,
		focal: used?.focal ?? null,
		deletable: deletableKey(key),
	};
}

async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
	const out = new Array<R>(items.length);
	let next = 0;
	const worker = async () => {
		while (next < items.length) {
			const i = next++;
			out[i] = await fn(items[i]!);
		}
	};
	await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
	return out;
}

const SHARED = Symbol.for('caracms.mediaLibraries');
type Shared = { [SHARED]?: Map<string, Library> };

/** The process's library for a bucket (by `id`: `memory`, or the endpoint, bucket and access key). */
export function libraryFor(id: string, make: () => Bucket): Library {
	const g = globalThis as Shared;
	if (!g[SHARED]) {
		g[SHARED] = new Map();
		const libraries = g[SHARED];
		onMediaReset(() => libraries.clear());
	}
	let library = g[SHARED].get(id);
	if (!library) g[SHARED].set(id, (library = new Library(make())));
	return library;
}
