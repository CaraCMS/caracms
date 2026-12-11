/**
 * The tab icon on a Starlight site. Pure, so the tests drive it without a build; the middleware
 * calls it.
 *
 * Starlight writes the head, with its own icon link (astro.config's `favicon`, `/favicon.svg`
 * unless set) and any the site adds through `head`. An icon uploaded in Site Settings (Brand →
 * Tab icon) is what the person who uploaded it expects in the tab, on the site as in the
 * editor, so it takes the place of those links. Starlight has no switch for that, and an icon
 * link added through a page's own `head` would sit beside Starlight's with the browser left to
 * pick, so the kit edits each page on the way out (middleware.ts). With no icon uploaded,
 * nothing changes: the site's own files show.
 */

/** An icon link: `rel="icon"` or `rel="shortcut icon"`. Not `apple-touch-icon` or `mask-icon`. */
const ICON_LINK = /<link\b[^>]*\brel=(?:"(?:shortcut )?icon"|'(?:shortcut )?icon'|icon(?=[\s/>]))[^>]*>/gi;

const attr = (value: string): string => value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

/**
 * A page's HTML with the uploaded icon as its only tab icon: the head's icon links go, and one
 * for `href` goes where the first was (at the head's end when there was none). Only the head is
 * touched, so a page's own text that quotes such a tag stays as written.
 */
export function withTabIcon(html: string, href: string): string {
	const end = html.search(/<\/head>/i);
	if (end === -1) return html;
	const link = `<link rel="icon" href="${attr(href)}">`;
	let placed = false;
	let head = html.slice(0, end).replace(ICON_LINK, () => {
		if (placed) return '';
		placed = true;
		return link;
	});
	if (!placed) head += link;
	return head + html.slice(end);
}
