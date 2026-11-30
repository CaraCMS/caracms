/**
 * The sidebar beside the library on the stage (media library Decision 2; the mockup's #grid,
 * #several, #bulk-result, #local): the detail panel. Nothing selected: the summary (how many
 * of each, what's stored, the one line about originals). Several selected: how many, their
 * total size, Delete. One selected is the item's own level (MediaLevel.tsx, FileLevel.tsx),
 * which takes `DeleteBlock` from here.
 *
 * **Delete is offered only where the listing says Unused** (Decision 14): on a used item it's
 * disabled and says why; a clip, an odd-shaped key and local mode on a real bucket have no
 * Delete and one line saying so. The server decides either way.
 */
import type { ReactNode } from 'react';
import { useEditor, useStore } from '../../context.tsx';
import { openDialog } from '../../documents/dialogs.tsx';
import { deletable, isClip, isUsed, itemBytes, itemId, itemName, totalSize, type LibItem, type LibTab } from '../../media/library-view.ts';
import { clipStill, fileSize, mediaFor } from '../../media/store.ts';
import { Icon } from '../../shell/Icons.tsx';
import { DELETE_LOCAL_MESSAGE, type LibraryFile, type LibraryImage } from '../../../types.ts';
import { CurrentHead, DocumentsTab, GlobalNotes, LevelTab, RecentStrip, Trail } from '../parts.tsx';
import { FileTile } from './MediaLevel.tsx';

const NOUN: Record<LibTab, [string, string]> = { images: ['image', 'images'], clips: ['clip', 'clips'], files: ['file', 'files'] };
const TAB_LABEL: Record<LibTab, string> = { images: 'Images', clips: 'Clips', files: 'Files' };
const TAB_ICON: Record<LibTab, string> = { images: 'image', clips: 'film', files: 'files' };
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export const ODD_KEY_WHY = "It came in with an old import, under an address Delete doesn't handle, so it can't be deleted here.";
export const CLIP_WHY = "Clips can't be deleted yet.";

/** Decision 14's sentence: why Delete is off on a used item. */
export function usedWhy(x: LibraryImage | LibraryFile): string {
	const pages = x.usedIn.filter((u) => u.collection !== 'settings').length;
	const inSettings = x.usedIn.some((u) => u.collection === 'settings');
	const where = pages && inSettings ? `${plural(pages, 'page')} and Site Settings` : pages ? plural(pages, 'page') : 'Site Settings';
	if (x.kind === 'file') return `Linked from ${where}. Remove the links there first.`;
	return `${x.usedIn.length === 1 && inSettings ? 'Used in' : 'Used on'} ${where}. Remove it there first.`;
}

function Why({ why, children }: { why: string; children: string }) {
	return (
		<p className="del-why" data-why={why}>
			<Icon name="info" size="sm" />
			<span>{children}</span>
		</p>
	);
}

/** An item's Delete: the button (for the level's action row) and the line under it. Either may be null. */
export function useDeleteBlock(x: LibItem): { button: ReactNode; why: ReactNode } {
	const editor = useEditor();
	const canDelete = useStore(mediaFor(editor).canDelete);
	if (isClip(x)) return { button: null, why: <Why why="clip">{CLIP_WHY}</Why> };
	if (!canDelete) return { button: null, why: <Why why="local">{DELETE_LOCAL_MESSAGE}</Why> };
	if (!x.deletable) return { button: null, why: <Why why="odd">{ODD_KEY_WHY}</Why> };
	if (isUsed(x)) {
		return {
			button: (
				<button type="button" className="btn sm del" disabled aria-describedby="del-why" data-act="media-delete">
					<Icon name="trash" size="sm" />
					Delete…
				</button>
			),
			why: (
				<p className="del-why" id="del-why" data-why="used">
					{usedWhy(x)}
				</p>
			),
		};
	}
	return {
		button: (
			<button type="button" className="btn sm del" data-act="media-delete" onClick={() => openDialog(editor, { kind: 'media-delete', keys: [x.key] })}>
				<Icon name="trash" size="sm" />
				Delete…
			</button>
		),
		why: null,
	};
}

export function Thumb({ item }: { item: LibItem }) {
	if (isClip(item)) return <span className="ph">{item.playbackId ? <img className="ph-img" src={clipStill(item.playbackId, 0)} alt="" loading="lazy" /> : null}</span>;
	if (item.kind === 'file') return <FileTile />;
	return (
		<span className="ph">
			<img className="ph-img" src={item.thumbnail} alt="" loading="lazy" />
		</span>
	);
}

