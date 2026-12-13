/**
 * What the connector doesn't do, and where each is done: a sentence, the screen in this
 * site's editor, and the page of the docs. A model asked for one of these answers with the
 * way to do it, never a bare "not supported".
 */
import { ARRANGE_ADDRESS, SETTINGS_ADDRESS, SUBMISSIONS_ADDRESS, ADMIN } from '../editor/addresses.ts';

export const DOCS = 'https://docs.caracms.com';

export const ELSEWHERE = {
	move_page: {
		asked: "Changing a page's address (moving it)",
		sentence: "A page's address is changed in the editor: open the page, then use Move… in its menu. Links to it are rewritten and a redirect is left behind.",
		screen: ADMIN,
		docs: `${DOCS}/editor/pages/`,
	},
	arrange_pages: {
		asked: 'Arranging pages, their order and what sits under what',
		sentence: 'Pages are arranged in the editor, on the Arrange pages screen, by dragging them.',
		screen: ARRANGE_ADDRESS,
		docs: `${DOCS}/editor/arranging-pages/`,
	},
	collection_order: {
		asked: "Reordering a collection's entries by hand",
		sentence: "A collection's hand order is set in the editor: open the collection and drag its entries.",
		screen: ADMIN,
		docs: `${DOCS}/editor/collections/`,
	},
	replace_file: {
		asked: 'Replacing a file everywhere it is linked',
		sentence: 'A file is replaced in the editor: open the media library, pick the file, then Replace….',
		screen: ADMIN,
		docs: `${DOCS}/editor/images-and-video/`,
	},
	video: {
		asked: 'Uploading or changing a video',
		sentence: 'Video is uploaded in the editor, from the media library or a video field.',
		screen: ADMIN,
		docs: `${DOCS}/editor/images-and-video/`,
	},
	submissions: {
		asked: 'Reading or handling form submissions',
		sentence: "Form submissions are read in the editor's inbox.",
		screen: SUBMISSIONS_ADDRESS,
		docs: `${DOCS}/editor/submissions/`,
	},
	sign_in_lists: {
		asked: 'Changing who can sign in (editors and readers)',
		sentence: 'Who can sign in is changed in the editor, on the Site Settings screen. The connector never changes it, and never discards Site Settings.',
		screen: SETTINGS_ADDRESS,
		docs: `${DOCS}/editor/signing-in/`,
	},
} as const;

export type ElsewhereTopic = keyof typeof ELSEWHERE;
export const ELSEWHERE_TOPICS = Object.keys(ELSEWHERE) as ElsewhereTopic[];

/** One entry as a tool answers it, with the screen's full address on this site. */
export function elsewhere(topic: ElsewhereTopic, origin: string): { topic: ElsewhereTopic; asked: string; how: string; editor: string; docs: string } {
	const e = ELSEWHERE[topic];
	return { topic, asked: e.asked, how: e.sentence, editor: `${origin}${e.screen}`, docs: e.docs };
}
