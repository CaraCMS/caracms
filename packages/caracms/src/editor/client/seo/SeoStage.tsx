/**
 * The SEO screen's table, in the preview's place (as Arrange pages and a collection's table
 * are): one row per document with an address, the site defaults first, then each collection
 * under its own heading. Three parts to edit: the search title and description are typed in
 * the row with the per-page group's counts and soft limits, and the share image is a thumbnail
 * that opens the library as its picker.
 *
 * Unapplied edits are plainly marked: a wash on each changed cell, a dot beside the row's
 * address, the count on the bar's Review button, the pane's list. Never a stripe down a row's
 * side. A blank shows, greyed, what the page's head renders for it (seo-fallback.ts).
 */
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { SETTINGS_PATH } from '../../../reserved.ts';
import type { SeoImage } from '../../../seo.ts';
import type { Person, SeoPart } from '../../types.ts';
import { useEditor, useStore } from '../context.tsx';
import { DESC_WHY, TITLE_WHY } from '../fields/SeoGroup.tsx';
import { Avatar } from '../live/marks.tsx';
import { thumbnailSrc } from '../media/store.ts';
import { Icon } from '../shell/Icons.tsx';
import { displayName } from '../../../live/messages.ts';
import { PART_NAME, SEO_LIMIT, seoFor, type SeoEdit, type SeoFilter, type SeoRow, type SeoScreen, type SeoValues } from './store.ts';
import { oneLine, shownText } from './text.ts';

const FILTERS: { id: SeoFilter; label: string; warn?: boolean }[] = [
	{ id: 'all', label: 'All' },
	{ id: 'no-title', label: 'No search title of its own' },
	{ id: 'no-desc', label: 'No description of its own' },
	{ id: 'over', label: 'Over the limit', warn: true },
];
const NONE: Record<Exclude<SeoFilter, 'all'>, string> = {
	'no-title': 'Every page has a search title of its own.',
	'no-desc': 'Every page has a description of its own.',
	over: 'Nothing is over the limit.',
};
const WHY = { title: TITLE_WHY, description: DESC_WHY } as const;
const NO_DESCRIPTION = 'None: search engines pick their own text';
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/** A row's id as part of an element id. */
const safe = (id: string) => id.replace(/[^\w-]/g, '-');

