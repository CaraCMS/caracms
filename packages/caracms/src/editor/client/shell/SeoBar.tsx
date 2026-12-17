/**
 * The SEO screen's buttons, in the bar: what's waiting to go forward sits bottom right with
 * the button that moves it. Unapplied changes are the step before waiting to publish, so the
 * bar reads in order: "3 unapplied", Cancel, "Review 3 changes…", then the waiting count and
 * Publish. In the review: Back and Apply (or "Apply the rest" after someone's lock refused it).
 *
 * Review and Publish must never be mistakable for each other: these are the editor's plain
 * and accent buttons with their own words and counts, and Publish keeps its green.
 */
import { useEditor, useStore } from '../context.tsx';
import { onSeoScreen, seoFor } from '../seo/store.ts';

export function SeoBar() {
	const editor = useEditor();
	const on = useStore(editor.view, (v) => v.level === 'seo');
	const picking = useStore(editor.view, (v) => v.level === 'media' && onSeoScreen(v));
	if (!on && !picking) return null;
	return <SeoBarOn picking={picking} />;
}

function SeoBarOn({ picking }: { picking: boolean }) {
	const editor = useEditor();
	const seo = seoFor(editor);
	const s = useStore(seo.state);
	useStore(editor.documents);
	const n = seo.changedIds().length;
	const busy = s.mode === 'applying';
	if (s.mode === 'table') {
		return (
			<div className="seo-bar" data-seo-bar="table" role="group" aria-label="SEO changes">
				{n ? (
					<span className="seo-bar-n" data-seo-unapplied="">
						<span className="udot" aria-hidden="true" />
						{n} unapplied
					</span>
				) : null}
				<button type="button" className="btn on-bar" data-act="seo-cancel" disabled={picking} onClick={() => (n ? seo.cancel() : seo.leave())}>
					{n ? 'Cancel' : 'Close'}
				</button>
				<button type="button" className="btn on-bar ink" data-act="seo-review" disabled={!n || picking} onClick={() => seo.review()}>
					{n ? `Review ${n} ${n === 1 ? 'change' : 'changes'}…` : 'No changes yet'}
				</button>
			</div>
		);
	}
	const held = s.note?.kind === 'lock' ? new Set(s.note.held.map((h) => h.id)) : null;
	const rest = held ? seo.changedIds().filter((id) => !held.has(id)).length : 0;
	return (
		<div className="seo-bar" data-seo-bar="review" role="group" aria-label="SEO changes">
			<button type="button" className="btn on-bar" data-act="seo-back" disabled={busy} onClick={() => seo.back()}>
				Back
			</button>
			{held ? (
				<button type="button" className="btn on-bar ink" data-act="seo-apply-rest" disabled={busy || !rest} onClick={() => void seo.apply({ skipHeld: true })}>
					{busy ? 'Applying…' : rest ? `Apply the other ${rest}` : 'Apply the rest'}
				</button>
			) : (
				<button type="button" className="btn on-bar ink" data-act="seo-apply" disabled={busy} onClick={() => void seo.apply()}>
					{busy ? 'Applying…' : `Apply ${n} ${n === 1 ? 'change' : 'changes'}`}
				</button>
			)}
		</div>
	);
}