/** Nothing selected: the library's summary. */
export function LibrarySummary() {
	const editor = useEditor();
	const media = mediaFor(editor);
	const images = useStore(media.images);
	const clips = useStore(media.clips);
	const files = useStore(media.files);
	const canDelete = useStore(media.canDelete);
	const lists: Record<LibTab, LibItem[] | null> = { images: images.list, clips: clips.list, files: files.list };
	const total = (images.list?.length ?? 0) + (clips.list?.length ?? 0) + (files.list?.length ?? 0);
	const bytes = (list: LibItem[] | null) => (list ?? []).reduce((sum, x) => sum + (itemBytes(x) ?? 0), 0);
	const imageBytes = bytes(images.list);
	const fileBytes = bytes(files.list);
	const stored = imageBytes + fileBytes;
	const setTab = (tab: LibTab) => editor.view.update({ media: { ...(editor.view.get().media ?? { pick: null, item: null, tab }), tab, item: null } });
	return (
		<>
			<Trail>
				<DocumentsTab />
				<CurrentHead
					back={{ label: 'Back to documents', onClick: () => editor.goTo('documents') }}
					title="Media"
					chips={!images.unset && (images.list || clips.list) ? <span className="n-chip">{total}</span> : null}
					sub="Images, clips and files, for every page"
				/>
			</Trail>
			<div className="side-body" data-media-mode="browse" data-lib-summary="">
				<GlobalNotes />
				{images.unset ? (
					<p className="field-help">Nothing to show until media is set up. The rest of the editor works meanwhile.</p>
				) : (
					<>
						<p className="sec-h">In the library</p>
						<div className="lib-sum">
							{(['images', 'clips', 'files'] as LibTab[]).map((tab) => {
								const list = lists[tab];
								const unused = (list ?? []).filter((x) => (!isClip(x) || x.ready) && !isUsed(x)).length;
								return (
									<button key={tab} type="button" className="drow" data-lib-tab={tab} onClick={() => setTab(tab)}>
										<Icon name={TAB_ICON[tab]} />
										<span className="nm">{TAB_LABEL[tab]}</span>
										<span className="meta">{list?.length ? `${unused} unused` : ''}</span>
										<span className="cnt">{list ? list.length : ''}</span>
									</button>
								);
							})}
						</div>
						<p className="sec-h">Stored</p>
						<div className="stored" data-lib-stored="">
							<b>{stored ? totalSize(stored) : 'Nothing yet'}</b>
							<small>{stored ? `Images ${totalSize(imageBytes)} · files ${totalSize(fileBytes)}. Clips are kept by Mux.` : 'Uploads show here as they arrive.'}</small>
						</div>
						<div className="note">
							<Icon name="image" />
							<div>
								<b>Originals are kept as uploaded.</b>
								<p>Visitors get resized copies.</p>
							</div>
						</div>
						<p className="sec-h">Deleting</p>
						{canDelete ? (
							<>
								<p className="field-help">
									Only what nothing uses can go: no page, draft or setting, and not the published site.{' '}
									<button type="button" className="linkbtn" data-act="lib-show-unused" onClick={() => media.setLib({ show: 'unused' })}>
										Show unused
									</button>
								</p>
								<p className="kb-hint">
									<kbd>⌘</kbd> or <kbd>Shift</kbd> click selects several · <kbd>Esc</kbd> clears
								</p>
							</>
						) : (
							<Why why="local">{DELETE_LOCAL_MESSAGE}</Why>
						)}
					</>
				)}
			</div>
			<RecentStrip />
		</>
	);
}