export function SeoStage() {
	const editor = useEditor();
	const seo = seoFor(editor);
	const s = useStore(seo.state);
	// The rows follow the listing, the brand's name (a fallback's part) and, in live mode, who is editing what.
	useStore(editor.documents);
	useStore(editor.marks);
	const brand = useStore(editor.brand, (b) => b.ownName);
	const review = s.mode !== 'table';
	const groups = seo.groups();
	const shown = useMemo(() => new Set(seo.visible().map((r) => r.id)), [seo, s.snap, s.q, s.mode, groups]);
	const docs = groups.filter((g) => g.id !== 'defaults');
	const pages = docs[0]?.rows.length ?? 0;
	const others = docs.slice(1);
	const entries = others.reduce((n, g) => n + g.rows.length, 0);
	const summary = [docs[0] ? plural(pages, 'page', 'pages') : null, others.length ? `${plural(entries, 'entry', 'entries')} in ${plural(others.length, 'collection', 'collections')}` : null].filter(Boolean).join(' · ');
	// In review the filters stand aside (every row shows; Back brings them back as they were), so the head shows none set.
	const q = review ? '' : s.q.trim();
	const filter: SeoFilter = review ? 'all' : s.filter;
	// The review starts at the top of the table, wherever the filtered table was scrolled.
	const scroller = useRef<HTMLDivElement>(null);
	useEffect(() => {
		if (review && scroller.current) scroller.current.scrollTop = 0;
	}, [review]);
	const settings = () => void editor.openDocument({ collection: 'settings', path: SETTINGS_PATH });
	const siteWide = editor.site.titleFallback === 'site';
	// The picker is choosing for this row: its image cell is ringed.
	useEffect(() => seo.wake(), [seo]);
	const picking = useStore(editor.view, (v) => (v.level === 'media' && v.media?.pick?.seo ? v.media.pick.seo.row : null));

	return (
		<section className={`seo-sheet${review ? ' is-review' : ''}`} aria-label="SEO" data-seo-screen="" data-seo-mode={s.mode}>
			<div className="seo-head">
				<div className="seo-head-in">
					<div className="seo-title">
						<h2>SEO</h2>
						{summary ? <span className="n-chip">{summary}</span> : null}
					</div>
					<div>
						{review ? (
							<span className="seo-ro">
								<Icon name="lock" size="sm" />
								Reviewing: go back to change anything
							</span>
						) : null}
					</div>
					<p className="seo-sub">What search engines and shared links show for each page. A blank uses the greyed fallback.</p>
					<div className="seo-tools">
						<div className="fchips" role="group" aria-label="Show">
							{FILTERS.map((f) => {
								const n = seo.filterCount(f.id);
								return (
									<button key={f.id} type="button" className={`fchip${f.warn && n ? ' warn' : ''}`} data-filter={f.id} aria-pressed={filter === f.id} disabled={review || !!picking} onClick={() => seo.setFilter(f.id)}>
										{f.label} <span className="n">{n}</span>
									</button>
								);
							})}
						</div>
						<label className={`find${q ? ' is-set' : ''}`}>
							<Icon name="search" size="sm" />
							<input className="input" data-seo-find="" placeholder="Filter by address or title" aria-label="Filter by address or title" value={review ? '' : s.q} disabled={review} onChange={(e) => seo.setQuery(e.currentTarget.value)} />
							{s.q && !review ? (
								<button type="button" className="ib sm clr" aria-label="Clear the filter" onClick={() => seo.setQuery('')}>
									<Icon name="x" size="sm" />
								</button>
							) : null}
						</label>
					</div>
				</div>
			</div>
			<div className="seo-scroll" data-seo-scroll="" ref={scroller}>
				<div className="sgrid">
					{shown.size === 0 ? (
						q ? (
							<div className="empty seo-none">
								<b>No page matches “{q}”</b>
								<span>The filter looks at each page’s address, name and search title. Try part of an address, like /news.</span>
								<button type="button" className="linkbtn" onClick={() => seo.setQuery('')}>
									Clear the filter
								</button>
							</div>
						) : (
							<div className="empty seo-none">
								<b>{filter === 'all' ? 'No page has an address yet.' : NONE[filter]}</b>
								{filter !== 'all' ? (
									<button type="button" className="linkbtn" onClick={() => seo.setFilter('all')}>
										Show all
									</button>
								) : null}
							</div>
						)
					) : (
						<>
							<div className="scols" aria-hidden="true">
								<span>Address</span>
								<span>
									Search title<span className="lim">· {SEO_LIMIT.title}</span>
								</span>
								<span>
									Search description<span className="lim">· {SEO_LIMIT.description}</span>
								</span>
								<span>Share image</span>
								<span />
							</div>
							{groups.map((g) => {
								const rows = g.rows.filter((r) => shown.has(r.id));
								if (!rows.length) return null;
								return (
									<div key={g.id} role="group" aria-label={g.label} data-seo-group={g.id}>
										<div className="sgh" role="presentation">
											<Icon name={g.id === 'defaults' ? 'gear' : g.id === docs[0]?.id ? 'page' : 'journal'} size="sm" />
											{g.label}
											{g.id === 'defaults' ? null : <span className="n">{rows.length < g.rows.length ? `${rows.length} of ${g.rows.length}` : g.rows.length}</span>}
											{g.id === 'defaults' ? (
												<>
													<span className="sp" />
													<button type="button" className="linkbtn subtle" data-act="open-settings" onClick={settings}>
														Also in Site Settings <Icon name="chev-r" size="xs" />
													</button>
												</>
											) : g.under ? (
												<span className="under">{g.under}/…</span>
											) : null}
										</div>
										{rows.map((r) => (
											<Row
												key={r.id}
												seo={seo}
												row={r}
												edit={s.edits[r.id]}
												flags={s.flagged[r.id]}
												held={seo.heldBy(r)}
												fallback={seo.fallback(r)}
												readOnly={review}
												linked={s.linked === r.id}
												picking={picking === r.id}
												siteWide={siteWide}
												brand={brand}
											/>
										))}
									</div>
								);
							})}
						</>
					)}
				</div>
			</div>
		</section>
	);
}

