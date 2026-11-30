/**
 * The library on the stage (media library Decisions 1 to 8; the mockup's #grid, #one,
 * #several, #sort-name, #find, #find-none, #unused, #uploading, #just-added, #drop, #clips,
 * #files, #empty, #unset): Site-wide → Media takes the preview's place, as a flat
 * collection's table does (shell/Stage.tsx → `is-lib`). The sidebar stays beside it as the
 * detail panel (pane/levels/MediaLevel.tsx). A slot's picker never comes here: it stays
 * in the sidebar with the page on the stage.
 *
 * - **The toolbar**: the tabs with their counts, find by name, order, show, Upload…. What
 *   they do to the list is library-view.ts's; nothing is fetched by any of them.
 * - **Selecting** (Decision 5): a click selects one; the tile's checkbox, ⌘/Ctrl-click and
 *   Shift-click several; Esc or a click on empty space clears; ⌘/Ctrl-A takes all that's
 *   listed. Arrow keys move, Shift with them extends, Space toggles, Enter selects. Clips
 *   select one at a time. A selected tile is a wash and a full ring, and nothing moves.
 * - **The whole library is the drop target** (Decision 6). What this tab uploaded sits
 *   first as "Just added" until the library is left, an image with its size line (Decision 9).
 * - **No paging and no skeletons** (Decision 8): the last-known list shows while it's read
 *   again, and a thumbnail is fetched when it scrolls near (`loading="lazy"`).
 */
import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import { useEditor, useStore } from '../context.tsx';
import { extOf, fmtDur, useDrop } from '../fields/MediaField.tsx';
import { FileTile, rowDate, timeZoneOf, UnsetNote, UploadButton } from '../pane/levels/MediaLevel.tsx';
import { Icon } from '../shell/Icons.tsx';
import type { LibraryClip, LibraryFile, LibraryImage } from '../../types.ts';
import { isClip, isReady, itemId, orderFor, type LibItem, type LibOrder, type LibShow, type LibTab } from './library-view.ts';
import { clipStill, fileSize, mediaFor, type MediaUpload } from './store.ts';

const TABS: [LibTab, string][] = [
	['images', 'Images'],
	['clips', 'Clips'],
	['files', 'Files'],
];
const NOUN: Record<LibTab, [string, string]> = { images: ['image', 'images'], clips: ['clip', 'clips'], files: ['file', 'files'] };
const tabOfUpload = (u: MediaUpload): LibTab => (u.kind === 'clip' ? 'clips' : u.kind === 'file' ? 'files' : 'images');

/** Decision 9: said once, on a finished upload and beside an image's size. */
export const ORIGINALS_LINE = 'Visitors get resized copies.';

