/**
 * The media library's browser tests (test/media-library.browser.test.ts): the in-memory
 * library they all start from, a real PNG for the upload tests, and the thumbnail host
 * answered locally. Nothing here touches a real bucket or Mux (CARACMS_MEDIA=memory).
 *
 * Kept apart from dev-site.ts and live-site.ts: a change to those picks nearly every test.
 */
import { deflateSync } from 'node:zlib';
import type { BrowserContext } from 'playwright-core';
import { memoryMedia } from '../../src/editor/server/media/memory.ts';

// ── A real PNG, so the server's sniffing reads its size ──
const CRC = (() => {
	const table = new Uint32Array(256);
	for (let n = 0; n < 256; n++) {
		let c = n;
		for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
		table[n] = c >>> 0;
	}
	return (bytes: Buffer) => {
		let c = 0xffffffff;
		for (const b of bytes) c = table[(c ^ b) & 0xff]! ^ (c >>> 8);
		return (c ^ 0xffffffff) >>> 0;
	};
})();
function chunk(type: string, data: Buffer): Buffer {
	const head = Buffer.alloc(4);
	head.writeUInt32BE(data.length);
	const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
	const crc = Buffer.alloc(4);
	crc.writeUInt32BE(CRC(body));
	return Buffer.concat([head, body, crc]);
}
/** A plain-coloured PNG of this size: `shade` makes two of them different bytes (so different keys). */
export function png(w: number, h: number, shade: number): Buffer {
	const ihdr = Buffer.alloc(13);
	ihdr.writeUInt32BE(w, 0);
	ihdr.writeUInt32BE(h, 4);
	ihdr[8] = 8;
	ihdr[9] = 2;
	const rows = Buffer.alloc((w * 3 + 1) * h);
	for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) rows.fill(shade, y * (w * 3 + 1) + 1 + x * 3, y * (w * 3 + 1) + 4 + x * 3);
	return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}

/** A key of the upload shape (`uploads/<12 hex>/<name>`), made from a number. */
export const keyOf = (n: number, name: string): string => `uploads/${n.toString(16).padStart(12, '0')}/${name}`;

/** The pinned fixture's own pictures: Visit, Site Settings and a case study name these, so the library lists them as used. */
export const USED = {
	harbour: 'uploads/3f9a1c07b2e4/harbour-wall.jpg',
	bench: 'uploads/9c21d0e4aa13/bench.heic',
	glaze: 'uploads/51be7a2c09d4/glaze-texture.jpg',
	shopfront: 'uploads/6d1f0a93be27/harbour-shopfront.jpg',
	kiln: 'uploads/77ab03fe5c90/kiln.jpg',
	spinning: 'uploads/0b6e2f91c4d8/spinning.gif',
} as const;
/** Pictures and files no document uses. */
export const FREE = {
	sketch: 'uploads/aaaaaaaaaaaa/sketch-wall.jpg',
	blueDoor: keyOf(0xb10000000001, 'Blue-Door.jpg'),
	blueDoorResized: keyOf(0xb10000000002, 'blue-door-resized.jpg'),
	photo2: keyOf(0xc20000000002, 'photo-2.jpg'),
	photo10: keyOf(0xc20000000010, 'photo-10.jpg'),
	/** Listed with no byte size (an old import's object): the last under Largest. */
	unsized: keyOf(0xd30000000001, 'unsized.jpg'),
	pricelist: keyOf(0xe40000000001, 'price-list.pdf'),
	terms: keyOf(0xe40000000002, 'terms.docx'),
} as const;
/** Under `uploads/` but not of the upload shape (an old import): lists, and has no Delete (Decision 16a). */
export const ODD = 'uploads/old-site/header-photo.jpg';
/** The fixture's two clips (Visit's hero and its second text and media), and one nothing uses. */
export const CLIPS = { kiln: 'a4nOgmxGWg6gULfcBbAa00gXyfcwPnAFldF8RdsNyk8M', firing: 'Qm3bXy02lTc6Zk4w8d9fJ00p1rSx7vU2gHn5aE6iKoL', free: 'armature0test01' } as const;