interface RowProps {
	seo: SeoScreen;
	row: SeoRow;
	edit: SeoEdit | undefined;
	flags: SeoPart[] | undefined;
	held: Person | null;
	fallback: { title: string; description: string; image: SeoImage | null };
	/** The review step: the table is read-only behind the pane. */
	readOnly: boolean;
	linked: boolean;
	picking: boolean;
	siteWide: boolean;
	brand: string;
}

const sameFallback = (a: RowProps['fallback'], b: RowProps['fallback']) => a.title === b.title && a.description === b.description && (a.image?.key ?? null) === (b.image?.key ?? null);

const Row = memo(
	function Row({ seo, row, edit, flags, held, fallback, readOnly, linked, picking, siteWide }: RowProps) {
		const values: SeoValues = { title: edit?.title ? edit.title.to : row.orig.title, description: edit?.description ? edit.description.to : row.orig.description, image: edit?.image ? edit.image.to : row.orig.image };
		const changed = !!edit;
		const ro = readOnly || !!held || !!row.warning;
		const cls = ['seorow', row.defaults && 'is-defaults', changed && 'is-changed', held && 'is-locked', linked && 'is-linked', row.warning && 'is-warned'].filter(Boolean).join(' ');
		return (
			<div className={cls} data-row={row.id} role="group" aria-label={row.label}>
				<div className="sa">
					<span className="udot" aria-hidden="true" />
					<span className="ad">{row.label}</span>
					{row.defaults ? (
						<span className="nm">{siteWide ? 'Every blank title, description and image below' : 'Home’s title, and every blank description and image below'}</span>
					) : (
						<span className="nm">
							<span>{row.name}</span>
							{row.hidden ? (
								<span className="shid" title="Hidden from the site: it has no page there yet">
									Hidden
								</span>
							) : null}
						</span>
					)}
					{changed ? <span className="sr">Changed, not applied</span> : null}
					{held ? (
						<span className="who" data-seo-held="">
							<Avatar person={held} size="sm" />
							{displayName(held)} is editing this page
						</span>
					) : null}
					{row.warning ? (
						<span className="swarn" data-seo-warning="">
							<Icon name="warn" size="sm" />
							<span>{row.warning}</span>
						</span>
					) : null}
					{flags?.length ? (
						<span className="sflag" data-seo-flag="">
							<Icon name="info" size="sm" />
							<span>Its {flags.map((p) => PART_NAME[p]).join(' and ')} changed elsewhere since you typed. Review shows what’s there now.</span>
						</span>
					) : null}
				</div>
				<TextCell seo={seo} row={row} part="title" value={values.title} changed={!!edit?.title} fallback={fallback.title} ro={ro} />
				<TextCell seo={seo} row={row} part="description" value={values.description} changed={!!edit?.description} fallback={fallback.description || NO_DESCRIPTION} ro={ro} />
				<ImageCell seo={seo} row={row} own={values.image} changed={!!edit?.image} fallback={fallback.image} ro={ro} picking={picking} />
				<div className="se">
					{held && !changed ? (
						<span className="lk" title={`${displayName(held)} has this page open`}>
							<Icon name="lock" size="sm" />
						</span>
					) : readOnly ? null : (
						<button type="button" className="ib" data-act="revert" aria-label={`Put ${row.label} back as it was`} title="Put this row back" onClick={() => seo.revert(row.id)}>
							<Icon name="undo" />
						</button>
					)}
				</div>
			</div>
		);
	},
	(a, b) => a.row === b.row && a.edit === b.edit && a.flags === b.flags && a.held?.email === b.held?.email && sameFallback(a.fallback, b.fallback) && a.readOnly === b.readOnly && a.linked === b.linked && a.picking === b.picking && a.siteWide === b.siteWide,
);

