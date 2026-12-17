/**
 * The SEO screen: every page's search title, description and share image in one table, the
 * screen's state and actions, one per editor (`seoFor(editor)`), read by the stage
 * (SeoStage.tsx), the pane's level (pane/levels/SeoLevel.tsx) and the bar (SeoBar.tsx).
 *
 * A second way to edit the values each document's own SEO group edits: nothing is stored
 * anywhere new. Edits are typed freely and nothing is written until Apply, which sends every
 * changed document in one request (server/seo-apply.ts).
 *
 * - **An edit is per part and remembers the value it was typed over** (`from`). Apply sends
 *   only the changed parts with those values, so a part nobody touched here is never
 *   rewritten. Typing the old value back (trimmed, as the file stores it) removes the edit.
 * - **Unapplied edits are kept in sessionStorage**, keyed by site and person: they survive a
 *   reload and go with the tab. Whenever the listing is read again (the screen opens, a
 *   reload, a refused Apply) the edits are **rebased** on it: one whose document is gone is
 *   dropped and named, one whose value changed elsewhere is flagged and its `from` becomes
 *   the newer value.
 * - **Apply settles the open document first.** The screen sits over whatever document is open
 *   in this tab, which stays in memory: its unsent edits are sent before the Apply (a held
 *   one refuses it, named), and afterwards the keeper's copies of the changed documents are
 *   dropped and the open one is read again. Without that, the next keystroke in the open
 *   document would write its old SEO back.
 */
import { SETTINGS_PATH } from '../../../reserved.ts';
import { SEO_DESCRIPTION_SOFT_LIMIT, SEO_TITLE_SOFT_LIMIT, type Seo, type SeoImage } from '../../../seo.ts';
import { fallbackDescription, fallbackImage, fallbackTitle } from '../../../seo-fallback.ts';
import type { Editor } from '../editor.ts';
import { closeDialog, openDialog } from '../documents/dialogs.tsx';
import { oneLine } from './text.ts';
import { createStore, type Store } from '../state/store.ts';
import { docId, ENDPOINTS, TAB_HEADER, type DocRef, type ListedDocument, type Person, type SeoApplyChange, type SeoApplyRefusal, type SeoApplyRequest, type SeoPart } from '../../types.ts';

export const SEO_LIMIT = { title: SEO_TITLE_SOFT_LIMIT, description: SEO_DESCRIPTION_SOFT_LIMIT } as const;
export const PART_NAME: Record<SeoPart, string> = { title: 'search title', description: 'search description', image: 'share image' };
export const PARTS: readonly SeoPart[] = ['title', 'description', 'image'];

/** A row's values: what the file has, or what's typed. */
export interface SeoValues {
	title: string;
	description: string;
	image: SeoImage | null;
}

/** One row's unapplied edit: each changed part, with the value it was typed over. */
export interface SeoEdit {
	title?: { from: string; to: string };
	description?: { from: string; to: string };
	image?: { from: SeoImage | null; to: SeoImage | null };
}

export interface SeoRow {
	id: string;
	ref: DocRef;
	file: string;
	/** Site Settings' defaults: the table's first row. */
	defaults: boolean;
	/** The page's address (`/about`); "Site defaults" for the defaults row. */
	label: string;
	/** The document's name, under its address. */
	name: string;
	/** The document's own title, as the head's fallback reads it. */
	docTitle: string;
	group: string;
	home: boolean;
	hidden: boolean;
	/** The file can't be read, or has no title: the row is read-only, with this sentence. */
	warning: string | null;
	orig: SeoValues;
}

export interface SeoGroup {
	id: string;
	label: string;
	/** A collection's address base, shown beside its heading (`/journal`). */
	under: string | null;
	rows: SeoRow[];
}

export type SeoFilter = 'all' | 'no-title' | 'no-desc' | 'over';

export type SeoNote =
	/** Someone else is editing these: nothing was applied; the rest can be. */
	| { kind: 'lock'; held: { id: string; label: string; person: Person }[] }
	/** Values changed elsewhere (or documents went): the table was re-read and the edits rebased. */
	| { kind: 'changed'; flagged: string[]; dropped: string[] }
	| { kind: 'refused'; error: string }
	| { kind: 'failed'; error: string };