/** Several selected (or a bulk delete's result, with what stayed still selected). */
export function SeveralSelected() {
	const editor = useEditor();
	const media = mediaFor(editor);
	const tab = useStore(editor.view, (v) => v.media?.tab ?? 'images');
	const lib = useStore(media.lib);
	const canDelete = useStore(media.canDelete);
	const documents = useStore(editor.documents);
	// Subscribed so the panel follows the lists a delete or a refetch changes.
	useStore(media.images);
	useStore(media.files);
	const items = media.shown(tab).filter((x) => lib.sel.includes(itemId(x)));
	const [one, many] = NOUN[tab];
	const n = items.length;
	const bytes = items.reduce((sum, x) => sum + (itemBytes(x) ?? 0), 0);
	const can = items.filter((x) => deletable(x, canDelete));
	const used = items.filter(isUsed);
	const odd = items.filter((x) => !isClip(x) && !x.deletable && !isUsed(x));
	const count = (tab === 'images' ? media.images.get().list : tab === 'files' ? media.files.get().list : media.clips.get().list)?.length;
	const result = lib.result;
	const why: string[] = [];
	if (used.length) why.push(`${used.length === n ? (n === 2 ? 'Both are' : 'All are') : `${used.length} ${used.length === 1 ? 'is' : 'are'}`} used, so ${used.length === 1 ? 'it stays' : 'they stay'}.`);
	if (odd.length) why.push(`${odd.length === 1 ? '1 came' : `${odd.length} came`} in with an old import and can't be deleted here.`);
	const shown = items.slice(0, n > 12 ? 11 : 12);
	return (
		<>
			<Trail>
				<DocumentsTab />
				<LevelTab name="Media" kind={TAB_LABEL[tab]} count={count === undefined ? undefined : String(count)} onClick={() => media.clearSelection()} />
				<CurrentHead back={{ label: 'Clear the selection', onClick: () => media.clearSelection() }} crumb="Media" title={`${n} selected`} sub={`${plural(n, one, many)} · ${fileSize(bytes)} in all`} />
			</Trail>
			<div className="side-body" data-media-mode="browse" data-lib-several={n}>
				<GlobalNotes />
				{result ? (
					<div className="note warn" role="status" data-delete-result="">
						<Icon name="warn" />
						<div>
							<b>
								{result.deleted.length} deleted. {result.kept.length} kept
							</b>
							<p>Each was checked on its own. {result.kept.length === 1 ? 'This one stays' : 'These stay'}, still selected:</p>
							<ul className="kept">
								{result.kept.map((k) => (
									<li key={k.key} data-kept={k.reason}>
										<b>{k.name}</b>
										<span>
											{k.reason === 'published' ? (
												'still on the published site: publish first'
											) : k.reason === 'used' && k.usedIn?.length ? (
												<>
													still used on{' '}
													<button type="button" className="linkbtn" onClick={() => void editor.openDocument({ collection: k.usedIn![0]!.collection, path: k.usedIn![0]!.path })}>
														{documents.find((d) => d.collection === k.usedIn![0]!.collection && d.path === k.usedIn![0]!.path)?.label ?? k.usedIn[0]!.title}
													</button>
													{k.usedIn.length > 1 ? ` and ${k.usedIn.length - 1} more` : ''}
												</>
											) : (
												k.message
											)}
										</span>
									</li>
								))}
							</ul>
						</div>
					</div>
				) : null}
				{tab !== 'files' && n > 0 ? (
					<div className="sel-mosaic" aria-hidden="true">
						{shown.map((x) => (
							<Thumb key={itemId(x)} item={x} />
						))}
						{n > shown.length ? <span className="more">+{n - shown.length}</span> : null}
					</div>
				) : null}
				<dl className="kv">
					<dt>Selected</dt>
					<dd>{plural(n, one, many)}</dd>
					<dt>Size</dt>
					<dd>{fileSize(bytes)} in all</dd>
					<dt>In use</dt>
					<dd>
						{used.length} used · {n - used.length} unused
					</dd>
				</dl>
				<div className="sel-acts">
					<button type="button" className="btn sm ghost" data-act="lib-clear" onClick={() => media.clearSelection()}>
						Clear selection
					</button>
					{canDelete ? (
						<button
							type="button"
							className="btn sm del"
							data-act="media-delete"
							disabled={can.length === 0}
							onClick={() => openDialog(editor, { kind: 'media-delete', keys: can.map(itemId) })}
						>
							<Icon name="trash" size="sm" />
							{can.length === n || can.length === 0 ? `Delete ${n}…` : `Delete ${can.length}…`}
						</button>
					) : null}
				</div>
				{!canDelete ? (
					<Why why="local">{DELETE_LOCAL_MESSAGE}</Why>
				) : why.length ? (
					<p className="del-why" data-why="some">
						{why.join(' ')}
						{can.length && can.length < n ? ` Delete takes the other ${can.length}.` : ''}
					</p>
				) : null}
				<p className="kb-hint">
					<kbd>⌘</kbd> click adds or removes one · <kbd>Shift</kbd> click a range · <kbd>Esc</kbd> clears
				</p>
				<p className="sec-h">Selected</p>
				<div className="sel-list">
					{items.map((x) => (
						<button key={itemId(x)} type="button" className="drow" title={itemName(x)} data-sel={itemId(x)} onClick={() => media.select(itemId(x))}>
							<Thumb item={x} />
							<span className="nm">{itemName(x)}</span>
							<span className={`meta${isUsed(x) ? ' used' : ''}`}>
								{isUsed(x) ? `${!isClip(x) && x.kind === 'file' ? 'Linked from' : 'Used on'} ${x.usedIn.length}` : !isClip(x) && !x.deletable ? 'Old import' : fileSize(itemBytes(x))}
							</span>
						</button>
					))}
				</div>
			</div>
			<RecentStrip />
		</>
	);
}
