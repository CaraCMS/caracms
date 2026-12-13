/**
 * The connector's tools: what an AI tool can do on a site, as the person whose key it holds.
 *
 * **The connector is another editor tab.** Every tool goes through the same store, locks,
 * drafts and Publish a person's edit goes through, in this process: nothing here writes
 * content another way, and whatever the editor would refuse is refused in the editor's
 * own words.
 *
 * - **Every edit is a draft.** Only `caracms_publish` publishes.
 * - **An edit is committed to `drafts` at once and its lock is gone when the tool answers**:
 *   left to the sweep, the connector's own lock would sit on the document for a minute or
 *   more, and the person opening the link in the answer would be told someone is editing it.
 * - **It never takes a lock from anyone**, the person's own open tab included.
 * - **Calls that change the same document run one at a time**, in the order they arrive
 *   (queued by collection and path, before anything is read).
 * - **Each key has one tab id**, worked out from the key's id: two servers run during a
 *   deploy, and both must be the same "tab".
 */
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { McpServer, type CallToolResult } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { SITE_SETTINGS_FILE, type ResolvedCollection, type ResolvedSite } from '../config.ts';
import { DocumentError } from '../content.ts';
import { parseAnyDocument } from '../document.ts';
import { collectionSchema } from '../content-schema.ts';
import { addressOf, ADMIN } from '../editor/addresses.ts';
import { homeOf } from '../editor/server/admin-props.ts';
import { parseCreateBody } from '../editor/server/create.ts';
import { images as imagesSide, type MediaContext } from '../editor/server/media/handler.ts';
import { mediaUses } from '../editor/server/media/library.ts';
import { missingAltIn } from '../editor/server/media/alt.ts';
import { MAX_BODY_BYTES, WriteRefused, writeText, type WriteContext } from '../editor/server/write.ts';
import type { AnyOpenedDocument, ListedDocument, LockView } from '../editor/types.ts';
import type { Field, Fields, WarningContext } from '../fields.ts';
import { isFileKey } from '../files.ts';
import type { LiveEditor } from '../live/editor.ts';
import { displayName, type Person } from '../live/messages.ts';
import { RedisUnavailableError } from '../live/redis.ts';
import { imageUrl, isResizable } from '../media.ts';
import { applyChanges, ruleOf, SIGN_IN_LISTS, type Change, type NotTaken } from './changes.ts';
import { DOCS, elsewhere, ELSEWHERE_TOPICS, type ElsewhereTopic } from './elsewhere.ts';
import type { UploadLinks } from './upload-link.ts';

export const TOOL_NAMES = [
	'caracms_site',
	'caracms_search',
	'caracms_list_documents',
	'caracms_read_document',
	'caracms_update_document',
	'caracms_create_document',
	'caracms_delete_document',
	'caracms_discard_changes',
	'caracms_list_media',
	'caracms_view_image',
	'caracms_upload_link',
	'caracms_waiting',
	'caracms_publish',
	'caracms_publish_status',
] as const;

/** What the model is told before any tool: the four rules that keep a person's site safe. */
export const INSTRUCTIONS = [
	'This connector edits a website on CaraCMS as the person whose key it holds. It does what that person can do in the editor, and nothing else.',
	'Every edit lands as a draft: it is saved and waiting, not live. After an edit, tell the person what changed and give them the link from the answer so they can look.',
	"Publish only when the person asks you to publish. Publishing sends everything waiting on the whole site, other people's changes included, and starts a deploy of the live site: say so, and say what went out.",
	'caracms_discard_changes puts a document back to what is live. It is not an undo of your last edit: it removes every unpublished change to that document, whoever made it. Say whose changes went.',
	'When an edit is refused because someone is editing the document, say who and stop. Do not try again, and do not work around it.',
	"When a value isn't taken, the answer gives the field's rule: fix the value and send that change again. Start with caracms_site to learn the collections, blocks and fields.",
	'When asked for something this connector does not do (moving a page, arranging pages, video, who can sign in), call caracms_site with how_to to get where it is done, and pass that on.',
].join('\n\n');

export interface Caller {
	person: Person;
	/** The key's id in CaraCMS Cloud. */
	keyId: string;
}

export interface ToolsContext {
	site: ResolvedSite;
	live: Pick<LiveEditor, 'store' | 'actions' | 'sweep' | 'locks' | 'runtime'>;
	/** The site's public origin, no trailing slash: links in answers start here. */
	origin: string;
	/** The site's name as Site Settings has it now. */
	siteName: () => string;
	uploads: UploadLinks;
	media?: Pick<MediaContext, 'env' | 'production' | 'fetch'>;
	log: (line: string) => void;
	sleep?: (ms: number) => Promise<void>;
}

/** The tab id every call with one key writes under: the same on every server. */
export const tabOfKey = (keyId: string): string => `cek-${createHash('sha256').update(keyId).digest('hex').slice(0, 24)}`;

const ok = (value: Record<string, unknown>): CallToolResult => ({ content: [{ type: 'text', text: JSON.stringify(value, null, 1) }], structuredContent: value });
const fail = (text: string, more: Record<string, unknown> = {}): CallToolResult => ({ content: [{ type: 'text', text: Object.keys(more).length ? `${text}\n${JSON.stringify(more, null, 1)}` : text }], isError: true });