export function LibraryStage() {
	const editor = useEditor();
	const media = mediaFor(editor);
	const tab = useStore(editor.view, (v) => v.media?.tab ?? 'images');
	const images = useStore(media.images);
	const clips = useStore(media.clips);
	const files = useStore(media.files);
	const uploads = useStore(media.uploads);
	const refused = useStore(media.refused);
	const lib = useStore(media.lib);
	const fresh = useStore(media.libFresh);
	const canDelete = useStore(media.canDelete);
	const drop = useDrop((list) => media.upload(list));
	const scroll = useRef<HTMLDivElement>(null);
	// The roving tab stop: the tile the arrow keys are on.
	const [focus, setFocus] = useState<string | null>(null);

	const lists: Record<LibTab, LibItem[] | null> = { images: images.list, clips: clips.list, files: files.list };
	const all = lists[tab] ?? [];
	const total = (images.list?.length ?? 0) + (clips.list?.length ?? 0) + (files.list?.length ?? 0);
	const loaded = images.list !== null && clips.list !== null;
	const libUploads = uploads.filter((u) => !u.slot);
	const empty = !images.unset && loaded && total === 0 && libUploads.length === 0 && refused.length === 0;
	const tools = !images.unset && !empty;
	// `fresh` and the lists are read through the store, so this follows them (they're subscribed above).
	void fresh;
	const shown = media.shown(tab);
	const ups = libUploads.filter((u) => tabOfUpload(u) === tab);
	const ids = shown.filter(isReady).map(itemId);
	const multi = tab !== 'clips' && canDelete;
	const order = orderFor(tab, lib.order);
	const narrowed = !!lib.q.trim() || lib.show !== 'all';
	const [one, many] = NOUN[tab];
	const label = TABS.find(([v]) => v === tab)![1];
	const stop = focus && ids.includes(focus) ? focus : lib.anchor && ids.includes(lib.anchor) ? lib.anchor : (ids[0] ?? null);

	const setTab = (next: LibTab) => {
		if (next === tab) return;
		editor.view.update({ media: { ...(editor.view.get().media ?? { pick: null, item: null, tab }), tab: next, item: null } });
	};
	// A new tab starts at its top.
	useEffect(() => {
		if (scroll.current) scroll.current.scrollTop = 0;
	}, [tab]);

	const focusItem = (id: string) => {
		setFocus(id);
		requestAnimationFrame(() => {
			const el = scroll.current?.querySelector<HTMLElement>(`[data-id="${CSS.escape(id)}"]`);
			el?.focus();
			el?.scrollIntoView({ block: 'nearest' });
		});
	};

	const onItemClick = (id: string, event: MouseEvent) => {
		setFocus(id);
		media.select(id, { meta: event.metaKey || event.ctrlKey, shift: event.shiftKey, checkbox: !!(event.target as HTMLElement).closest('[data-cb]') });
	};

	const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
		const target = event.target as HTMLElement;
		const typing = target.tagName === 'INPUT' || target.tagName === 'SELECT' || target.tagName === 'TEXTAREA';
		if (event.key === 'Escape' && !typing) {
			if (lib.sel.length || lib.result) {
				event.preventDefault();
				media.clearSelection();
			}
			return;
		}
		if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'a' && !typing && multi && ids.length) {
			event.preventDefault();
			media.selectAll();
			return;
		}
		const el = target.closest<HTMLElement>('[role="option"][data-id]');
		if (!el) return;
		const i = ids.indexOf(el.dataset.id!);
		if (i < 0) return;
		if (event.key === ' ') {
			event.preventDefault();
			media.select(ids[i]!, { checkbox: multi });
			return;
		}
		if (event.key === 'Enter') {
			event.preventDefault();
			media.select(ids[i]!);
			return;
		}
		const grid = el.parentElement;
		const cols = tab === 'files' || !grid ? 1 : Math.max(1, getComputedStyle(grid).gridTemplateColumns.split(' ').length);
		const moves: Record<string, number> = { ArrowRight: i + 1, ArrowLeft: i - 1, ArrowDown: i + cols, ArrowUp: i - cols, Home: 0, End: ids.length - 1 };
		if (!(event.key in moves)) return;
		event.preventDefault();
		const j = Math.max(0, Math.min(ids.length - 1, moves[event.key]!));
		if (event.shiftKey && multi) {
			const from = lib.anchor && ids.includes(lib.anchor) ? ids.indexOf(lib.anchor) : i;
			if (!lib.anchor || !ids.includes(lib.anchor)) media.select(ids[i]!);
			media.selectRange(ids.slice(Math.min(from, j), Math.max(from, j) + 1));
		}
		focusItem(ids[j]!);
	};

	let body;
	if (images.unset) {
		body = (
			<div className="lib-center">
				<div className="lib-unset">
					<UnsetNote sentence={images.unset.error} />
				</div>
			</div>
		);
	} else if (empty) {
		body = (
			<div className="lib-center">
				<div className="lib-invite" data-library-empty="">
					<Icon name="upload" />
					<b>Nothing in the library yet</b>
					<span>Drop images, clips or files anywhere here, or upload them. Everything uploaded is ready for every page.</span>
					<UploadButton className="btn ink" />
					<span className="fine">Images up to 40 MB and 50 megapixels. Files: PDF, Word, Excel, PowerPoint, CSV or Zip.</span>
				</div>
			</div>
		);
	} else {
		const none = shown.length === 0 && ups.length === 0;
		const listClass = `${lib.sel.length >= 2 ? ' is-multi' : ''}${multi ? '' : ' no-cb'}`;
		const aria = { role: 'listbox', 'aria-multiselectable': multi, 'aria-label': label, 'data-lib-list': tab } as const;
		body = (
			<div
				className="lib-scroll"
				ref={scroll}
				data-lib-scroll=""
				onClick={(e) => {
					// A click on empty space clears (Decision 5): the scroller itself, or the gaps of the grid.
					const target = e.target as HTMLElement;
					if (target === e.currentTarget || target.hasAttribute('data-lib-list')) media.clearSelection();
				}}
			>
				{refused.length ? (
					<div className="refused" role="alert">
						{refused.map((r) => (
							<div key={r.id} className="note danger has-x">
								<Icon name="warn" />
								<div>
									<b>{r.name}</b>
									<p>{r.message}</p>
								</div>
								<button type="button" className="ib" aria-label="Dismiss" onClick={() => media.dismissRefused(r.id)}>
									<Icon name="x" size="sm" />
								</button>
							</div>
						))}
					</div>
				) : null}
				{tab === 'clips' && clips.unset ? (
					<div className="lib-none">
						<UnsetNote sentence={clips.unset.error} />
					</div>
				) : lists[tab] === null ? null : none ? (
					<NoHits tab={tab} all={all.length} q={lib.q.trim()} show={lib.show} onClearFind={() => media.setLib({ q: '' })} onShowAll={() => media.setLib({ show: 'all' })} />
				) : tab === 'files' ? (
					<div className={`lfiles${listClass}`} {...aria}>
						<div className="lf-h" aria-hidden="true">
							<span />
							<span />
							<span className="c">Name</span>
							<span className="c">Type</span>
							<span className="c r">Size</span>
							<span className="c">Uploaded</span>
							<span className="c">Used</span>
						</div>
						{ups.map((u) => (
							<UploadRow key={u.id} upload={u} onDismiss={() => media.dismissUpload(u.id)} />
						))}
						{(shown as LibraryFile[]).map((x) => (
							<FileRowOnStage key={x.key} file={x} selected={lib.sel.includes(x.key)} fresh={fresh.has(x.key)} tabStop={stop === x.key} zone={timeZoneOf(editor)} onClick={(e) => onItemClick(x.key, e)} />
						))}
					</div>
				) : (
					<div className={`lgrid${tab === 'clips' ? ' clips' : ''}${listClass}`} {...aria}>
						{ups.map((u) => (
							<UploadTile key={u.id} upload={u} onDismiss={() => media.dismissUpload(u.id)} />
						))}
						{(shown as (LibraryImage | LibraryClip)[]).map((x) => {
							const id = itemId(x);
							return isClip(x) ? (
								<ClipTile key={id} clip={x} selected={lib.sel.includes(id)} fresh={fresh.has(id)} tabStop={stop === id} onClick={(e) => onItemClick(id, e)} />
							) : (
								<ImageTile key={id} image={x} selected={lib.sel.includes(id)} fresh={fresh.has(id)} tabStop={stop === id} onClick={(e) => onItemClick(id, e)} />
							);
						})}
					</div>
				)}
			</div>
		);
	}

	const orders: [LibOrder, string][] =
		tab === 'clips'
			? [
					['new', 'Newest first'],
					['name', 'Name'],
				]
			: [
					['new', 'Newest first'],
					['name', 'Name'],
					['big', 'Largest first'],
				];
	const shows: [LibShow, string][] = [
		['all', 'All'],
		['used', 'Used'],
		['unused', 'Unused'],
	];

	return (
		<div className={`stage-lib${drop.over ? ' is-over' : ''}`} role="region" aria-label="Media library" data-library-stage={tab} onKeyDown={onKeyDown} {...drop.props}>
			<div className="ct-head lib-head">
				<div className="ct-title">
					<Icon name="media" />
					<h2>Media</h2>
					{tools && lists[tab] !== null ? (
						<span className="n-chip" data-lib-count="">
							{narrowed ? `${shown.length} of ${all.length} ${many}` : `${all.length} ${all.length === 1 ? one : many}`}
						</span>
					) : null}
					{tools ? <span className="ct-sub">Drop files anywhere here to upload them</span> : null}
				</div>
				{images.unset ? (
					<button type="button" className="btn sm" disabled>
						<Icon name="upload" size="sm" />
						Upload…
					</button>
				) : (
					<UploadButton />
				)}
				{tools ? (
					<div className="ct-tools lib-tools">
						<div className="mini-seg" role="radiogroup" aria-label="Show">
							{TABS.map(([v, l]) => (
								<button key={v} type="button" role="radio" aria-checked={tab === v} data-v={v} onClick={() => setTab(v)}>
									{l} <span className="n">{lists[v] ? lists[v]!.length : ''}</span>
								</button>
							))}
						</div>
						<div className="find">
							<Icon name="search" />
							<input
								className="input"
								type="search"
								placeholder={`Find in ${label}`}
								aria-label={`Find in ${label} by name`}
								data-filter="library"
								autoComplete="off"
								spellCheck={false}
								value={lib.q}
								onChange={(e) => media.setLib({ q: e.target.value })}
								onKeyDown={(e) => {
									if (e.key === 'Escape' && lib.q) {
										e.preventDefault();
										e.stopPropagation();
										media.setLib({ q: '' });
									}
								}}
							/>
						</div>
						<select className="input ct-filter ct-order" aria-label="Order" data-lib-order="" value={order} onChange={(e) => media.setLib({ order: e.target.value as LibOrder })}>
							{orders.map(([v, l]) => (
								<option key={v} value={v}>
									Order: {l}
								</option>
							))}
						</select>
						<select className={`input ct-filter${lib.show !== 'all' ? ' is-set' : ''}`} aria-label="Used or unused" data-lib-show="" value={lib.show} onChange={(e) => media.setLib({ show: e.target.value as LibShow })}>
							{shows.map(([v, l]) => (
								<option key={v} value={v}>
									Show: {l}
								</option>
							))}
						</select>
					</div>
				) : null}
			</div>
			<div className="lib-body">
				{body}
				<div className="lib-drop" aria-hidden="true">
					<div className="in">
						<Icon name="upload" />
						<b>Drop to upload</b>
						<span>Images and clips go to their tabs, files to Files.</span>
					</div>
				</div>
			</div>
		</div>
	);
}