export interface SeoState {
	mode: 'table' | 'review' | 'applying';
	edits: Record<string, SeoEdit>;
	filter: SeoFilter;
	/** A filter's rows, fixed when it's chosen, so a row doesn't vanish while it's typed in. Null: all. */
	snap: string[] | null;
	q: string;
	/** Rows whose value changed elsewhere since it was typed over (after a rebase), by part. */
	flagged: Record<string, SeoPart[]>;
	/** Edits dropped by the last rebase: their documents are gone. Their labels, for the note. */
	dropped: string[];
	note: SeoNote | null;
	/** The row a change in the pane points at while hovered (ringed in the table). */
	linked: string | null;
	/** The row the picker is choosing a share image for. */
	picking: string | null;
}

export interface SeoScreen {
	state: Store<SeoState>;
	groups(): SeoGroup[];
	rows(): SeoRow[];
	row(id: string): SeoRow | null;
	/** A row's values as shown: the edit's over the file's. */
	values(row: SeoRow): SeoValues;
	/** What a blank part renders: the head's own rule, with the defaults row's values as typed. */
	fallback(row: SeoRow): { title: string; description: string; image: SeoImage | null };
	changedParts(id: string): SeoPart[];
	changedIds(): string[];
	isOver(row: SeoRow, part: 'title' | 'description'): boolean;
	/** Someone else editing the row's document (live mode): the row is read-only. */
	heldBy(row: SeoRow): Person | null;
	/** The rows the table shows, by the filter and the text filter. */
	visible(): SeoRow[];
	filterCount(filter: SeoFilter): number;
	setText(id: string, part: 'title' | 'description', value: string): void;
	setImage(id: string, image: SeoImage | null): void;
	revert(id: string): void;
	setFilter(filter: SeoFilter): void;
	setQuery(q: string): void;
	setLinked(id: string | null): void;
	/** Open the library as the picker for a row's share image. */
	pick(id: string): void;
	/** The picker placed an image (or was closed): back to the table. */
	picked(image: SeoImage | null): void;
	review(): void;
	back(): void;
	apply(options?: { skipHeld?: boolean }): Promise<void>;
	/** Cancel: asks first when there are edits, then drops them and stays on the table. */
	cancel(): void;
	/** Leave the screen (Back, the trail): asks first when there are edits, then drops them and goes. */
	leave(go?: () => void): void;
	/** Read the listing again and rebase the edits on it. */
	refresh(): Promise<void>;
	/** Called by the table once it has mounted: brings the tab's kept edits back after a load straight onto the screen. */
	wake(): void;
}

const all = new WeakMap<Editor, SeoScreen>();
const sameImage = (a: SeoImage | null, b: SeoImage | null) => (a?.key ?? null) === (b?.key ?? null);
const isSettings = (d: { collection: string; path: string }) => d.collection === 'settings' && d.path === SETTINGS_PATH;
const valuesOf = (seo: Seo | undefined): SeoValues => ({ title: seo?.title ?? '', description: seo?.description ?? '', image: seo?.image ?? null });
const emptyEdit = (e: SeoEdit) => !e.title && !e.description && !e.image;

/** True while the SEO screen has the stage: its own level, or the library open as its picker. */
export const onSeoScreen = (view: { level: string; media?: { pick?: { seo?: unknown } | null } | null }): boolean => view.level === 'seo' || (view.level === 'media' && !!view.media?.pick?.seo);

function storage(): Storage | null {
	try {
		return typeof sessionStorage === 'undefined' ? null : sessionStorage;
	} catch {
		return null;
	}
}