/** One line for a log: cut, quoted. */
const logValue = (text: string): string => {
	const line = text.replace(/\s+/g, ' ').trim();
	return JSON.stringify(line.length > 100 ? `${line.slice(0, 100)}…` : line);
};

/**
 * Calls that change the same document, one at a time in the order they arrived (per
 * process). A call joins its document's queue before its first await, so two calls sent
 * together run in the order they came.
 */
const QUEUES = Symbol.for('caracms.connectorQueues');
const queueOf = (collection: string, path: string) => `${collection}\u0000${path}`;
function inTurn<T>(key: string, fn: () => Promise<T>): Promise<T> {
	const g = globalThis as { [QUEUES]?: Map<string, Promise<unknown>> };
	const queues = (g[QUEUES] ??= new Map());
	const before = queues.get(key) ?? Promise.resolve();
	const run = before.then(fn, fn);
	const tail = run.catch(() => {});
	queues.set(key, tail);
	void tail.then(() => {
		if (queues.get(key) === tail) queues.delete(key);
	});
	return run;
}

/** A field as the model is told about it: its key, label, help, kind and rule, with what's inside a list or group. */
function describeField(key: string, field: Field): Record<string, unknown> {
	const out: Record<string, unknown> = { key, label: field.label ?? key, kind: field.kind, takes: ruleOf(field) };
	if (field.help) out.help = field.help;
	if (field.kind === 'group') out.fields = describeFields(field.fields);
	if (field.kind === 'list') {
		if (field.item) out.each = describeField('(row)', field.item);
		else out.each_row = describeFields(field.fields ?? {});
	}
	return out;
}
const describeFields = (fields: Fields | null): Record<string, unknown>[] => Object.entries(fields ?? {}).map(([key, field]) => describeField(key, field));

const collectionInput = z.string().describe('A collection\'s name, from caracms_site (for example "pages").');
const pathInput = z.string().describe('The document\'s path inside its collection, from caracms_list_documents (for example "index" or "services/roofing").');

const changeInput = z
	.object({
		op: z.enum(['set', 'add_block', 'remove_block', 'move_block', 'add_row', 'remove_row', 'move_row']),
		block: z.number().int().optional().describe('A block\'s position on the page, counted from 0. Leave out for the document\'s own fields ("title", "seo.title", "seo.description", "hidden", and the collection\'s fields).'),
		field: z.string().optional().describe('The field\'s key. Inside a group or a list row, a dotted path: "address.city", "team.2.name".'),
		value: z.unknown().optional().describe('For set: the field\'s new value. For add_row: the new row.'),
		type: z.string().optional().describe('For add_block: the block type.'),
		fields: z.record(z.string(), z.unknown()).optional().describe('For add_block: the new block\'s field values.'),
		at: z.number().int().optional().describe('For add_block and add_row: the position to put it at. Left out: at the end.'),
		row: z.number().int().optional().describe('For remove_row and move_row: the row\'s position, counted from 0.'),
		to: z.number().int().optional().describe('For move_block and move_row: the position to move it to.'),
	})
	.describe('One change. Changes apply in order; each position is counted in the document as it stands after the changes before it.');