function NoHits(props: { tab: LibTab; all: number; q: string; show: LibShow; onClearFind: () => void; onShowAll: () => void }) {
	const { tab, all, q, show } = props;
	const [, many] = NOUN[tab];
	const label = TABS.find(([v]) => v === tab)![1];
	if (!all) {
		return (
			<p className="no-hits lib-none" role="status">
				<b>No {many} yet</b>
				Upload or drop {tab === 'files' ? 'a file' : tab === 'clips' ? 'a clip' : 'an image'}.
			</p>
		);
	}
	if (q) {
		return (
			<p className="no-hits lib-none" role="status" data-lib-none="find">
				<b>
					Nothing in {label} matches “{q}”
				</b>
				{show === 'all' ? (
					<button type="button" className="linkbtn" data-act="lib-clear-find" onClick={props.onClearFind}>
						Clear the search
					</button>
				) : (
					<button type="button" className="linkbtn" data-act="lib-show-all" onClick={props.onShowAll}>
						Show all {all}
					</button>
				)}
			</p>
		);
	}
	return show === 'unused' ? (
		<p className="no-hits lib-none" role="status" data-lib-none="unused">
			<b>No unused {many}</b>
			Everything in {label} is used somewhere.
		</p>
	) : (
		<p className="no-hits lib-none" role="status" data-lib-none="used">
			<b>No {many} in use yet</b>
			<button type="button" className="linkbtn" data-act="lib-show-all" onClick={props.onShowAll}>
				Show all {all}
			</button>
		</p>
	);
}