/**
 * Twelve images (six used, six not), two files and three clips, with sizes that add up to
 * exactly 22 MB of images and files (clips are Mux's). Newest first: the order they're listed in.
 */
export function seedBase(): void {
	const media = memoryMedia();
	media.reset();
	const image = (key: string, w: number, h: number, name: string, size: number | undefined, uploadedAt: string, by = 'aoife@example.com') =>
		media.bucket.seed(key, { w, h, name, uploadedAt, by, ...(size === undefined ? {} : { size }) });
	image(FREE.blueDoorResized, 1600, 1200, 'blue-door-resized.jpg', 300_000, '2026-10-21T10:00:00Z');
	image(FREE.blueDoor, 1600, 1200, 'Blue-Door.jpg', 800_000, '2026-10-20T10:00:00Z');
	image(FREE.photo10, 1000, 800, 'photo-10.jpg', 400_000, '2026-10-19T10:00:00Z');
	image(FREE.photo2, 1000, 800, 'photo-2.jpg', 200_000, '2026-10-18T10:00:00Z');
	image(USED.harbour, 4000, 2667, 'harbour-wall.jpg', 6_000_000, '2026-10-17T10:00:00Z', 'niamh@example.com');
	image(USED.bench, 3024, 4032, 'bench.heic', 3_000_000, '2026-10-16T10:00:00Z');
	image(USED.glaze, 3000, 3750, 'glaze-texture.jpg', 2_500_000, '2026-10-15T10:00:00Z');
	image(USED.shopfront, 4000, 2667, 'harbour-shopfront.jpg', 4_500_000, '2026-10-14T10:00:00Z');
	image(USED.kiln, 2400, 3000, 'kiln.jpg', 1_500_000, '2026-10-13T10:00:00Z');
	image(USED.spinning, 800, 1000, 'spinning.gif', 500_000, '2026-10-12T10:00:00Z');
	image(FREE.sketch, 1800, 1350, 'sketch-wall.jpg', 1_200_000, '2026-09-28T10:00:00Z');
	image(FREE.unsized, 640, 480, 'unsized.jpg', undefined, '2026-09-01T10:00:00Z');
	media.bucket.seed(FREE.pricelist, { name: 'price-list.pdf', uploadedAt: '2026-10-10T10:00:00Z', by: 'aoife@example.com', size: 700_000, contentType: 'application/pdf' });
	media.bucket.seed(FREE.terms, { name: 'terms.docx', uploadedAt: '2026-10-09T10:00:00Z', by: 'aoife@example.com', size: 400_000, contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
	media.mux.seedClip({ playbackId: CLIPS.kiln, title: 'Riso run, two colours.mov', duration: 12.4, createdAt: '2026-10-16T13:40:00Z' });
	media.mux.seedClip({ playbackId: CLIPS.firing, title: 'First pull.mov', duration: 74.6, createdAt: '2026-10-12T11:02:00Z' });
	media.mux.seedClip({ playbackId: CLIPS.free, title: 'Armature test.mov', duration: 31, createdAt: '2026-10-20T09:00:00Z' });
}

/** `n` more images nothing uses (`img-0000.jpg` …), all older than the base library. */
export function seedFree(n: number, start = 0): string[] {
	const media = memoryMedia();
	const keys: string[] = [];
	for (let i = start; i < start + n; i++) {
		const key = keyOf(0x100000000000 + i, `img-${String(i).padStart(4, '0')}.jpg`);
		media.bucket.seed(key, { w: 1200, h: 800, name: `img-${String(i).padStart(4, '0')}.jpg`, by: 'aoife@example.com', size: 100_000, uploadedAt: new Date(Date.UTC(2026, 7, 1) - i * 60_000).toISOString() });
		keys.push(key);
	}
	return keys;
}

/** A blank pixel: what the memory host (https://img.test) and Mux's stills answer, so nothing waits on the network. */
const PIXEL = '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>';
export async function thumbnailsOffline(context: BrowserContext): Promise<void> {
	await context.route(/^https:\/\/(img\.test|image\.mux\.com)\//, (route) => route.fulfill({ status: 200, contentType: 'image/svg+xml', body: PIXEL }));
	await context.route(/^https:\/\/stream\.mux\.com\//, (route) => route.abort());
}
