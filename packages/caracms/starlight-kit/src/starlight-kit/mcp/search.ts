/**
 * The MCP server's `search`: plain word matching over each page's `.md`
 * twin, no index service. Pure, so it runs in plain Node and the tests call it directly.
 *
 * - Words: lowercase; link targets and image addresses dropped (link text kept); split on
 *   anything not a letter or digit; stop words dropped; a light stem (`words` below).
 * - Score, per distinct query word (any may match): 10 if in the title, +4 if in any
 *   h2–h4 heading, +1 per body occurrence capped at 3. Pages scoring 0 are left out.
 * - Order: highest first, ties in the order the pages came in (sidebar order, Home first),
 *   at most `limit` (8 by default). A title match (10) always beats headings + body (≤ 7).
 */

export type SearchPage = { id: string; title: string; markdown: string };

const STOP_WORDS = new Set(
	'a an and are as at be by can do does for from how i in is it my of on or the to what when where which who why with you your'.split(' '),
);

const SUFFIXES = ['ing', 'ed', 'es', 's'];

/** The light stem: strip one final -ing, -ed, -es or -s when 3 letters remain, then a final -e (same rule). */
function stem(word: string): string {
	for (const suffix of SUFFIXES) {
		if (word.endsWith(suffix) && word.length - suffix.length >= 3) {
			word = word.slice(0, -suffix.length);
			break;
		}
	}
	if (word.endsWith('e') && word.length - 1 >= 3) word = word.slice(0, -1);
	return word;
}

/** Text with Markdown link targets and image addresses taken out: `[text](url)` → `text`, `![alt](src)` → `alt`, `<https://…>` → nothing. */
function withoutAddresses(text: string): string {
	return text
		.replace(/(\]\s*)\((?:[^()\s]|\([^()]*\))*(?:\s+"[^"]*")?\)/g, '$1')
		.replace(/<[a-z][a-z0-9+.-]*:[^\s>]*>/gi, ' ');
}

/** The tokenizer + stemmer: the words a piece of text counts as, in order, repeats kept. */
export function words(text: string): string[] {
	const out: string[] = [];
	for (const raw of withoutAddresses(text).toLowerCase().split(/[^\p{L}\p{N}]+/u)) {
		if (!raw || STOP_WORDS.has(raw)) continue;
		out.push(stem(raw));
	}
	return out;
}

type Indexed<P> = { page: P; title: Set<string>; headings: Set<string>; body: Map<string, number> };

const HEADING = /^#{2,4} /;
const FENCE = /^\s*(`{3,}|~{3,})/;

function indexPage<P extends SearchPage>(page: P): Indexed<P> {
	const headings = new Set<string>();
	const body = new Map<string, number>();
	const lines = page.markdown.split(/\r?\n/);
	let start = 0;
	while (start < lines.length && lines[start]!.trim() === '') start++;
	if (start < lines.length && lines[start]!.startsWith('# ')) start++; // the H1; the title is scored from `title`
	let fence: string | null = null;
	for (const line of lines.slice(start)) {
		const marker = FENCE.exec(line)?.[1];
		if (marker) {
			if (fence === null) fence = marker;
			else if (marker[0] === fence[0] && marker.length >= fence.length) fence = null;
		}
		if (fence === null && HEADING.test(line)) {
			for (const word of words(line)) headings.add(word);
		} else {
			for (const word of words(line)) body.set(word, (body.get(word) ?? 0) + 1);
		}
	}
	return { page, title: new Set(words(page.title)), headings, body };
}

/** Index the pages once (they arrive in sidebar order, Home first); the returned function answers queries. */
export function createSearch<P extends SearchPage>(pages: readonly P[]): (query: string, limit?: number) => P[] {
	const index = pages.map(indexPage);
	return (query, limit = 8) => {
		const terms = [...new Set(words(query))];
		if (terms.length === 0 || limit <= 0) return [];
		const scored: { page: P; score: number; order: number }[] = [];
		index.forEach((entry, order) => {
			let score = 0;
			for (const term of terms) {
				if (entry.title.has(term)) score += 10;
				if (entry.headings.has(term)) score += 4;
				score += Math.min(entry.body.get(term) ?? 0, 3);
			}
			if (score > 0) scored.push({ page: entry.page, score, order });
		});
		scored.sort((a, b) => b.score - a.score || a.order - b.order);
		return scored.slice(0, limit).map((hit) => hit.page);
	};
}