const Checkbox = () => (
	<span className="lt-cb" data-cb="" aria-hidden="true">
		<Icon name="check" />
	</span>
);

interface TileProps {
	selected: boolean;
	fresh: boolean;
	tabStop: boolean;
	onClick: (event: MouseEvent) => void;
}

function ImageTile({ image: x, selected, fresh, tabStop, onClick }: TileProps & { image: LibraryImage }) {
	const dims = x.w && x.h ? `${x.w} × ${x.h}` : '';
	const n = x.usedIn.length;
	const size = fileSize(x.bytes);
	return (
		<div className="lt" role="option" aria-selected={selected} tabIndex={tabStop ? 0 : -1} data-id={x.key} title={`${x.name}${dims ? ` · ${dims}` : ''}`} onClick={onClick}>
			<span className="ph">
				<img className="ph-img" src={x.thumbnail} srcSet={`${x.thumbnail} 1x, ${x.thumbnail2x} 2x`} alt="" loading="lazy" decoding="async" draggable={false} />
			</span>
			<Checkbox />
			<span className="lt-nm">{x.name}</span>
			{fresh ? (
				<>
					<span className="lt-mt new">Just added</span>
					<span className="lt-note">
						{size ? `${size} original kept. ` : 'The original is kept. '}
						{ORIGINALS_LINE}
					</span>
				</>
			) : (
				<span className="lt-mt du">
					<span className="d">{dims}</span>
					<span className="u">{n ? `Used on ${n}` : 'Unused'}</span>
				</span>
			)}
		</div>
	);
}

