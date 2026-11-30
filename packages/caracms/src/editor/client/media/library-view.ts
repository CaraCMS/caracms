/**
 * What the library on the stage lists, and in what order (media library Decisions 3 to 6).
 * Pure, so the stage, the sidebar and the tests read one rule.
 *
 * - **Find** narrows by name, case-insensitively; nothing is fetched.
 * - **Show** is All, Used or Unused. What this tab uploaded since the library opened
 *   (`fresh`) is never hidden by it, and sits first whatever the order; find does narrow it.
 *   What a bulk delete kept (`held`, while its result note is up) is never hidden by it either,
 *   but keeps its place in the order; find narrows it too.
 * - **Order**: Newest keeps the listing's own order (the server's, newest first); Name is
 *   case-insensitive, with numbers in order (`photo-2` before `photo-10`); Largest is by
 *   bytes, biggest first, unknown sizes last. A clip has no byte size, so no Largest.
 */
import type { LibraryClip, LibraryFile, LibraryImage } from '../../types.ts';

export type LibItem = LibraryImage | LibraryClip | LibraryFile;
export type LibTab = 'images' | 'clips' | 'files';
export type LibOrder = 'new' | 'name' | 'big';
export type LibShow = 'all' | 'used' | 'unused';

export const isClip = (x: LibItem): x is LibraryClip => !('key' in x);
/** An image's or a file's key; a clip's `clip:<asset id>` (store.ts → clipId). */
export const itemId = (x: LibItem): string => ('key' in x ? x.key : `clip:${x.id}`);
export const itemName = (x: LibItem): string => ('key' in x ? x.name : (x.title ?? 'A clip'));
export const itemBytes = (x: LibItem): number | null => ('key' in x ? x.bytes : null);
export const isUsed = (x: LibItem): boolean => x.usedIn.length > 0;
/** Can it be selected? Everything but a clip Mux hasn't finished, or couldn't read. */
export const isReady = (x: LibItem): boolean => !isClip(x) || (x.ready && !x.errored);

/** A clip has no byte size: Largest falls back to Newest there. */
export const orderFor = (tab: LibTab, order: LibOrder): LibOrder => (tab === 'clips' && order === 'big' ? 'new' : order);

export interface LibNarrow {
	q: string;
	order: LibOrder;
	show: LibShow;
	fresh: ReadonlySet<string>;
	/** Kept by the last bulk delete (its result note is showing): shown under any Show filter, in the order's own place. */
	held?: ReadonlySet<string>;
}

export function shownItems<T extends LibItem>(list: readonly T[], tab: LibTab, { q, order, show, fresh, held }: LibNarrow): T[] {
	const text = q.trim().toLowerCase();
	const found = text ? list.filter((x) => itemName(x).toLowerCase().includes(text)) : [...list];
	const pinned = found.filter((x) => fresh.has(itemId(x)));
	// A clip still processing shows under any filter: it can't be used yet, and it mustn't vanish.
	let rest = found.filter((x) => !fresh.has(itemId(x)));
	if (show !== 'all') rest = rest.filter((x) => !isReady(x) || held?.has(itemId(x)) || isUsed(x) === (show === 'used'));
	const by = orderFor(tab, order);
	if (by === 'name') rest = [...rest].sort((a, b) => itemName(a).localeCompare(itemName(b), undefined, { sensitivity: 'base', numeric: true }));
	else if (by === 'big') rest = [...rest].sort((a, b) => (itemBytes(b) ?? -1) - (itemBytes(a) ?? -1));
	return [...pinned, ...rest];
}

/** Media library Decisions 12a, 14 and 16a: Delete is offered on an image or a file the listing shows as unused, with an upload's own key, where deleting works at all. */
export const deletable = (x: LibItem, canDelete: boolean): boolean => canDelete && !isClip(x) && x.deletable && !isUsed(x);

/** "1.24 GB", "412 MB", "64 KB": the library's stored total (1,000,000 bytes to the MB, as the 40 MB cap counts). */
export function totalSize(bytes: number): string {
	if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(2)} GB`;
	if (bytes >= 1e6) return `${Math.round(bytes / 1e6)} MB`;
	if (bytes < 1000) return `${bytes} bytes`;
	return `${Math.max(1, Math.round(bytes / 1000))} KB`;
}

/** The next selection after a click (Decision 5). `ids`: what can be selected, in the order shown. */
export function clickSelection(
	state: { sel: readonly string[]; anchor: string | null },
	ids: readonly string[],
	id: string,
	how: { meta?: boolean; shift?: boolean; checkbox?: boolean; multi: boolean },
): { sel: string[]; anchor: string | null } {
	if (!ids.includes(id)) return { sel: [...state.sel], anchor: state.anchor };
	if (how.multi && how.shift && state.anchor && ids.includes(state.anchor)) {
		const a = ids.indexOf(state.anchor);
		const b = ids.indexOf(id);
		const range = ids.slice(Math.min(a, b), Math.max(a, b) + 1);
		return { sel: how.meta ? [...new Set([...state.sel, ...range])] : range, anchor: state.anchor };
	}
	if (how.multi && (how.checkbox || how.meta)) {
		return { sel: state.sel.includes(id) ? state.sel.filter((x) => x !== id) : [...state.sel, id], anchor: id };
	}
	return { sel: [id], anchor: id };
}
