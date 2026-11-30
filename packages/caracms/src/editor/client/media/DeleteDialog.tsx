/**
 * Delete in the library (media library Decisions 11 to 15; the mockup's #confirm,
 * #confirm-file, #confirm-several, #refused-published, #refused-unsent, #refused-retry).
 *
 * - **One confirm, in the danger tone**: what's going (the name, or the count and total
 *   size), that it can't be undone, and the true way back (upload the same file again and it
 *   gets the same address). A file's adds that its address stops working.
 * - **Unsent edits** (Decision 13) and **"try again in a moment"** are a note inside the
 *   confirm; unsent edits disable its button until the bar says Kept, as Replace… does.
 * - **One item the server kept because it's still used** (in a draft, or only on the
 *   published site, which the listing can't know) is a warning dialog with a link to the page.
 * - **Several**: each is judged on its own; what went is a toast, what stayed is a note at
 *   the top of the several-selected panel, still selected (store.ts → remove).
 */
import { useEffect, useState } from 'react';
import { fileAddress } from '../../../files.ts';
import { useEditor, useStore } from '../context.tsx';
import { closeDialog, Frame, openDialog } from '../documents/dialogs.tsx';
import { FileTile } from '../pane/levels/MediaLevel.tsx';
import { Icon } from '../shell/Icons.tsx';
import { createStore } from '../state/store.ts';
import type { KeepStatus } from '../state/keeper.ts';
import type { LibraryFile, LibraryImage } from '../../types.ts';
import { fileSize, mediaFor, type KeptItem } from './store.ts';

const kept = createStore<KeepStatus>({ state: 'kept', error: null });
const returnToDelete = () => document.querySelector<HTMLElement>('#side [data-act="media-delete"]');

export function MediaDeleteDialog({ keys }: { keys: string[] }) {
	const editor = useEditor();
	const media = mediaFor(editor);
	// The items as they were when the dialog opened: a delete takes them out of the lists under it.
	const [items] = useState<(LibraryImage | LibraryFile)[]>(() => {
		const all = [...(media.images.get().list ?? []), ...(media.files.get().list ?? [])];
		return keys.map((key) => all.find((x) => x.key === key)).filter((x): x is LibraryImage | LibraryFile => !!x);
	});
	const keep = useStore(editor.keeper?.status ?? kept, (k) => k.state);
	const [busy, setBusy] = useState(false);
	const [blocked, setBlocked] = useState<string | null>(null);
	const [failed, setFailed] = useState<string | null>(null);

	useEffect(() => {
		if (blocked && keep === 'kept') setBlocked(null);
	}, [keep, blocked]);

	const n = items.length;
	const x = items[0];
	if (!x) return null;
	const file = x.kind === 'file';
	const many = file ? 'files' : 'images';
	const bytes = items.reduce((sum, y) => sum + (y.bytes ?? 0), 0);

	const go = async () => {
		setBusy(true);
		setFailed(null);
		const answer = await media.remove(items.map((y) => y.key));
		setBusy(false);
		if (!answer.ok) {
			if (answer.code === 'unsent') setBlocked(answer.error);
			else setFailed(answer.error);
			return;
		}
		const { deleted, kept: stayed } = answer.outcome;
		if (n === 1 && stayed.length === 1) {
			const one = stayed[0]!;
			if ((one.reason === 'published' || one.reason === 'used') && one.usedIn?.length) openDialog(editor, { kind: 'media-delete-refused', kept: one });
			else setFailed(one.message);
			return;
		}
		closeDialog(editor);
		if (deleted.length) {
			const text = deleted.length === 1 ? `Deleted ${items.find((y) => y.key === deleted[0])?.name ?? 'it'}` : `Deleted ${deleted.length} ${many}`;
			editor.toast(text, 'trash');
			editor.announce(stayed.length ? `${text}. ${stayed.length} kept.` : text);
		}
	};

	const strip = items.slice(0, n > 8 ? 7 : 8);
	return (
		<Frame alert label="media-delete" describedBy="dlg-d" returnTo={returnToDelete}>
			<div className="icon-h" style={{ background: 'var(--status-danger-wash)', color: 'var(--status-danger)' }}>
				<Icon name="trash" />
			</div>
			<h2 id="dlg-h">{n === 1 ? `Delete ${x.name}?` : `Delete ${n} ${many}?`}</h2>
			<p id="dlg-d">{n === 1 ? 'It’s removed from the library for good. This can’t be undone.' : `${n} ${many}, ${fileSize(bytes)} in all, are removed from the library for good. This can’t be undone.`}</p>
			{n === 1 ? (
				<div className="dl-item">
					{file ? (
						<FileTile />
					) : (
						<span className="ph">
							<img className="ph-img" src={(x as LibraryImage).thumbnail} alt="" />
						</span>
					)}
					<span className="ft">
						<b>{x.name}</b>
						<small>{[file ? (x as LibraryFile).type : (x as LibraryImage).w && (x as LibraryImage).h ? `${(x as LibraryImage).w} × ${(x as LibraryImage).h}` : '', fileSize(x.bytes)].filter(Boolean).join(' · ')}</small>
					</span>
				</div>
			) : file ? (
				<div className="dl-names">
					{items.slice(0, 6).map((y) => (
						<div key={y.key}>{y.name}</div>
					))}
					{n > 6 ? <div>and {n - 6} more</div> : null}
				</div>
			) : (
				<div className="dl-strip" aria-hidden="true">
					{strip.map((y) => (
						<span key={y.key} className="ph">
							<img className="ph-img" src={(y as LibraryImage).thumbnail} alt="" />
						</span>
					))}
					{n > strip.length ? <span className="more">+{n - strip.length}</span> : null}
				</div>
			)}
			{file ? (
				<p className="dl-back">
					{n === 1 ? (
						<>
							Its address stops working:{' '}
							<span className="mono">
								{editor.site.host}
								{fileAddress(x.key)}
							</span>
							. So does any link to it from outside the site, in an email or on another website.
						</>
					) : (
						'Their addresses stop working, and so does any link to them from outside the site, in an email or on another website.'
					)}
				</p>
			) : null}
			<p className="dl-back">{n === 1 ? 'To bring it back: upload the same file again and it gets the same address.' : 'To bring one back: upload the same file again and it gets the same address.'}</p>
			{blocked ? (
				<div className="note warn" role="alert" data-delete-blocked="">
					<Icon name="warn" />
					<div>
						<b>{blocked}</b>
						<p>Delete can start once {blocked.includes('changes') ? 'they have' : 'it has'}, when the bar says Kept.</p>
					</div>
				</div>
			) : null}
			{failed ? (
				<div className="note danger" role="alert" data-delete-failed="">
					<Icon name="warn" />
					<div>
						<b>Nothing was deleted</b>
						<p>{failed}</p>
					</div>
				</div>
			) : null}
			<div className="acts">
				<button type="button" className="btn" data-act="media-delete-cancel" onClick={() => closeDialog(editor)}>
					Cancel
				</button>
				<button type="button" className="btn danger" data-act="media-delete-go" disabled={busy || !!blocked} onClick={() => void go()}>
					{failed ? 'Try again' : n === 1 ? 'Delete' : `Delete ${n}`}
				</button>
			</div>
		</Frame>
	);
}