export function seoFor(editor: Editor): SeoScreen {
	const had = all.get(editor);
	if (had) return had;
	// Per site and per person: someone else signing in on this tab never sees these.
	const key = `caracms:seo:${editor.site.storageKey}:${editor.you?.email.toLowerCase() ?? 'local'}`;
	const restore = (): Record<string, SeoEdit> => {
		try {
			const raw = storage()?.getItem(key);
			const parsed = raw ? (JSON.parse(raw) as unknown) : null;
			return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, SeoEdit>) : {};
		} catch {
			return {};
		}
	};
	const persist = (edits: Record<string, SeoEdit>) => {
		try {
			if (Object.keys(edits).length) storage()?.setItem(key, JSON.stringify(edits));
			else storage()?.removeItem(key);
		} catch {
			// A full or blocked store: the edits live as long as the page does.
		}
	};
	const fresh = (edits: Record<string, SeoEdit> = {}): SeoState => ({ mode: 'table', edits, filter: 'all', snap: null, q: '', flagged: {}, dropped: [], note: null, linked: null, picking: null });
	const state = createStore<SeoState>(fresh());
	state.subscribe((next, previous) => {
		if (next.edits !== previous.edits) persist(next.edits);
	});

	// The rows, worked out once per listing.
	let cached: { documents: readonly ListedDocument[]; groups: SeoGroup[]; byId: Map<string, SeoRow> } | null = null;
	const model = () => {
		const documents = editor.documents.get();
		if (cached && cached.documents === documents) return cached;
		const groups: SeoGroup[] = [];
		const rowOf = (d: ListedDocument, group: string, defaults: boolean): SeoRow => ({
			id: docId(d),
			ref: { collection: d.collection, path: d.path },
			file: d.file,
			defaults,
			label: defaults ? 'Site defaults' : (d.url ?? d.path),
			name: d.label,
			docTitle: d.title,
			group,
			home: d.url === '/',
			hidden: !!d.hidden,
			warning: d.warning?.message ?? null,
			orig: valuesOf(d.seo),
		});
		const settings = documents.find(isSettings);
		if (settings) groups.push({ id: 'defaults', label: 'Site defaults', under: null, rows: [rowOf(settings, 'defaults', true)] });
		for (const c of editor.site.collections) {
			if (c.kind !== 'sections' && c.kind !== 'fields') continue;
			const rows = documents.filter((d) => d.collection === c.name && d.url !== null).map((d) => rowOf(d, c.name, false));
			if (rows.length) groups.push({ id: c.name, label: c.label, under: c.urlBase && c.urlBase !== '/' ? c.urlBase.replace(/\/+$/, '') : null, rows });
		}
		const byId = new Map(groups.flatMap((g) => g.rows).map((r) => [r.id, r]));
		cached = { documents, groups, byId };
		return cached;
	};
	const rows = () => [...model().byId.values()];
	const row = (id: string) => model().byId.get(id) ?? null;
	const values = (r: SeoRow): SeoValues => {
		const e = state.get().edits[r.id];
		return { title: e?.title ? e.title.to : r.orig.title, description: e?.description ? e.description.to : r.orig.description, image: e?.image ? e.image.to : r.orig.image };
	};
	const changedParts = (id: string): SeoPart[] => {
		const e = state.get().edits[id];
		return e ? PARTS.filter((p) => e[p]) : [];
	};
	const changedIds = () => rows().filter((r) => changedParts(r.id).length).map((r) => r.id);
	const isOver = (r: SeoRow, part: 'title' | 'description') => values(r)[part].length > SEO_LIMIT[part];
	const defaultsNow = (): Seo => {
		const d = rows().find((r) => r.defaults);
		if (!d) return {};
		const v = values(d);
		const out: Seo = {};
		if (v.title.trim()) out.title = v.title.trim();
		if (v.description.trim()) out.description = v.description.trim();
		if (v.image) out.image = v.image;
		return out;
	};
	const fallback = (r: SeoRow) => {
		// The brand's name as Site Settings has it ('' for none), as the head reads it: not the chrome's "Site".
		const brandName = editor.brand.get().ownName;
		// The defaults row's own blanks: Home's title falls back to the brand's name (then Home's own title), and there's nothing behind the rest.
		if (r.defaults) {
			const home = rows().find((h) => h.home);
			return { title: fallbackTitle({ home: true, docTitle: home?.docTitle ?? '', brandName, defaults: {} }), description: '', image: null };
		}
		const defaults = defaultsNow();
		return {
			title: fallbackTitle({ home: r.home, docTitle: r.docTitle, brandName, defaults, titleFallback: editor.site.titleFallback, titleSeparator: editor.site.titleSeparator }),
			description: fallbackDescription(defaults) ?? '',
			image: fallbackImage(defaults),
		};
	};
	const heldBy = (r: SeoRow): Person | null => editor.marks.get().get(r.file)?.editing ?? null;

	const TESTS: Record<SeoFilter, (r: SeoRow) => boolean> = {
		all: () => true,
		'no-title': (r) => !values(r).title.trim(),
		'no-desc': (r) => !values(r).description.trim(),
		over: (r) => isOver(r, 'title') || isOver(r, 'description'),
	};
	const filterCount = (filter: SeoFilter) => rows().filter((r) => !r.defaults && TESTS[filter](r)).length;
	const visible = () => {
		const s = state.get();
		// The review shows every row (the unchanged ones dimmed), whatever was filtered: the filter
		// stays in the state, untouched, and comes back with Back.
		if (s.mode !== 'table') return rows();
		const q = s.q.trim().toLowerCase();
		const snap = s.snap ? new Set(s.snap) : null;
		return rows().filter((r) => {
			// The defaults row shows under All and under a matching text filter, not under the other filters.
			if (snap && (r.defaults || !snap.has(r.id))) return false;
			if (!q) return true;
			return [r.label, r.name, values(r).title, r.orig.title].some((t) => t.toLowerCase().includes(q));
		});
	};

	/** One row's edit, replaced: an edit with no part left is removed, and its flags with it. */
	const setEdit = (id: string, edit: SeoEdit) => {
		const s = state.get();
		const edits = { ...s.edits };
		const flagged = { ...s.flagged };
		if (emptyEdit(edit)) {
			delete edits[id];
			delete flagged[id];
		} else {
			edits[id] = edit;
			if (flagged[id]) {
				const left = flagged[id]!.filter((p) => edit[p]);
				if (left.length) flagged[id] = left;
				else delete flagged[id];
			}
		}
		state.update({ edits, flagged });
	};

	/**
	 * The edits on the listing as it is now: gone documents' dropped and named, a part whose
	 * value changed elsewhere flagged with the newer value as its `from`, and one that now
	 * says what was typed removed (there's nothing left to apply).
	 */
	const rebase = (edits: Record<string, SeoEdit>): { edits: Record<string, SeoEdit>; flagged: Record<string, SeoPart[]>; dropped: string[] } => {
		const out: Record<string, SeoEdit> = {};
		const flagged: Record<string, SeoPart[]> = {};
		const dropped: string[] = [];
		for (const [id, e] of Object.entries(edits)) {
			const r = row(id);
			if (!r || r.warning) {
				dropped.push(r?.label ?? id.replace(/^[^/]*\//, '/'));
				continue;
			}
			const next: SeoEdit = {};
			const flags: SeoPart[] = [];
			for (const part of ['title', 'description'] as const) {
				const p = e[part];
				if (!p || typeof p.to !== 'string') continue;
				const now = r.orig[part];
				if (p.to.trim() === now) continue;
				if (p.from !== now) flags.push(part);
				next[part] = { from: now, to: p.to };
			}
			if (e.image) {
				const now = r.orig.image;
				if (!sameImage(e.image.to, now)) {
					if (!sameImage(e.image.from, now)) flags.push('image');
					next.image = { from: now, to: e.image.to };
				}
			}
			if (emptyEdit(next)) continue;
			out[id] = next;
			if (flags.length) flagged[id] = flags;
		}
		return { edits: out, flagged, dropped };
	};
	const rebased = (patch: Partial<SeoState> = {}) => {
		const s = state.get();
		const r = rebase(s.edits);
		// Flags from an earlier rebase stay until their row is applied or reverted.
		const flagged = { ...Object.fromEntries(Object.entries(s.flagged).filter(([id]) => r.edits[id])), ...r.flagged };
		state.update({ edits: r.edits, flagged, dropped: [...new Set([...s.dropped, ...r.dropped])], ...patch });
		return r;
	};

	const goToDocuments = () => {
		void editor.openDocument(editor.doc.get().ref, { history: 'push' }).then(() => editor.goTo('documents'));
	};
	const drop = () => state.set(fresh());

	const screen: SeoScreen = {
		state,
		groups: () => model().groups,
		rows,
		row,
		values,
		fallback,
		changedParts,
		changedIds,
		isOver,
		heldBy,
		visible,
		filterCount,
		setText(id, part, value) {
			const r = row(id);
			if (!r || r.warning || state.get().mode !== 'table') return;
			const to = oneLine(value);
			const e = { ...(state.get().edits[id] ?? {}) };
			const from = e[part]?.from ?? r.orig[part];
			// "Changed" compares trimmed values, as the file stores them: a trailing space isn't a
			// change, so no edit is kept for it (the cell's input still shows it: text.ts → shownText).
			if (to.trim() === from) delete e[part];
			else e[part] = { from, to };
			setEdit(id, e);
		},
		setImage(id, image) {
			const r = row(id);
			if (!r || r.warning) return;
			const e = { ...(state.get().edits[id] ?? {}) };
			const from = e.image ? e.image.from : r.orig.image;
			if (sameImage(image, from)) delete e.image;
			else e.image = { from, to: image };
			setEdit(id, e);
		},
		revert(id) {
			if (state.get().mode === 'applying') return;
			setEdit(id, {});
			// The review with nothing left to review goes back to the table.
			if (state.get().mode === 'review' && !changedIds().length) state.update({ mode: 'table', note: null });
		},
		setFilter(filter) {
			state.update({ filter, snap: filter === 'all' ? null : rows().filter((r) => !r.defaults && TESTS[filter](r)).map((r) => r.id) });
		},
		setQuery(q) {
			state.update({ q });
		},
		setLinked(linked) {
			state.update({ linked });
		},
		pick(id) {
			const r = row(id);
			if (!r || r.warning || heldBy(r) || state.get().mode !== 'table') return;
			state.update({ picking: id });
			editor.openMedia({ pick: { scope: '', path: '', only: 'image', label: `Share image · ${r.label}`, owner: 'SEO', multi: false, back: 'seo', seo: { row: id } } });
		},
		picked(image) {
			const id = state.get().picking;
			if (id && image) screen.setImage(id, image);
			state.update({ picking: null });
			editor.view.update({ level: 'seo', media: null, block: null, field: null, picked: false });
		},
		review() {
			if (state.get().mode !== 'table' || !changedIds().length) return;
			state.update({ mode: 'review', note: null });
		},
		back() {
			if (state.get().mode !== 'review') return;
			state.update({ mode: 'table', note: null });
		},
		async apply({ skipHeld = false } = {}) {
			const s = state.get();
			if (s.mode !== 'review') return;
			const heldNow = s.note?.kind === 'lock' ? new Set(s.note.held.map((h) => h.id)) : new Set<string>();
			const ids = changedIds().filter((id) => !(skipHeld && heldNow.has(id)));
			if (!ids.length) return;
			state.update({ mode: 'applying' });
			const refused = (note: SeoNote) => state.update({ mode: 'review', note });
			// This tab's unsent edits to what changes go first, so the server compares against them.
			for (const id of ids) {
				let flushed = true;
				await editor.keeper?.flush(id).catch(() => (flushed = false));
				if (!flushed || editor.keeper?.dirty(id)) {
					const what = row(id)?.defaults ? 'Site Settings' : (row(id)?.name ?? id);
					return refused({ kind: 'refused', error: `${what} has changes that haven't been saved yet, so nothing was applied. Sort those out first (Use mine or Discard mine, or sign in again), then apply again.` });
				}
			}
			const edits = state.get().edits;
			const body: SeoApplyRequest = {
				changes: ids.map((id): SeoApplyChange => {
					const r = row(id)!;
					const e = edits[id]!;
					return {
						...r.ref,
						...(e.title ? { title: { from: e.title.from, to: e.title.to.trim() } } : {}),
						...(e.description ? { description: { from: e.description.from, to: e.description.to.trim() } } : {}),
						...(e.image ? { image: { from: e.image.from?.key ?? null, to: e.image.to } } : {}),
					};
				}),
			};
			const answer = await post(editor, body);
			if (!answer.ok) {
				if (answer.code === 'locked' && answer.held?.length) {
					return refused({ kind: 'lock', held: answer.held.map((h) => ({ id: docId(h), label: h.label, person: h.person })) });
				}
				if (answer.code === 'changed') {
					// Something changed underneath: the same edits on the listing as it is now, then the review again.
					await editor.refreshDocuments().catch(() => undefined);
					const r = rebased();
					if (!Object.keys(state.get().edits).length) return state.update({ mode: 'table', note: { kind: 'changed', flagged: [], dropped: r.dropped } });
					return refused({ kind: 'changed', flagged: Object.keys(r.flagged), dropped: r.dropped });
				}
				// Signed out, offline or a server error: the edits stay as they are, for another go.
				return refused({ kind: answer.status === 0 || answer.status >= 500 || answer.status === 401 ? 'failed' : 'refused', error: answer.error });
			}
			// The keeper's copies of what changed are stale now, and so is the open document if it's one of them.
			for (const id of ids) editor.keeper?.discard(id);
			const applied = new Set(ids);
			const left = Object.fromEntries(Object.entries(state.get().edits).filter(([id]) => !applied.has(id)));
			await editor.refreshDocuments().catch(() => undefined);
			if (applied.has(docId(editor.doc.get().ref))) await editor.reloadOpen().catch(() => undefined);
			const n = ids.length;
			const heldLeft = Object.keys(left).length;
			state.set({ ...fresh(left), filter: state.get().filter, snap: state.get().snap, q: state.get().q });
			if (heldLeft) rebased();
			const what = n === 1 ? (row(ids[0]!)?.defaults ? 'the site defaults' : '1 page') : ids.some((id) => row(id)?.defaults) ? `the site defaults and ${n - 1} ${n - 1 === 1 ? 'page' : 'pages'}` : `${n} pages`;
			const later = editor.mode === 'live' ? (n === 1 ? ' It goes live when you publish.' : ' They go live when you publish.') : '';
			const text = `Applied: ${what}.${later}${heldLeft ? ` ${heldLeft} still waiting here.` : ''}`;
			editor.toast(text, 'check');
			editor.announce(text);
		},
		cancel() {
			if (state.get().mode === 'applying') return;
			if (!changedIds().length) return drop();
			openDialog(editor, {
				kind: 'seo-leave',
				count: changedIds().length,
				stay: true,
				go: () => {
					closeDialog(editor);
					drop();
				},
			});
		},
		leave(go = goToDocuments) {
			if (state.get().mode === 'applying') return;
			const n = changedIds().length;
			const proceed = () => {
				drop();
				go();
			};
			if (!n) return proceed();
			openDialog(editor, {
				kind: 'seo-leave',
				count: n,
				stay: false,
				go: () => {
					closeDialog(editor);
					proceed();
				},
			});
		},
		async refresh() {
			await editor.refreshDocuments().catch(() => undefined);
			rebased();
		},
		wake() {},
	};

	editor.seoGuard = {
		ask(go) {
			if (!onSeoScreen(editor.view.get()) || !changedIds().length) return false;
			screen.leave(go);
			return true;
		},
		up() {
			const s = state.get();
			if (s.mode === 'review') screen.back();
			else if (s.mode === 'table') screen.leave();
		},
	};
	// Each time the screen opens (not back from its own picker), the edits kept for this tab come
	// back and are rebased on the listing as it is now.
	const opened = () => {
		state.set(fresh(restore()));
		rebased();
		void screen.refresh();
	};
	editor.view.subscribe((next, previous) => {
		if (next.level === 'seo' && !onSeoScreen(previous)) opened();
	});
	// Loaded straight onto the screen: the server rendered it with no edits (it has no tab storage),
	// so the kept edits come back only once the page has hydrated, when the table calls `wake`.
	let asleep = editor.view.get().level === 'seo';
	screen.wake = () => {
		if (!asleep) return;
		asleep = false;
		opened();
	};
	all.set(editor, screen);
	return screen;
}

type Answer = { ok: true } | ({ ok: false; status: number; error: string } & Pick<SeoApplyRefusal, 'code' | 'held' | 'rows'>);

async function post(editor: Editor, body: SeoApplyRequest): Promise<Answer> {
	const headers: Record<string, string> = { 'Content-Type': 'application/json', Accept: 'application/json' };
	if (editor.liveSession) headers[TAB_HEADER] = editor.liveSession.tab;
	let response: Response;
	try {
		response = await fetch(ENDPOINTS.seo, { method: 'POST', headers, body: JSON.stringify(body) });
	} catch {
		return { ok: false, status: 0, error: "The server can't be reached. Nothing was applied; your changes are still here. Try again in a moment.", code: 'offline' };
	}
	const said = (await response.json().catch(() => ({}))) as SeoApplyRefusal;
	if (response.status === 401 && editor.liveSession) editor.liveState.update({ signedOut: said as never });
	if (!response.ok) return { ok: false, status: response.status, error: said.error ?? `The server said no (${response.status}).`, code: said.code, held: said.held, rows: said.rows };
	return { ok: true };
}
