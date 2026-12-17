/**
 * The SEO screen's pane, while the table has the stage: the running list of changed rows
 * (clicking one scrolls to it), then, after Review…, each changed document part by part, old
 * then new, with what Apply means. A refused Apply shows here, named.
 *
 * The buttons that move the changes forward (Cancel, Review…, Back, Apply) aren't here: what's
 * waiting to go forward sits bottom right in the bar, with the button that moves it, before
 * the waiting count and Publish (shell/SeoBar.tsx).
 */
import type { SeoImage } from '../../../../seo.ts';
import { displayName } from '../../../../live/messages.ts';
import type { SeoPart } from '../../../types.ts';
import { useEditor, useStore } from '../../context.tsx';
import { Avatar } from '../../live/marks.tsx';
import { thumbnailSrc } from '../../media/store.ts';
import { PART_NAME, PARTS, seoFor, type SeoNote, type SeoRow, type SeoScreen } from '../../seo/store.ts';
import { Icon } from '../../shell/Icons.tsx';
import { LevelTab, Trail } from '../parts.tsx';

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const andList = (parts: string[]) => (parts.length < 2 ? (parts[0] ?? '') : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`);

/** Scroll the table to a row and flash it. */
function goTo(id: string) {
	const row = document.querySelector<HTMLElement>(`[data-seo-screen] [data-row="${CSS.escape(id)}"]`);
	if (!row) return;
	row.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
	row.classList.remove('is-flash');
	void row.offsetWidth;
	row.classList.add('is-flash');
	row.querySelector<HTMLElement>('.cin')?.focus({ preventScroll: true });
}

/** What the review's lead says changes: "The site defaults and 2 pages change". */
export function seoLead(seo: SeoScreen, ids: readonly string[]): string {
	const defaults = ids.some((id) => seo.row(id)?.defaults);
	const pages = ids.length - (defaults ? 1 : 0);
	if (defaults) return pages ? `The site defaults and ${plural(pages, 'page', 'pages')} change` : 'The site defaults change';
	return pages === 1 ? '1 page changes' : `${pages} pages change`;
}

export function SeoLevel() {
	const editor = useEditor();
	const seo = seoFor(editor);
	const s = useStore(seo.state);
	const brand = useStore(editor.brand, (b) => b.name);
	const count = useStore(editor.documents, (d) => d.length);
	useStore(editor.marks);
	const reviewing = s.mode !== 'table';
	const busy = s.mode === 'applying';
	const ids = seo.changedIds();
	return (
		<>
			<Trail>
				<LevelTab name={brand} count={String(count)} onClick={() => seo.leave()} />
				{reviewing ? <LevelTab name="SEO" onClick={() => seo.back()} /> : null}
				<div className="cur">
					<div className="cur-row">
						{reviewing ? (
							<button type="button" className="ib" aria-label="Back to the table" disabled={busy} onClick={() => seo.back()}>
								<Icon name="chev-l" />
							</button>
						) : (
							<button type="button" className="ib" aria-label="Back to documents" onClick={() => seo.leave()}>
								<Icon name="chev-l" />
							</button>
						)}
						<div className="cur-title">
							<span className="t">
								<span>{reviewing ? 'Review' : 'SEO'}</span>
							</span>
							<span className="sub">{reviewing ? seoLead(seo, ids) : 'Nothing changes until you apply'}</span>
						</div>
					</div>
				</div>
			</Trail>
			{reviewing ? <Review ids={ids} /> : <Changes ids={ids} />}
		</>
	);
}

function whatChanged(seo: SeoScreen, row: SeoRow): string {
	const v = seo.values(row);
	const parts = seo.changedParts(row.id).map((p) => {
		const cleared = p === 'image' ? !!row.orig.image && !v.image : !!row.orig[p] && !v[p].trim();
		return cleared ? `${PART_NAME[p]} cleared` : PART_NAME[p];
	});
	return cap(andList(parts));
}

function Changes({ ids }: { ids: string[] }) {
	const editor = useEditor();
	const seo = seoFor(editor);
	const s = useStore(seo.state);
	const n = ids.length;
	return (
		<div className="side-body" data-seo="changes">
			{s.note ? <Note note={s.note} /> : null}
			{s.dropped.length ? (
				<div className="note warn tight" role="status" data-note="seo-dropped">
					<Icon name="warn" />
					<div>
						<b>{s.dropped.length === 1 ? 'A change was dropped' : `${s.dropped.length} changes were dropped`}</b>
						<p>
							{andList(s.dropped)} {s.dropped.length === 1 ? 'is' : 'are'} gone, moved or can’t be read any more, so what you typed there couldn’t be kept.
						</p>
					</div>
				</div>
			) : null}
			<h3 className="sec-h">
				Changes{n ? <> <span className="n">{n}</span></> : null}
			</h3>
			{n ? (
				<ul className="schg">
					{ids.map((id) => {
						const row = seo.row(id)!;
						const held = seo.heldBy(row);
						return (
							<li key={id} className={s.linked === id ? 'is-linked' : undefined} onPointerEnter={() => seo.setLinked(id)} onPointerLeave={() => seo.setLinked(null)}>
								<button type="button" className="schg-go" data-act="goto" onClick={() => goTo(id)} onFocus={() => seo.setLinked(id)} onBlur={() => seo.setLinked(null)}>
									<span className="udot" aria-hidden="true" />
									<span className="ad">{row.label}</span>
									<span className="what">{whatChanged(seo, row)}</span>
									{held ? (
										<span className="chip lock">
											<Avatar person={held} size="sm" />
											{displayName(held)} has it open
										</span>
									) : null}
									{s.flagged[id] ? <span className="chip select">Changed elsewhere</span> : null}
								</button>
								<button type="button" className="ib sm" data-act="revert" aria-label={`Put ${row.label} back as it was`} title="Put this row back" onClick={() => seo.revert(id)}>
									<Icon name="undo" size="sm" />
								</button>
							</li>
						);
					})}
				</ul>
			) : (
				<p className="seo-none-yet">None yet. Type in a cell on the right to start.</p>
			)}
			<p className="fixed-line">
				<Icon name="clock" />
				<span>Kept in this browser tab until you apply or cancel, so a reload doesn’t lose them. Nothing on the site changes until you apply.</span>
			</p>
		</div>
	);
}

function Note({ note }: { note: SeoNote }) {
	if (note.kind === 'lock') {
		const people = [...new Map(note.held.map((h) => [h.person.email.toLowerCase(), h.person])).values()];
		const pages = andList(note.held.map((h) => h.label));
		return (
			<div className="note lock" role="alert" data-note="seo-lock">
				<Avatar person={people[0]!} size="sm" />
				<div>
					<b>
						{andList(people.map(displayName))} {people.length === 1 ? 'is' : 'are'} editing {pages}
					</b>
					<p>
						So nothing was applied. {note.held.length === 1 ? 'It' : 'They'} can’t change while {people.length === 1 ? 'they have' : 'they each have'} {note.held.length === 1 ? 'it' : 'one'} open. {note.held.length === 1 ? 'Its changes stay' : 'Their changes stay'} here, marked, for later.
					</p>
				</div>
			</div>
		);
	}
	if (note.kind === 'changed') {
		return (
			<div className="note select" role="alert" data-note="seo-changed">
				<Icon name="info" />
				<div>
					<b>Something changed while you were typing</b>
					<p>
						{note.flagged.length ? 'Someone changed a value you also changed, so nothing was applied. The table has been read again: check what’s there now, then apply.' : 'Nothing was applied. The table has been read again.'}
						{note.dropped.length ? ` ${andList(note.dropped)} ${note.dropped.length === 1 ? 'is' : 'are'} gone or moved, so ${note.dropped.length === 1 ? 'its change was' : 'their changes were'} dropped.` : ''}
					</p>
				</div>
			</div>
		);
	}
	return (
		<div className={`note ${note.kind === 'failed' ? 'danger' : 'warn'}`} role="alert" data-note={`seo-${note.kind}`}>
			<Icon name="warn" />
			<div>
				<b>Nothing was applied</b>
				<p>{note.error}</p>
			</div>
		</div>
	);
}

function Thumb({ image, fallback }: { image: SeoImage | null; fallback: SeoImage | null }) {
	const pic = image ?? fallback;
	if (!pic) return <span className="sthumb is-none" />;
	return (
		<span className={`sthumb${image ? '' : ' is-fb'}`}>
			<img src={thumbnailSrc(pic.key, 320)} alt="" loading="lazy" decoding="async" />
		</span>
	);
}

function Part({ seo, row, part }: { seo: SeoScreen; row: SeoRow; part: SeoPart }) {
	const edit = seo.state.get().edits[row.id]!;
	const fb = seo.fallback(row);
	if (part === 'image') {
		const e = edit.image!;
		const name = (i: SeoImage | null) => (i ? i.key.slice(i.key.lastIndexOf('/') + 1) : 'blank');
		return (
			<div className="srv-p">
				<span className="k">Share image</span>
				<div className="pics">
					<Thumb image={e.from} fallback={fb.image} />
					<span className="ar" aria-hidden="true">
						→
					</span>
					<Thumb image={e.to} fallback={fb.image} />
					<span className="sr">
						{name(e.from)} becomes {name(e.to)}
					</span>
				</div>
			</div>
		);
	}
	const e = edit[part]!;
	const to = e.to.trim();
	const blank = fb[part] ? `Blank: “${fb[part]}”` : 'Blank';
	return (
		<div className="srv-p">
			<span className="k">{cap(PART_NAME[part])}</span>
			<span className={`old${e.from ? '' : ' blank'}`}>{e.from || blank}</span>
			<span className={`new${to ? '' : ' blank'}`}>
				<span className="ar" aria-hidden="true">
					→
				</span>
				<span className="sr">becomes</span>
				<span>{to || blank}</span>
			</span>
		</div>
	);
}

function Review({ ids }: { ids: string[] }) {
	const editor = useEditor();
	const seo = seoFor(editor);
	const s = useStore(seo.state);
	const busy = s.mode === 'applying';
	const held = new Set(s.note?.kind === 'lock' ? s.note.held.map((h) => h.id) : []);
	const lead = seoLead(seo, ids);
	const defaults = ids.some((id) => seo.row(id)?.defaults);
	return (
		<>
			<div className="side-body" data-seo="review">
				{s.note ? <Note note={s.note} /> : null}
				<p className="srv-lead">
					{lead}
					<small>Old, struck through, then new. A blank shows what it falls back to.</small>
				</p>
				<ul className="srv">
					{ids.map((id) => {
						const row = seo.row(id)!;
						const person = s.note?.kind === 'lock' ? s.note.held.find((h) => h.id === id)?.person : undefined;
						return (
							<li key={id} className={`srv-e${held.has(id) ? ' is-held' : ''}`} data-review-row={id} onPointerEnter={() => seo.setLinked(id)} onPointerLeave={() => seo.setLinked(null)}>
								<div className="t">
									<span>{row.label}</span>
									<span className="nm">{row.defaults ? 'Site Settings' : row.name}</span>
									{person ? (
										<span className="chip lock">
											<Avatar person={person} size="sm" />
											{displayName(person)} has it open
										</span>
									) : null}
									{s.flagged[id] ? <span className="chip select">Changed elsewhere</span> : null}
								</div>
								{PARTS.filter((p) => s.edits[id]?.[p]).map((p) => (
									<Part key={p} seo={seo} row={row} part={p} />
								))}
							</li>
						);
					})}
				</ul>
				{defaults ? (
					<p className="fixed-line">
						<Icon name="gear" />
						<span>Pages with a blank title, description or image follow the new defaults too. Only Site Settings’ SEO changes: nothing else in it.</span>
					</p>
				) : null}
			</div>
			<div className="seo-foot" data-seo="what-apply">
				{busy ? (
					<>
						<div className="progress" aria-hidden="true" />
						<p className="busy" role="status">
							Applying…
						</p>
					</>
				) : (
					<p className="what-apply">
						<Icon name="info" />
						<span>{editor.mode === 'live' ? 'Apply saves these as drafts. They go live when you publish.' : 'Apply writes these to the site’s content files.'}</span>
					</p>
				)}
			</div>
		</>
	);
}