/** One item the server kept: still used in a draft, or still on the published site (Decision 14a). */
export function MediaDeleteRefused({ kept: item }: { kept: KeptItem }) {
	const editor = useEditor();
	const documents = useStore(editor.documents);
	const published = item.reason === 'published';
	const uses = item.usedIn ?? [];
	const labelOf = (u: { collection: string; path: string; title: string }) => documents.find((d) => d.collection === u.collection && d.path === u.path)?.label ?? u.title;
	const first = uses[0] ? labelOf(uses[0]) : 'a page';
	const where = uses.length > 1 ? `${first} and ${uses.length - 1} more` : first;
	const iconOf = (collection: string) => (collection === 'settings' ? 'gear' : collection === 'shared' ? 'shared' : editor.site.collections.find((c) => c.name === collection)?.kind === 'fields' ? 'case' : 'page');
	return (
		<Frame alert label="media-delete-refused" describedBy="dlg-d" returnTo={returnToDelete}>
			<div className="icon-h" style={{ background: 'var(--status-warning-wash)', color: 'var(--status-warning)' }}>
				<Icon name="warn" />
			</div>
			<h2 id="dlg-h">
				{item.name} {published ? 'is still on the published site' : 'is still used'}
			</h2>
			<p id="dlg-d">
				{published ? `No draft uses it now, but the published site still shows it, on ${where}. Publish first, then delete it.` : `It’s on ${where}, so it wasn’t deleted. Remove it there first, then delete it.`}
			</p>
			<div className="dlg-list">
				{uses.map((u) => {
					const doc = documents.find((d) => d.collection === u.collection && d.path === u.path);
					return (
						<button
							key={`${u.collection}/${u.path}`}
							type="button"
							className="drow"
							data-doc={`${u.collection}/${u.path}`}
							disabled={!doc}
							onClick={() => {
								closeDialog(editor);
								void editor.openDocument({ collection: u.collection, path: u.path });
							}}
						>
							<Icon name={iconOf(u.collection)} />
							<span className="nm">{labelOf(u)}</span>
							<span className="meta">{published ? 'On the published site' : doc?.url ? <span className="mono">{doc.url}</span> : null}</span>
							<Icon name="chev-r" size="sm" />
						</button>
					);
				})}
			</div>
			<div className="acts">
				<button type="button" className="btn ink" data-act="media-delete-ok" onClick={() => closeDialog(editor)}>
					OK
				</button>
			</div>
		</Frame>
	);
}