function ClipTile({ clip: c, selected, fresh, tabStop, onClick }: TileProps & { clip: LibraryClip }) {
	const title = c.title ?? 'A clip';
	if (c.errored) {
		return (
			<div className="mfail" role="group" aria-label={`${title}, failed`} data-clip={c.id}>
				<span className="ph pending">
					<Icon name="warn" />
				</span>
				<div>
					<b>{title}</b>
					<p>{c.error}</p>
				</div>
			</div>
		);
	}
	if (!c.ready) {
		return (
			<div className="lt" aria-disabled="true" title="Mux is getting it ready to play" data-clip={c.id}>
				<span className="ph pending">
					<Icon name="film" />
					<span className="mbar busy">
						<i />
					</span>
				</span>
				<span className="lt-nm">{title}</span>
				<span className="lt-mt">Processing: under a minute</span>
			</div>
		);
	}
	const n = c.usedIn.length;
	const id = itemId(c);
	return (
		<div className="lt" role="option" aria-selected={selected} tabIndex={tabStop ? 0 : -1} data-id={id} data-clip={c.id} title={`${title} · ${fmtDur(c.duration)}`} onClick={onClick}>
			<span className="ph">
				{c.playbackId ? <img className="ph-img" src={clipStill(c.playbackId, 0)} alt="" loading="lazy" decoding="async" draggable={false} /> : null}
				<span className="pbadge">{fmtDur(c.duration)}</span>
			</span>
			<Checkbox />
			<span className="lt-nm">{title}</span>
			{fresh ? (
				<span className="lt-mt new">Just added</span>
			) : (
				<span className="lt-mt du">
					<span className="d">{fmtDur(c.duration)}</span>
					<span className="u">{n ? `Used on ${n}` : 'Unused'}</span>
				</span>
			)}
		</div>
	);
}

const upText = (u: MediaUpload) => (u.phase === 'proc' ? 'Processing: under a minute' : u.pct ? `Uploading${u.kind === 'clip' ? ' to Mux' : ''} · ${u.pct}%` : 'Waiting…');

function Failed({ upload: u, onDismiss }: { upload: MediaUpload; onDismiss: () => void }) {
	return (
		<div className="mfail" role="group" aria-label={`${u.name}, failed`} data-upload={u.id}>
			<span className="ph pending">
				<Icon name="warn" />
			</span>
			<div>
				<b>{u.name}</b>
				<p>{u.error}</p>
			</div>
			<button type="button" className="ib" aria-label="Dismiss" onClick={onDismiss}>
				<Icon name="x" size="sm" />
			</button>
		</div>
	);
}

function UploadTile({ upload: u, onDismiss }: { upload: MediaUpload; onDismiss: () => void }) {
	if (u.phase === 'failed') return <Failed upload={u} onDismiss={onDismiss} />;
	const bar = { ['--p' as string]: `${u.pct}%` };
	return (
		<div className="lt is-up" role="status" aria-label={`${u.name}: ${upText(u)}`} data-upload={u.id}>
			{u.preview ? (
				<span className="ph">
					<span className="ph-fade">
						<img className="ph-img" src={u.preview} alt="" />
					</span>
					<span className="mbar">
						<i style={bar} />
					</span>
				</span>
			) : (
				<span className="ph pending">
					{u.kind === 'clip' ? <Icon name="film" /> : extOf(u.name)}
					<span className={`mbar${u.phase === 'proc' ? ' busy' : ''}`}>
						<i style={bar} />
					</span>
				</span>
			)}
			<span className="lt-nm">{u.name}</span>
			<span className="lt-mt">{upText(u)}</span>
		</div>
	);
}

function UploadRow({ upload: u, onDismiss }: { upload: MediaUpload; onDismiss: () => void }) {
	if (u.phase === 'failed') return <Failed upload={u} onDismiss={onDismiss} />;
	return (
		<div className="lf is-up" role="status" aria-label={`${u.name}: ${upText(u)}`} data-upload={u.id}>
			<span />
			<FileTile />
			<span className="lf-nm">
				<b>{u.name}</b>
				<span className="mbar">
					<i style={{ ['--p' as string]: `${u.pct}%` }} />
				</span>
			</span>
			<span className="c">{extOf(u.name)}</span>
			<span className="c r">{fileSize(u.bytes)}</span>
			<span className="c">{upText(u)}</span>
			<span />
		</div>
	);
}

function FileRowOnStage({ file: x, selected, fresh, tabStop, zone, onClick }: TileProps & { file: LibraryFile; zone: string }) {
	const n = x.usedIn.length;
	return (
		<div className="lf" role="option" aria-selected={selected} tabIndex={tabStop ? 0 : -1} data-id={x.key} title={`${x.name} · ${x.type}`} onClick={onClick}>
			<Checkbox />
			<FileTile />
			<span className="lf-nm">
				<b>{x.name}</b>
				{fresh ? <small>Just added</small> : null}
			</span>
			<span className="c">{x.type}</span>
			<span className="c r">{fileSize(x.bytes)}</span>
			<span className="c">{rowDate(x.uploadedAt, zone)}</span>
			<span className="c">{n ? `Linked from ${n}` : 'Unused'}</span>
		</div>
	);
}