function TextCell({ seo, row, part, value, changed, fallback, ro }: { seo: SeoScreen; row: SeoRow; part: 'title' | 'description'; value: string; changed: boolean; fallback: string; ro: boolean }) {
	// What was last typed here: the input holds it exactly, spaces at the end included (text.ts).
	const [typed, setTyped] = useState<string | null>(null);
	const type = (text: string) => {
		setTyped(oneLine(text));
		seo.setText(row.id, part, text);
	};
	const max = SEO_LIMIT[part];
	const over = value.length > max;
	const id = `seo-${safe(row.id)}-${part}`;
	const cls = `sc${changed ? ' is-changed' : ''}${over ? ' is-over' : ''}`;
	const label = `${cap(PART_NAME[part])} for ${row.label}`;
	const warn = over ? (
		<p className="sc-warn" id={`${id}-w`}>
			<Icon name="warn" size="sm" />
			<span>
				Over {max}: {WHY[part]}.
			</span>
		</p>
	) : null;
	if (ro) {
		return (
			<div className={cls} data-part={part}>
				<span className="sc-lbl">{cap(PART_NAME[part])}</span>
				<div className={`sro${value ? '' : ' fb'}`}>{value || fallback}</div>
				{warn}
			</div>
		);
	}
	const shared = {
		className: 'cin',
		id,
		'data-seo-input': part,
		value: shownText(typed, value),
		placeholder: fallback,
		spellCheck: false,
		'aria-label': label,
		'aria-describedby': over ? `${id}-w` : undefined,
	} as const;
	return (
		<div className={cls} data-part={part}>
			<span className="sc-lbl">{cap(PART_NAME[part])}</span>
			{part === 'title' ? (
				<input {...shared} autoComplete="off" onChange={(e) => type(e.currentTarget.value)} />
			) : (
				<textarea {...shared} rows={2} onChange={(e) => type(e.currentTarget.value)} />
			)}
			<div className="sc-meta">
				{value ? (
					<span className="cnt">
						{value.length} / {max}
					</span>
				) : (
					<span>Blank: uses the fallback</span>
				)}
			</div>
			{warn}
		</div>
	);
}

/** An image's file name, from its key (`uploads/<hash>/<name>`). */
const nameOf = (image: SeoImage) => image.key.slice(image.key.lastIndexOf('/') + 1);

function ImageCell({ seo, row, own, changed, fallback, ro, picking }: { seo: SeoScreen; row: SeoRow; own: SeoImage | null; changed: boolean; fallback: SeoImage | null; ro: boolean; picking: boolean }) {
	const pic = own ?? fallback;
	const state = own ? '' : pic ? ' is-fb' : ' is-none';
	const caption = own ? nameOf(own) : fallback ? 'Site default' : 'None';
	const inner = pic ? <img src={thumbnailSrc(pic.key, 320)} alt="" loading="lazy" decoding="async" /> : <Icon name="plus" size="sm" />;
	return (
		<div className={`sc${changed ? ' is-changed' : ''}${picking ? ' is-picking' : ''}`} data-part="image">
			<span className="sc-lbl">Share image</span>
			<div className="simg">
				{ro ? (
					<span className={`sthumb${state}`}>{inner}</span>
				) : (
					<button
						type="button"
						className={`sthumb${state}`}
						data-act="pick-image"
						aria-label={`Share image for ${row.label}: ${own ? nameOf(own) : fallback ? 'blank, uses the site default' : 'none'}. Choose…`}
						onClick={() => seo.pick(row.id)}
					>
						{inner}
						{pic ? <span className="ov">{own ? 'Change' : 'Choose'}</span> : null}
					</button>
				)}
				{/* At rest the cell is the thumbnail and its name only: removing an image is in the picker the thumbnail opens. */}
				<span className={`lb${own ? '' : ' fb'}`} title={own ? nameOf(own) : undefined}>
					{caption}
				</span>
			</div>
		</div>
	);
}