export function connectorServer(ctx: ToolsContext, caller: Caller): McpServer {
	const { site, live, origin } = ctx;
	const { store, actions } = live;
	const { person } = caller;
	const tab = tabOfKey(caller.keyId);
	const log = (line: string) => ctx.log(`[connector] ${person.email} ${line}`);
	const name = ctx.siteName() || 'this site';

	const editorLink = (ref: { collection: string; path: string }, documents: readonly ListedDocument[]) => `${origin}${addressOf(ref, homeOf(site, documents))}`;
	const context = (release: boolean): WriteContext => ({ person, tab, release, seq: null });

	const collectionOf = (collection: string): ResolvedCollection => {
		const c = Object.hasOwn(site.collections, collection) ? site.collections[collection] : undefined;
		if (!c) throw new WriteRefused(404, `There is no collection "${collection}". The collections are: ${Object.keys(site.collections).join(', ')}.`);
		return c;
	};

	/**
	 * A refusal as a tool answers it: the editor's sentence, and who holds the document when
	 * it's locked. `publishing`: a failure says the changes are still waiting, not that nothing was saved.
	 */
	const refusal = (error: unknown, publishing = false): CallToolResult => {
		if (error instanceof WriteRefused) {
			const lock = error.body.lock as LockView | undefined;
			if (error.body.code === 'locked' && lock) {
				return fail(`${error.message} ${displayName(lock.person)} (${lock.person.email}) has been editing it since ${lock.since}. Nothing was saved. Tell the person and stop: don't try again until they've finished.`, {
					editing: { name: displayName(lock.person), email: lock.person.email, since: lock.since },
				});
			}
			return fail(error.message);
		}
		if (error instanceof DocumentError) return fail(error.message);
		if (error instanceof RedisUnavailableError) {
			return fail(publishing ? "The site's server can't reach its store right now, so it couldn't publish. Your changes are still waiting: try again in a minute." : "The site's server can't reach its store right now, so nothing was saved. Try again in a minute.");
		}
		log(`failed: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
		const why = error instanceof Error ? error.message : String(error);
		return fail(publishing ? `The site couldn't publish (${why}). Your changes are still waiting: try again in a minute.` : `That didn't work (${why}).`);
	};
	const guarded =
		<A>(fn: (args: A) => Promise<CallToolResult>, publishing = false) =>
		async (args: A): Promise<CallToolResult> => {
			try {
				return await fn(args);
			} catch (error) {
				return refusal(error, publishing);
			}
		};

	/**
	 * Commit these files' autosaves to `drafts` now and let go of this tab's locks on them.
	 * Answers whether the commit went through. When it fails (GitHub down), each change is
	 * still saved, as its autosave, and the sweep commits it later: the lock is then only
	 * marked releasing, and holds until that commit.
	 */
	const commitNow = async (files: string[]): Promise<boolean> => {
		let committed = true;
		try {
			await live.sweep.commitFiles(files);
		} catch (error) {
			committed = false;
			log(`commit left to the sweep: ${error instanceof Error ? error.message : String(error)}`);
		}
		for (const file of files) {
			// A released lock still holds for a few seconds, waiting for a closing tab's last
			// write. A tool call has no later write, so once its change is committed the lock
			// goes at once and a person can open the document as the tool answers.
			const held = await live.locks.release(file, tab, person);
			if (committed && held && held.lock.tab === tab) await live.locks.drop(held, file);
		}
		return committed;
	};
	/** Said with a change whose commit was left to the sweep: it is saved, and needs nothing more. */
	const NOT_YET_COMMITTED = "Saved, and held on the site's server for a moment before it joins the other drafts. Nothing more is needed: don't send it again.";

	/** One write, with the retry the two-servers case needs: a discard by someone else is let go of, and a lost race is read again, once. Run inside the document's turn. */
	const writing = async <T>(file: string, fn: () => Promise<T>): Promise<T> => {
		await actions.ackDiscard(file, tab);
		try {
			return await fn();
		} catch (error) {
			if (!(error instanceof WriteRefused) || error.status !== 409 || error.body.code === 'locked') throw error;
			await actions.ackDiscard(file, tab);
			return fn();
		}
	};

	const warningContext = async (documents: readonly ListedDocument[]): Promise<WarningContext> => ({
		addresses: documents.map((d) => d.url),
		documentExists: (collection, path) => documents.some((d) => d.collection === collection && d.path === path),
		...(site.codeRoutes ? { codeRoutes: site.codeRoutes } : {}),
	});

	const mcp = new McpServer(
		{ name: `${name} (CaraCMS)`, title: `${name}: edit with CaraCMS`, version: '1.0.0' },
		{ capabilities: { tools: { listChanged: false } }, instructions: INSTRUCTIONS },
	);
	const reads = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };
	const writes = { readOnlyHint: false, destructiveHint: false, openWorldHint: false };
	const destroys = { readOnlyHint: false, destructiveHint: true, openWorldHint: false };

	mcp.registerTool(
		'caracms_site',
		{
			title: 'About this site',
			description:
				"Start here. The site's collections, each with its fields, the blocks a page can hold with their fields, and what each kind of field takes as a value. Pass `collection` for that collection's full JSON Schema. Pass `how_to` for something this connector doesn't do, to get where it is done in the editor.",
			inputSchema: z.object({
				collection: z.string().optional().describe("A collection's name: answers with its full JSON Schema as well."),
				how_to: z.enum(ELSEWHERE_TOPICS as [ElsewhereTopic, ...ElsewhereTopic[]]).optional().describe("Something the connector doesn't do: answers with where it is done."),
			}),
			annotations: reads,
		},
		guarded(async ({ collection, how_to }) => {
			log(`site${collection ? ` collection=${logValue(collection)}` : ''}${how_to ? ` how_to=${how_to}` : ''}`);
			if (how_to) return ok({ ...elsewhere(how_to, origin), note: "The connector doesn't do this. Tell the person how it's done and give them both links." });
			const collections = Object.values(site.collections).map((c) => ({
				name: c.name,
				label: c.label,
				kind: c.kind,
				holds: c.kind === 'sections' ? 'pages made of blocks' : c.kind === 'fields' ? 'entries with fixed fields' : c.kind === 'shared' ? 'blocks used on more than one page' : 'the site\'s settings (one document, path "site-settings")',
				...(c.urlBase ? { addresses_start: c.urlBase } : {}),
				...(c.kind === 'sections' ? { blocks: Object.values(site.blocks).filter((b) => !b.slot && (!c.blocks || c.blocks.includes(b.type))).map((b) => b.type) } : {}),
				fields: describeFields(c.kind === 'settings' ? Object.fromEntries(Object.entries(c.fields ?? {}).filter(([k]) => !(SIGN_IN_LISTS as readonly string[]).includes(k))) : c.fields),
			}));
			const blocks = Object.values(site.blocks).map((b) => ({ type: b.type, label: b.label, ...(b.help ? { help: b.help } : {}), ...(b.slot ? { fills: `the page's ${b.slot}` } : {}), fields: describeFields(b.fields) }));
			const asked = collection ? collectionOf(collection) : null;
			return ok({
				site: name,
				address: origin,
				editor: `${origin}${ADMIN}`,
				writing: {
					documents: 'Every document has a "title". Use "set" with field "title", "seo.title" or "seo.description" for those; a page can also be "hidden" (true or false).',
					pages: 'A page is a list of blocks. Change a block\'s field with "set" and the block\'s position; add, remove and move blocks with add_block, remove_block and move_block.',
					lists: 'Rows of a list field are changed with add_row, remove_row and move_row, or one cell with "set" and a path like "team.2.name".',
					images: 'An image is { "key": "…", "alt": "…" }. Find keys with caracms_list_media; get new images in with caracms_upload_link. Alt text is kept with each use of an image: set it as part of the image value.',
				},
				collections,
				blocks,
				...(asked ? { schema: { collection: asked.name, json_schema: collectionSchema(site, asked) } } : {}),
				not_done_here: ELSEWHERE_TOPICS.map((t) => elsewhere(t, origin)),
				help: DOCS,
			});
		}),
	);

	mcp.registerTool(
		'caracms_list_documents',
		{
			title: 'List documents',
			description: 'The documents on the site, drafts included: each with its collection, path, title, public address and a link that opens it in the editor. Pass `collection` for one collection.',
			inputSchema: z.object({ collection: collectionInput.optional() }),
			annotations: reads,
		},
		guarded(async ({ collection }) => {
			if (collection) collectionOf(collection);
			const documents = await store.list();
			const listed = documents.filter((d) => !collection || d.collection === collection);
			log(`list_documents${collection ? ` collection=${logValue(collection)}` : ''} results=${listed.length}`);
			return ok({
				documents: listed.map((d) => ({
					collection: d.collection,
					path: d.path,
					title: d.title,
					...(d.url ? { address: `${origin}${d.url}` } : {}),
					editor: editorLink(d, documents),
					...(d.hidden ? { hidden: true } : {}),
					...(d.warning ? { problem: d.warning.message } : {}),
				})),
			});
		}),
	);

	mcp.registerTool(
		'caracms_search',
		{
			title: 'Search the content',
			description: 'Find the documents and fields that hold some words, drafts included. Matching is by plain words (every word must be in the same piece of text), not by meaning. Each result names the document, where in it the words are, a bit of the text, and a link that opens the document in the editor.',
			inputSchema: z.object({ query: z.string().describe('Words to look for, e.g. "opening hours".'), limit: z.number().int().min(1).max(50).optional().describe('The most results to return (20 unless set).') }),
			annotations: reads,
		},
		guarded(async ({ query, limit }) => {
			const words = query.toLowerCase().split(/\s+/).filter(Boolean);
			if (!words.length) return fail('Send the words to look for.');
			const documents = await store.list();
			const source = await store.source();
			const results: Record<string, unknown>[] = [];
			const max = limit ?? 20;
			const walk = (value: unknown, path: string, found: (path: string, text: string) => void) => {
				if (typeof value === 'string') {
					const lower = value.toLowerCase();
					if (words.every((w) => lower.includes(w))) found(path, value);
				} else if (Array.isArray(value)) value.forEach((v, i) => walk(v, path ? `${path}.${i}` : String(i), found));
				else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) if (k !== '$schema') walk(v, path ? `${path}.${k}` : k, found);
			};
			// Every document is checked even once the limit is reached, so the answer can say how many matched in all.
			let matched = 0;
			for (const d of documents) {
				const text = await source.readText(join(site.root, d.file));
				if (text === null) continue;
				let parsed: unknown;
				try {
					parsed = JSON.parse(text);
				} catch {
					continue;
				}
				// Who can sign in is never shown through the connector, as read_document leaves it out.
				if (site.collections[d.collection]?.kind === 'settings' && parsed && typeof parsed === 'object') for (const list of SIGN_IN_LISTS) delete (parsed as Record<string, unknown>)[list];
				const matches: { where: string; text: string }[] = [];
				walk(parsed, '', (where, value) => {
					if (matches.length >= 5) return;
					const at = Math.max(0, value.toLowerCase().indexOf(words[0]!) - 60);
					matches.push({ where, text: `${at > 0 ? '…' : ''}${value.slice(at, at + 200)}${value.length > at + 200 ? '…' : ''}` });
				});
				if (!matches.length) continue;
				matched += 1;
				if (results.length < max) results.push({ collection: d.collection, path: d.path, title: d.title, ...(d.url ? { address: `${origin}${d.url}` } : {}), editor: editorLink(d, documents), matches });
			}
			log(`search query=${logValue(query)} results=${results.length} matched=${matched}`);
			return ok({
				results,
				matched_documents: matched,
				...(matched > results.length ? { cut_short: `Showing ${results.length} of ${matched} matching documents. To see the rest, add more words to narrow the search, or raise "limit" (up to 50).` } : {}),
				note: 'In "where", blocks.2.heading is the field "heading" of the block at position 2.',
			});
		}),
	);

	mcp.registerTool(
		'caracms_read_document',
		{
			title: 'Read a document',
			description: "One document's content as the editor has it now: unpublished changes show, not what's live. A page's blocks are listed with their positions, which caracms_update_document takes.",
			inputSchema: z.object({ collection: collectionInput, path: pathInput }),
			annotations: reads,
		},
		guarded(async ({ collection, path }) => {
			collectionOf(collection);
			const opened = await store.read(collection, path);
			const documents = await store.list();
			log(`read_document ${logValue(`${collection}/${path}`)}`);
			const content = JSON.parse(opened.text) as Record<string, unknown>;
			delete content.$schema;
			if (opened.entry.kind === 'settings' || collection === 'settings') for (const list of SIGN_IN_LISTS) delete content[list];
			const waiting = (await actions.waiting(person)).find((w) => w.file === opened.entry.file);
			return ok({
				collection,
				path,
				title: opened.document.title,
				...(opened.entry.url ? { address: `${origin}${opened.entry.url}` } : {}),
				editor: editorLink({ collection, path }, documents),
				state: waiting ? { waiting: waiting.change, changed_by: waiting.editors.map((e) => e.person.email) } : { waiting: false },
				...(Array.isArray(content.blocks)
					? { blocks: (content.blocks as unknown[]).map((b, position) => ({ position, type: (b as { type?: unknown } | null)?.type ?? ((b as { shared?: unknown } | null)?.shared ? `shared: ${String((b as { shared: unknown }).shared)}` : 'unknown') })) }
					: {}),
				content,
			});
		}),
	);

	/** Read, apply, write, commit: one document's changes, in turn with any other call for it. */
	mcp.registerTool(
		'caracms_update_document',
		{
			title: 'Change a document',
			description:
				'Change a document by field, block and row; never send the whole document back. Each change is set, add_block, remove_block, move_block, add_row, remove_row or move_row. The result is a draft: saved and waiting, not live. A value that doesn\'t fit its field is not taken, and the answer gives that field\'s rule; the changes that do fit are saved. Refused when someone is editing the document: say who, and stop.',
			inputSchema: z.object({ collection: collectionInput, path: pathInput, changes: z.array(changeInput).min(1).max(100) }),
			annotations: writes,
		},
		guarded(async ({ collection, path, changes }) => {
			const c = collectionOf(collection);
			return inTurn(queueOf(collection, path), async () => {
				const documents = await store.list();
				const warnings = await warningContext(documents);
				const first = await store.read(collection, path);
				const file = first.entry.file;
				const result = await writing(file, async () => {
					const opened: AnyOpenedDocument = await store.read(collection, path);
					// The document as saving would store it: each change's values are read back from this.
					const roundTrip = (document: AnyOpenedDocument['document']) => parseAnyDocument(JSON.parse(writeText(site, collection, { file, base: opened.text, document })), site, c);
					const applied = applyChanges(site, c, opened.document, changes as Change[], warnings, roundTrip);
					if (!applied.taken.length) return { opened, applied, written: null as null | { version: string; text: string; committed: boolean } };
					const request = { file, base: opened.text, document: applied.document };
					const text = writeText(site, collection, request);
					if (Buffer.byteLength(text, 'utf8') > MAX_BODY_BYTES) throw new WriteRefused(413, 'That would make the document larger than 2 MB, so it wasn\'t saved.');
					if (text === opened.text) return { opened, applied, written: { version: opened.version, text, committed: true } };
					// Two servers during a deploy write as one tab, so the store would take the other
					// server's autosave for this tab's own and replace it: look again just before
					// writing, and if the document moved, `writing` reads it again and starts over.
					if ((await store.read(collection, path)).text !== opened.text) throw new WriteRefused(409, 'The document changed while this change was being made, so it wasn\'t saved. Read it again and send the change again.', { code: 'moved' });
					const written = await store.write(request, context(true));
					const committed = await commitNow([file]);
					return { opened, applied, written: { version: written.version, text, committed } };
				});
				const { applied, written, opened } = result;
				const link = editorLink({ collection, path }, documents);
				const notTaken = applied.notTaken.map((n: NotTaken) => ({
					change: n.change,
					where: n.where,
					reason: n.reason,
					...(n.elsewhere ? { done_in_the_editor: elsewhere('sign_in_lists', origin) } : {}),
				}));
				log(`update_document ${logValue(file)} taken=${applied.taken.length} not_taken=${applied.notTaken.length}`);
				if (!written) return fail(`Nothing was saved to ${opened.document.title || path}: none of the changes was taken.`, { not_taken: notTaken });
				// Someone's write straight after this one (a person opening the link at once): say so, so the answer isn't taken as how it stands.
				const after = await store.read(collection, path).catch(() => null);
				const kept = after !== null && after.text === written.text;
				const missingAlt = missingAltIn(site, collection, written.text).map((m) => ({ ...(m.block !== null ? { block: m.block } : {}), field: m.path, label: m.label }));
				return ok({
					saved: true,
					state: 'A draft: saved and waiting, not live. Nothing is published until the person asks.',
					...(written.committed ? {} : { note: NOT_YET_COMMITTED }),
					document: { collection, path, title: applied.document.title },
					changed: applied.taken.map((t) => t.summary),
					...(notTaken.length ? { not_taken: notTaken } : {}),
					...(kept ? {} : { check: 'The document changed again right after this was saved. Read it to see how it stands.' }),
					...(missingAlt.length ? { images_without_alt_text: missingAlt, alt_text_note: 'Offer alt text for these: use caracms_view_image to see each one, then set it in the image\'s value.' } : {}),
					editor: link,
					...(opened.entry.url ? { address_when_published: `${origin}${opened.entry.url}` } : {}),
				});
			});
		}),
	);

	mcp.registerTool(
		'caracms_create_document',
		{
			title: 'Make a new document',
			description: 'Make a new document in a collection, by the editor\'s rules for it. It starts with a title and nothing else: add its content with caracms_update_document. The new document is a draft. A shared block needs `block_type`.',
			inputSchema: z.object({
				collection: collectionInput,
				path: z.string().describe('The new document\'s path inside the collection: lower-case words joined with hyphens, with "/" between levels (for example "services/roofing"). On a page it becomes the address.'),
				title: z.string().describe('Its title.'),
				block_type: z.string().optional().describe('For a shared block only: the block type.'),
			}),
			annotations: writes,
		},
		guarded(async ({ collection, path, title, block_type }) => {
			collectionOf(collection);
			const request = parseCreateBody({ collection, path, title, ...(block_type ? { blockType: block_type } : {}) });
			return inTurn(queueOf(request.collection, request.path), async () => {
				const made = await store.create(request, context(false));
				// Making a document can edit Site Settings too (its place in a hand-ordered
				// collection, a redirect at its address taken out, a folder), as this tab's
				// autosave: committed and let go of with it.
				const settings = (await live.locks.read(SITE_SETTINGS_FILE))?.lock.tab === tab;
				const committed = await commitNow([made.file, ...(settings ? [SITE_SETTINGS_FILE] : [])]);
				const documents = await store.list();
				log(`create_document ${logValue(made.file)}`);
				return ok({
					created: true,
					state: 'A draft: saved and waiting, not live.',
					...(committed ? {} : { saving: NOT_YET_COMMITTED }),
					document: { collection: made.collection, path: made.path, title: request.title },
					...(made.orderError ? { note: made.orderError } : {}),
					editor: editorLink(made, documents),
					...(made.url ? { address_when_published: `${origin}${made.url}` } : {}),
				});
			});
		}),
	);

	mcp.registerTool(
		'caracms_delete_document',
		{
			title: 'Delete a document',
			description: 'Delete a document, by the editor\'s rules. It becomes "deleted, waiting": still live until the next publish, and caracms_discard_changes brings it back before then.',
			inputSchema: z.object({ collection: collectionInput, path: pathInput }),
			annotations: destroys,
		},
		guarded(async ({ collection, path }) => {
			collectionOf(collection);
			return inTurn(queueOf(collection, path), async () => {
				const opened = await store.read(collection, path);
				const gone = await writing(opened.entry.file, async () => {
					const done = await store.delete({ collection, path }, context(false));
					return { ...done, committed: await commitNow([done.file]) };
				});
				log(`delete_document ${logValue(gone.file)}`);
				return ok({
					deleted: true,
					state: 'Deleted, waiting: it comes off the live site at the next publish. caracms_discard_changes brings it back before then.',
					...(gone.committed ? {} : { note: NOT_YET_COMMITTED }),
					document: { collection, path, title: opened.document.title },
				});
			});
		}),
	);

	mcp.registerTool(
		'caracms_discard_changes',
		{
			title: 'Put a document back to what\'s live',
			description: "Put one waiting document back to what's live. This is not an undo of the last edit: it removes every unpublished change to the document, whoever made it, and brings back a document deleted since the last publish. The answer names everyone whose changes went. Refused while someone is editing the document, and for Site Settings.",
			inputSchema: z.object({ collection: collectionInput, path: pathInput }),
			annotations: destroys,
		},
		guarded(async ({ collection, path }) => {
			const c = collectionOf(collection);
			if (c.kind === 'settings') {
				return fail("Site Settings can't be discarded through the connector: its sign-in lists apply as soon as they're saved, so putting it back could let someone in who was just removed. Discard it in the editor.", { done_in_the_editor: elsewhere('sign_in_lists', origin) });
			}
			return inTurn(queueOf(collection, path), async () => {
				const waiting = await actions.waiting(person);
				const entry = waiting.find((w) => w.collection === collection && w.path === path);
				if (!entry) return fail(`${collection}/${path} has no unpublished changes, so there is nothing to discard.`);
				// Anyone with the document open, the key's own person in a browser tab included:
				// discarding would throw away what they're typing (the write path refuses alike).
				const held = await live.locks.read(entry.file);
				if (held && held.lock.tab !== tab && live.locks.holds(held.lock, false)) {
					const yours = held.lock.person.email.toLowerCase() === person.email.toLowerCase();
					return fail(
						`${entry.title} is being edited by ${yours ? 'you, in another tab' : `${displayName(held.lock.person)} (${held.lock.person.email})`}, so its changes weren't discarded. Nothing was changed. Tell the person and stop: don't try again until ${yours ? 'that tab is closed' : "they've finished"}.`,
						{ editing: { name: displayName(held.lock.person), email: held.lock.person.email, since: new Date(held.lock.since).toISOString() } },
					);
				}
				const whose = new Map(entry.editors.map((e) => [e.person.email.toLowerCase(), e.person]));
				const done = await actions.discard(person, tab, entry.file);
				for (const p of done.people) whose.set(p.email.toLowerCase(), p);
				log(`discard_changes ${logValue(entry.file)}`);
				return ok({
					discarded: true,
					document: { collection, path, title: entry.title },
					now: entry.change === 'new' ? 'It was new, so it is gone.' : entry.change === 'deleted' ? 'It was deleted, and it is back.' : "It is back to what's live.",
					changes_removed_were_by: [...whose.values()].map((p) => ({ name: displayName(p), email: p.email })),
				});
			});
		}),
	);

	const mediaOf = () => {
		const side = imagesSide({ site, store, mode: 'live', person, ...(ctx.media ?? {}) });
		if (side instanceof Response) throw new WriteRefused(503, "This site's media library isn't set up, so images can't be listed, shown or uploaded here.");
		return side;
	};

	mcp.registerTool(
		'caracms_list_media',
		{
			title: 'List the media library',
			description: 'The images in the media library, newest first: each with its key (what an image field takes), name, who uploaded it and when, its size, and the pages that use it. Narrow by part of a name (`query`) or by who uploaded (`by`, an email address).',
			inputSchema: z.object({
				query: z.string().optional().describe('Part of a file name.'),
				by: z.string().optional().describe("An uploader's email address."),
				limit: z.number().int().min(1).max(100).optional().describe('The most to return (30 unless set).'),
			}),
			annotations: reads,
		},
		guarded(async ({ query, by, limit }) => {
			const side = mediaOf();
			const all = await side.library.images(side.signing, await mediaUses(store, site));
			const q = query?.trim().toLowerCase();
			const who = by?.trim().toLowerCase();
			const found = all.filter((i) => (!q || i.name.toLowerCase().includes(q)) && (!who || (i.by ?? '').toLowerCase() === who));
			log(`list_media${q ? ` query=${logValue(q)}` : ''}${who ? ` by=${logValue(who)}` : ''} results=${found.length}`);
			return ok({
				total: found.length,
				images: found.slice(0, limit ?? 30).map((i) => ({
					key: i.key,
					name: i.name,
					uploaded_by: i.by,
					uploaded_at: i.uploadedAt,
					...(i.w && i.h ? { width: i.w, height: i.h } : {}),
					used_on: i.usedIn.map((u) => `${u.collection}/${u.path}`),
				})),
				note: 'To use one: set an image field to { "key": "<key>", "alt": "<what the picture shows>" }. caracms_view_image shows a picture, for writing its alt text.',
			});
		}),
	);

	mcp.registerTool(
		'caracms_view_image',
		{
			title: 'See an image',
			description: 'A small copy of one library image (its longest side at most 1,024 pixels), to choose between photos or write alt text. An SVG, or a file that isn\'t a picture, is answered with its name and type only.',
			inputSchema: z.object({ key: z.string().describe("The image's key, from caracms_list_media.") }),
			annotations: reads,
		},
		guarded(async ({ key }) => {
			const side = mediaOf();
			if (!/^uploads\/[0-9a-f]{12}\/[^/\u0000-\u001f\u007f]{1,255}$/.test(key)) return fail("That isn't a library key. Keys come from caracms_list_media.");
			const meta = await side.library.metaOf(key);
			if (!meta) return fail(`There is no "${key}" in the media library.`);
			const fileName = meta.name ?? key.split('/').pop()!;
			log(`view_image ${logValue(key)}`);
			if (isFileKey(key) || !isResizable(key)) {
				return ok({ key, name: fileName, type: meta.contentType ?? key.split('.').pop(), shown: false, note: isFileKey(key) ? "This is a file, not a picture, so it can't be shown." : "This kind of image (SVG or GIF) can't be shown here." });
			}
			// The image is fine and in the library when only the small copy fails: say so, and don't count it as the person's failure.
			const noCopy = (why: string) => {
				log(`view_image no copy ${logValue(key)}: ${why}`);
				return fail(`${fileName} is fine and safe in the media library; only a small copy to look at couldn't be made right now. Try again in a minute, or carry on without seeing it.`);
			};
			let response: Response;
			try {
				response = await (ctx.media?.fetch ?? fetch)(imageUrl(side.signing, key, { width: 1024, height: 1024, resize: 'fit' }), { signal: AbortSignal.timeout(20_000) });
			} catch (error) {
				return noCopy(error instanceof Error ? error.message : String(error));
			}
			if (!response.ok) return noCopy(`answered ${response.status}`);
			const bytes = Buffer.from(await response.arrayBuffer());
			if (bytes.byteLength > 4_000_000) return fail(`The copy of ${fileName} came back too large to show.`);
			return {
				content: [
					{ type: 'text', text: JSON.stringify({ key, name: fileName, ...(meta.w && meta.h ? { original_width: meta.w, original_height: meta.h } : {}) }) },
					{ type: 'image', data: bytes.toString('base64'), mimeType: response.headers.get('content-type')?.split(';')[0] || 'image/webp' },
				],
			};
		}),
	);

	mcp.registerTool(
		'caracms_upload_link',
		{
			title: 'Get a link for uploading images',
			description: `A one-time address on the site that takes new images into the media library: good for 15 minutes and up to 50 images. Give it to the person to open in a browser and drop files on. With a shell, send each file as raw bytes instead: curl -X POST --data-binary @photo.jpg -H "X-Caracms-File-Name: photo.jpg" "<link>" (the answer is the file's library entry, with its key). Images only; every file is recorded as uploaded by the key's person. The link can only add files.`,
			inputSchema: z.object({}),
			annotations: writes,
		},
		guarded(async () => {
			mediaOf();
			const link = await ctx.uploads.make(person.email);
			log('upload_link made');
			return ok({
				link: `${origin}${link.path}`,
				good_until: new Date(link.expiresAt).toISOString(),
				takes: 'Up to 50 images, 40 MB each.',
				for_a_person: 'Open the link in a browser and drop the images on the page.',
				with_a_shell: `curl -X POST --data-binary @photo.jpg -H "X-Caracms-File-Name: photo.jpg" "${origin}${link.path}"`,
				then: 'List what came in with caracms_list_media (by the person\'s address), newest first.',
			});
		}),
	);

	mcp.registerTool(
		'caracms_waiting',
		{
			title: 'What is waiting to publish',
			description: "Everything with unpublished changes on the site, as the editor's Publish list has it: each document, whether it's new, changed or deleted, who changed it, anyone editing it now, and anything publish would hold back with the reason.",
			inputSchema: z.object({}),
			annotations: reads,
		},
		guarded(async () => {
			const waiting = await actions.waiting(person);
			const documents = await store.list();
			log(`waiting results=${waiting.length}`);
			return ok({ waiting: waiting.map((w) => waitingEntry(w, documents)) });
		}),
	);

	type Waiting = Awaited<ReturnType<typeof actions.waiting>>[number];
	const waitingEntry = (w: Waiting, documents: readonly ListedDocument[]) => ({
		title: w.title,
		...(w.collection && w.path ? { collection: w.collection, path: w.path, editor: editorLink({ collection: w.collection, path: w.path }, documents) } : { file: w.file }),
		change: w.change,
		changed_by: w.editors.map((e) => e.person.email),
		...(w.editingNow.length ? { being_edited_by: w.editingNow.map((p) => p.email) } : {}),
		...(w.heldBack ? { publish_would_hold_it_back: w.heldBack } : {}),
		...(w.movedFrom ? { moved_from: w.movedFrom } : {}),
	});

	mcp.registerTool(
		'caracms_publish',
		{
			title: 'Publish the site',
			description: "Publish everything waiting on the whole site, other people's changes included, and start a deploy of the live site. Use it only when the person asks to publish. The answer lists each document that went out and whose changes it held, and anything held back with the reason. If a publish is already running, this joins it and says so.",
			inputSchema: z.object({}),
			annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
		},
		guarded(async () => {
			// The waiting list first: the publish record doesn't say whose changes went.
			const before = await actions.waiting(person);
			const documents = await store.list();
			const answer = await actions.publish(person);
			log(`publish result=${answer.result}`);
			const held = answer.held ?? [];
			const heldFiles = new Set(held.map((h) => h.file));
			if (answer.result === 'nothing-waiting') return ok({ published: false, result: 'Nothing is waiting, so nothing was published.' });
			if (answer.result === 'joined') {
				return ok({ published: true, result: 'A publish was already running, or this one is taking a while: it carries on. Ask caracms_publish_status how it stands.', waiting_when_asked: before.map((w) => waitingEntry(w, documents)), status: answer.publish.state });
			}
			if (answer.result === 'held-back') {
				return ok({ published: false, result: 'Nothing was published: everything waiting was held back.', held_back: held.map((h) => ({ title: h.title, reason: h.reason })) });
			}
			const went = before.filter((w) => !heldFiles.has(w.file));
			return ok({
				published: true,
				result: 'Published. The live site is being deployed: caracms_publish_status says when it is live.',
				went_out: went.map((w) => ({ title: w.title, ...(w.collection && w.path ? { collection: w.collection, path: w.path } : { file: w.file }), change: w.change, changes_by: w.editors.map((e) => e.person.email) })),
				...(held.length ? { held_back: held.map((h) => ({ title: h.title, reason: h.reason })) } : {}),
				status: answer.publish.state,
			});
		}, true),
	);

	mcp.registerTool(
		'caracms_publish_status',
		{
			title: 'Has the last publish gone live',
			description: "Where the last publish stands, as the editor shows it: publishing, live, failed, or slow (taking longer than usual; it may have failed).",
			inputSchema: z.object({}),
			annotations: reads,
		},
		guarded(async () => {
			const view = await actions.publishStatus();
			log(`publish_status state=${view.state}`);
			const said: Record<typeof view.state, string> = {
				none: 'Nothing has been published yet.',
				publishing: 'The last publish is on its way to the live site.',
				live: view.assumed ? 'The last publish went out. This site has no deploy to watch, so it is taken to be live.' : 'The last publish is live.',
				failed: `The last publish failed to deploy.${view.canTryAgain ? ' Try again is offered in the editor.' : ' A developer can redeploy it.'}`,
				slow: 'The last publish is taking longer than usual. It may have failed.',
			};
			return ok({
				state: view.state,
				meaning: said[view.state],
				running_now: view.running,
				...(view.record ? { last_publish: { at: view.record.at, by: view.record.by?.email ?? null, documents: view.record.titles ?? [] } } : {}),
				editor: `${origin}${ADMIN}`,
			});
		}),
	);

	return mcp;
}
