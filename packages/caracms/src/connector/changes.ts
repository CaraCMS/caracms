/**
 * The connector's edits to one document: changes by field, block and row, applied to the
 * document as the store read it, so a long page is never sent back whole by a model
 * retyping it.
 *
 * **Changes apply in order**, and each index (a block, a row, a place to put one) is counted
 * in the document as it stands after the changes before it.
 *
 * **A value that doesn't fit its field is refused with the field's rule**, never saved
 * emptied: saving re-parses every field by its schema, and a value that doesn't fit would be
 * dropped without a word. The other changes in the same call still apply. As a backstop, a
 * caller that passes `roundTrip` has each value read back from the document as saving would
 * store it, and a change whose words don't all survive is refused too.
 *
 * Pure: no store, no request. The caller reads the document, calls `applyChanges`, and
 * writes what comes back.
 */
import type { ResolvedBlock, ResolvedCollection, ResolvedSite } from '../config.ts';
import { emptyBlock, sharedEntryOf, type AnyDocument, type DocumentBlock } from '../document.ts';
import { fieldAt, fieldWarnings, getAtPath, inRange, isIndexPart, parseDay, parseField, setAtPath, splitPath, type Field, type Fields, type FieldWarningCode, type ListField, type WarningContext } from '../fields.ts';
import { parseMedia } from '../media-value.ts';

export type Change =
	| { op: 'set'; block?: number; field: string; value: unknown }
	| { op: 'add_block'; type: string; at?: number; fields?: Record<string, unknown> }
	| { op: 'remove_block'; block: number }
	| { op: 'move_block'; block: number; to: number }
	| { op: 'add_row'; block?: number; field: string; at?: number; value: unknown }
	| { op: 'remove_row'; block?: number; field: string; row: number }
	| { op: 'move_row'; block?: number; field: string; row: number; to: number };

export interface Taken {
	/** The change's place in the call. */
	change: number;
	/** What it did, in a sentence. */
	summary: string;
}

export interface NotTaken {
	change: number;
	/** The field, block or row it was for, as the call named it. */
	where: string;
	/** Why: the field's rule, or what was wrong with the change. */
	reason: string;
	/** Set when this is done somewhere else in the editor (the sign-in lists). */
	elsewhere?: 'sign-in-lists';
}

export interface ChangeResult {
	document: AnyDocument;
	taken: Taken[];
	notTaken: NotTaken[];
}

type Site = Pick<ResolvedSite, 'blocks' | 'collections'>;

/** Site Settings' two lists that decide who gets in. They apply from the draft, so they are changed only in the editor. */
export const SIGN_IN_LISTS = ['editors', 'readers'] as const;

/** Warnings that mean the value wouldn't be kept as sent. The rest (a missing alt text, a link to a hidden page) are advice. */
const BLOCKING: ReadonlySet<FieldWarningCode> = new Set<FieldWarningCode>(['disallowed-kind', 'link-off', 'italic-off', 'unreadable', 'out-of-range', 'wrong-kind', 'missing-reference', 'half-link', 'link-rule', 'too-many']);

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const labelOf = (field: Field, key: string) => field.label ?? key;
const isLines = (v: unknown): boolean => Array.isArray(v) && v.every((l) => typeof l === 'string');
const named = (keys: string[]) => keys.map((k) => JSON.stringify(k)).join(', ');

/** What an image value and a clip value can hold: anything else would be dropped on saving. */
const IMAGE_KEYS = ['key', 'alt', 'decorative', 'focal', 'w', 'h'];
const CLIP_KEYS = ['video', 'play', 'poster', 'name', 'duration', 'w', 'h'];
/** The document's own one-line texts take no line breaks or control characters, as a new document's title doesn't. */
const CONTROL = /\p{Cc}/u;
const MAX_TITLE = 200;

/** A field's rule in a sentence: what a value for it has to be. */
export function ruleOf(field: Field): string {
	switch (field.kind) {
		case 'text':
			return field.multiline ? 'text (line breaks allowed)' : 'one line of text';
		case 'number': {
			const range = field.min !== undefined && field.max !== undefined ? ` from ${field.min} to ${field.max}` : field.min !== undefined ? ` of at least ${field.min}` : field.max !== undefined ? ` of at most ${field.max}` : '';
			return `a number${range}, or null for none`;
		}
		case 'toggle':
			return 'true or false';
		case 'select':
			return `one of: ${field.options.map((o) => JSON.stringify(o.value)).join(', ')}`;
		case 'date':
			return 'a date as "YYYY-MM-DD", or null for none';
		case 'reference':
			return `the path of a document in the "${field.to}" collection, or null for none`;
		case 'media':
			return `${field.only === 'video' ? 'a clip' : 'an image'} from the media library as { "key": "…", "alt": "…" }, or null for none`;
		case 'link':
			return field.addressOnly ? 'a link as { "href": "…" }' : 'a link as { "label": "…", "href": "…" }';
		case 'buttons':
			return `a list of at most ${field.max} buttons, each { "label": "…", "href": "…", "style": ${field.styles.map((s) => JSON.stringify(s.value)).join(' | ')} }`;
		case 'richText': {
			const kinds = ['p', ...field.headings, ...(field.heading ? [] : ['ul', 'ol'])];
			const marks = field.heading ? '**bold**' : `**bold**, *italic*${field.links ? ' and [links](/address)' : ' (no links)'}`;
			return `rich text: a list of blocks, each one of ${kinds.map((k) => `{ "${k}": ${k === 'ul' || k === 'ol' ? '["…"]' : '"…"'} }`).join(', ')}, with ${marks} inside the text`;
		}
		case 'lockup':
			return 'a list of lines of text, like ["First line", "Second line"]';
		case 'list':
			return `a list${field.min !== undefined ? ` of at least ${field.min}` : ''}${field.max !== undefined ? `${field.min !== undefined ? ' and' : ' of'} at most ${field.max}` : ''} ${field.itemNoun ?? 'rows'}`;
		case 'group':
			return `an object with the fields ${Object.keys(field.fields).join(', ')}`;
	}
}

/** Why `raw` wouldn't be kept for `field` as sent, or null when it fits. */
export function whyNotTaken(field: Field, raw: unknown, key: string, context: WarningContext): string | null {
	const no = () => `${labelOf(field, key)} takes ${ruleOf(field)}.`;
	switch (field.kind) {
		case 'text':
			if (typeof raw !== 'string') return no();
			break;
		case 'number':
			if (raw !== null && (typeof raw !== 'number' || !Number.isFinite(raw))) return no();
			if (typeof raw === 'number' && !inRange(field, raw)) return no();
			break;
		case 'toggle':
			if (typeof raw !== 'boolean') return no();
			break;
		case 'select':
			if (!field.options.some((o) => o.value === raw)) return no();
			break;
		case 'date':
			if (raw !== null && raw !== '' && parseDay(raw) === null) return no();
			break;
		case 'reference':
			if (raw !== null && typeof raw !== 'string') return no();
			break;
		case 'media': {
			if (raw === null) break;
			if (isObject(raw)) {
				const extra = Object.keys(raw).filter((k) => !('video' in raw && !('key' in raw) ? CLIP_KEYS : IMAGE_KEYS).includes(k));
				if (extra.length) return `${labelOf(field, key)} has no ${named(extra)}: it takes ${ruleOf(field)}.`;
			}
			const value = parseMedia(raw);
			if (!value) return no();
			if (field.only === 'image' && !('key' in value)) return no();
			if (field.only === 'video' && !('video' in value)) return no();
			break;
		}
		case 'link':
			if (!isObject(raw) || typeof raw.href !== 'string' || (!field.addressOnly && raw.label !== undefined && typeof raw.label !== 'string')) return no();
			break;
		case 'buttons':
			if (!Array.isArray(raw) || raw.some((b) => !isObject(b) || typeof b.label !== 'string' || (b.style !== undefined && !field.styles.some((s) => s.value === b.style)))) return no();
			if (raw.length > field.max) return no();
			break;
		case 'richText':
			if (typeof raw !== 'string' && !Array.isArray(raw)) return no();
			break;
		case 'lockup':
			// Its lines, or { "lines": [...], "phone": [...] } once it has lines of its own on a phone.
			if (isObject(raw)) {
				const extra = Object.keys(raw).filter((k) => k !== 'lines' && k !== 'phone');
				if (extra.length) return `${labelOf(field, key)} has no ${named(extra)}: it takes ${ruleOf(field)}.`;
				if (!isLines(raw.lines) || (raw.phone !== undefined && raw.phone !== null && !isLines(raw.phone))) return no();
			} else if (!isLines(raw)) return no();
			break;
		case 'list': {
			if (!Array.isArray(raw)) return no();
			if (field.max !== undefined && raw.length > field.max) return no();
			if (field.min !== undefined && raw.length < field.min) return no();
			for (const [i, row] of raw.entries()) {
				const why = whyRowNotTaken(field, row, `${key}.${i}`, context);
				if (why) return why;
			}
			break;
		}
		case 'group': {
			const why = whyFieldsNotTaken(field.fields, raw, key, context);
			if (why) return why;
			break;
		}
	}
	const [warning] = fieldWarnings(field, raw, context, key).filter((w) => BLOCKING.has(w.code));
	return warning ? `${labelOf(field, key)}: ${warning.message}` : null;
}

function whyFieldsNotTaken(fields: Fields, raw: unknown, key: string, context: WarningContext): string | null {
	if (!isObject(raw)) return `${key} takes an object with the fields ${Object.keys(fields).join(', ')}.`;
	for (const [k, v] of Object.entries(raw)) {
		if (!Object.hasOwn(fields, k)) return `${key} has no field "${k}". Its fields are ${Object.keys(fields).join(', ')}.`;
		const why = whyNotTaken(fields[k]!, v, `${key}.${k}`, context);
		if (why) return why;
	}
	return null;
}

/** One row of a list: the item's value, or an object of the row's fields. */
function whyRowNotTaken(list: ListField, raw: unknown, key: string, context: WarningContext): string | null {
	return list.item ? whyNotTaken(list.item, raw, key, context) : whyFieldsNotTaken(list.fields ?? {}, raw, key, context);
}

/** Where a change's fields live: the schema, the data, and how to put changed data back. */
interface Scope {
	fields: Fields;
	data: Record<string, unknown>;
	put(data: Record<string, unknown>): void;
	name: string;
}

class Refuse extends Error {
	readonly elsewhere?: 'sign-in-lists';
	constructor(message: string, elsewhere?: 'sign-in-lists') {
		super(message);
		this.elsewhere = elsewhere;
	}
}

const position = (n: unknown, what: string, max: number): number => {
	if (typeof n !== 'number' || !Number.isInteger(n) || n < 0 || n > max) throw new Refuse(max < 0 ? `There is no ${what} to name.` : `${what} must be a whole number from 0 to ${max}.`);
	return n;
};

/** The words in a value's text, numbers and true/false, lower-cased: what has to survive saving. */
function wordsOf(value: unknown, out = new Set<string>()): Set<string> {
	if (typeof value === 'string') for (const [w] of value.toLowerCase().matchAll(/[\p{L}\p{N}]+/gu)) out.add(/^\d+$/.test(w) ? w.replace(/^0+(?=\d)/, '') : w);
	else if (typeof value === 'number' || typeof value === 'boolean') wordsOf(String(value), out);
	else if (Array.isArray(value)) for (const v of value) wordsOf(v, out);
	else if (isObject(value)) for (const v of Object.values(value)) wordsOf(v, out);
	return out;
}

/** A group's value with `asked` laid over what it holds now, sub-group by sub-group: a sub-field left out keeps its value. */
function mergeGroup(fields: Fields, now: unknown, asked: Record<string, unknown>): Record<string, unknown> {
	const out: Record<string, unknown> = isObject(now) ? { ...now } : {};
	for (const [k, v] of Object.entries(asked)) {
		const f = Object.hasOwn(fields, k) ? fields[k] : undefined;
		out[k] = f?.kind === 'group' && isObject(v) ? mergeGroup(f.fields, out[k], v) : v;
	}
	return out;
}

/** A value a change asked for, and how to read it back once the document has been through saving. */
interface Asked {
	label: string;
	rule: string;
	value: unknown;
	read: () => unknown;
}

/**
 * Apply `changes` to `document` (as the store read it). Returns the changed document with
 * what was taken and what wasn't. The document passed in is not modified.
 *
 * `roundTrip`: the document as saving would store it (written, then read back). After each
 * change, every value it set is read back from that, and a change whose value lost words on
 * the way (emptied, or part of it dropped) is refused like any other.
 */
export function applyChanges(site: Site, collection: ResolvedCollection, document: AnyDocument, changes: readonly Change[], context: WarningContext = {}, roundTrip?: (document: AnyDocument) => AnyDocument): ChangeResult {
	let doc: AnyDocument = structuredClone(document);
	const taken: Taken[] = [];
	const notTaken: NotTaken[] = [];
	const kind = doc.kind ?? 'sections';

	const blocksOf = (): DocumentBlock[] => {
		if (doc.kind !== undefined && doc.kind !== 'sections') throw new Refuse(`${collection.label} documents have no blocks.`);
		return (doc as { blocks: DocumentBlock[] }).blocks;
	};
	const blockDef = (block: DocumentBlock): ResolvedBlock => {
		if (sharedEntryOf(block) !== undefined) throw new Refuse(`That block is the shared block "${sharedEntryOf(block)}": change it in the shared collection, where every page that uses it gets the change.`);
		const def = block.known ? site.blocks[block.type] : undefined;
		if (!def) throw new Refuse(`That block's type ("${block.type}") isn't one this site knows, so it can't be changed here.`);
		return def;
	};

	const scopeOf = (block: number | undefined): Scope => {
		if (block !== undefined) {
			const blocks = blocksOf();
			const i = position(block, 'block', blocks.length - 1);
			const b = blocks[i]!;
			return { fields: blockDef(b).fields, data: b.data, put: (data) => (blocks[i] = { ...b, data }), name: `block ${i} (${blockDef(b).label})` };
		}
		if (doc.kind === 'shared') {
			const b = doc.block;
			return { fields: blockDef(b).fields, data: b.data, put: (data) => ((doc as { block: DocumentBlock }).block = { ...b, data }), name: blockDef(b).label };
		}
		const fields = collection.fields ?? {};
		const data = ((doc as { data?: Record<string, unknown> }).data ?? {}) as Record<string, unknown>;
		return { fields, data, put: (next) => ((doc as { data?: Record<string, unknown> }).data = next), name: collection.label };
	};

	/** Every row a path names (`team.2.name`: row 2 of team) has to be there already: an index past the end would write empty rows. */
	const rowsThere = (scope: Scope, path: string) => {
		const parts = splitPath(path);
		for (const [i, part] of parts.entries()) {
			if (!isIndexPart(part)) continue;
			const at = parts.slice(0, i).join('.');
			const rows = getAtPath(scope.data, at);
			const n = Array.isArray(rows) ? rows.length : 0;
			if (Number(part) < n) continue;
			const list = fieldAt(scope.fields, at);
			const noun = list?.kind === 'list' ? (list.itemNoun ?? 'rows') : 'rows';
			throw new Refuse(`${list ? labelOf(list, at) : at} has ${n} ${noun}${n ? ` (0 to ${n - 1})` : ''}, so there is no row ${part}. Add one with add_row.`);
		}
	};

	/** The list field at `path` in a scope, with its rows as they stand. */
	const listAt = (scope: Scope, path: unknown): { list: ListField; rows: unknown[] } => {
		if (typeof path !== 'string' || !path) throw new Refuse('"field" names the list.');
		guardSettings(path);
		rowsThere(scope, path);
		const field = fieldAt(scope.fields, path);
		if (!field) throw new Refuse(noField(scope, path));
		if (field.kind !== 'list') throw new Refuse(`${labelOf(field, path)} isn't a list, so it has no rows. Use "set" to change it.`);
		const rows = getAtPath(scope.data, path);
		return { list: field, rows: Array.isArray(rows) ? rows : [] };
	};
	const noField = (scope: Scope, path: string) => {
		// A path into a field that isn't a group or a list ("link.label"): the field exists, and is set whole.
		const [head] = splitPath(path);
		const whole = head !== undefined && head !== path ? scope.fields[head] : undefined;
		if (whole && whole.kind !== 'group' && whole.kind !== 'list') return `"${head}" on ${scope.name} is set whole, not part by part: set field "${head}" to its full value (${ruleOf(whole)}).`;
		return `${scope.name} has no field "${path}". Its fields are: ${Object.keys(scope.fields).join(', ') || '(none)'}.`;
	};
	const guardSettings = (path: string) => {
		if (kind === 'settings' && (SIGN_IN_LISTS as readonly string[]).includes(splitPath(path)[0] ?? '')) {
			throw new Refuse('Who can sign in is changed in the editor, on the Site Settings screen, not through the connector.', 'sign-in-lists');
		}
	};

	// Search and the warnings name a block's field as "blocks.2.heading" on a page, and a
	// shared block's as "block.heading", so a change may name it that way too: it means the
	// same as block 2, field "heading" (or the shared block's own field "heading").
	const blockPath = (change: Change): Change => {
		const { field, block } = change as { field?: unknown; block?: unknown };
		if (typeof field !== 'string' || block !== undefined) return change;
		if (doc.kind === 'shared') {
			const m = /^block\.(.+)$/.exec(field);
			return m && !fieldAt(site.blocks[doc.block.type]?.fields ?? {}, field) ? ({ ...change, field: m[1]! } as Change) : change;
		}
		const m = /^blocks\.(\d+)\.(.+)$/.exec(field);
		return m && kind === 'sections' ? ({ ...change, block: Number(m[1]), field: m[2]! } as Change) : change;
	};

	const one = (given: Change): { summary: string; asked?: Asked[] } => {
		if (!isObject(given)) throw new Refuse('A change is an object with an "op".');
		const change = blockPath(given);
		switch (change.op) {
			case 'set': {
				if (typeof change.field !== 'string' || !change.field) throw new Refuse('"field" names the field to set.');
				guardSettings(change.field);
				// The document's own keys, beside its collection's fields.
				if (change.block === undefined && change.field === 'title') {
					const title = typeof change.value === 'string' ? change.value.trim() : '';
					if (!title || title.length > MAX_TITLE || CONTROL.test(title)) throw new Refuse(`The title takes one line of text (no line breaks or control characters), at most ${MAX_TITLE} characters, and can't be empty.`);
					doc = { ...doc, title } as AnyDocument;
					return { summary: `Title set to ${JSON.stringify(title)}.` };
				}
				if (change.block === undefined && (change.field === 'seo.title' || change.field === 'seo.description') && (kind === 'sections' || kind === 'fields')) {
					if (typeof change.value !== 'string' || CONTROL.test(change.value.trim())) throw new Refuse(`${change.field} takes one line of text, with no line breaks or control characters.`);
					const key = change.field === 'seo.title' ? 'title' : 'description';
					const seo = { ...((doc as { seo?: Record<string, unknown> }).seo ?? {}) };
					if (change.value.trim()) seo[key] = change.value.trim();
					else delete seo[key];
					doc = { ...doc, seo } as AnyDocument;
					return { summary: `${key === 'title' ? 'The search title' : 'The search description'} set.` };
				}
				if (change.block === undefined && change.field === 'hidden' && kind === 'sections') {
					if (typeof change.value !== 'boolean') throw new Refuse('hidden takes true or false.');
					doc = { ...doc, hidden: change.value } as AnyDocument;
					return { summary: change.value ? 'The page is hidden.' : 'The page is no longer hidden.' };
				}
				const scope = scopeOf(change.block);
				const field = fieldAt(scope.fields, change.field);
				if (!field) throw new Refuse(noField(scope, change.field));
				rowsThere(scope, change.field);
				const why = whyNotTaken(field, change.value, change.field, context);
				if (why) throw new Refuse(why);
				// A group given some of its fields keeps the others as they are.
				const value = field.kind === 'group' && isObject(change.value) ? mergeGroup(field.fields, getAtPath(scope.data, change.field), change.value) : change.value;
				scope.put(setAtPath(scope.data, change.field, parseField(field, value)) as Record<string, unknown>);
				const { block, field: path } = change;
				return {
					summary: `${labelOf(field, path)} set${block !== undefined ? ` on ${scope.name}` : ''}.`,
					asked: [{ label: labelOf(field, path), rule: ruleOf(field), value: change.value, read: () => getAtPath(scopeOf(block).data, path) }],
				};
			}
			case 'add_block': {
				const blocks = blocksOf();
				const def = Object.hasOwn(site.blocks, change.type) ? site.blocks[change.type] : undefined;
				const offered = Object.values(site.blocks).filter((b) => !b.slot && (!collection.blocks || collection.blocks.includes(b.type)));
				if (!def || !offered.includes(def)) throw new Refuse(`${collection.label} can't take a "${change.type}" block. The blocks it takes are: ${offered.map((b) => b.type).join(', ')}.`);
				const fields = change.fields ?? {};
				if (!isObject(fields)) throw new Refuse('"fields" is an object of the new block\'s field values.');
				const made = emptyBlock(def.type, site);
				let data = made.data;
				const given: [string, Field, unknown][] = [];
				for (const [key, value] of Object.entries(fields)) {
					const field = fieldAt(def.fields, key);
					if (!field) throw new Refuse(`${def.label} has no field "${key}". Its fields are: ${Object.keys(def.fields).join(', ')}.`);
					// A new block's lists are empty: a row named by its position ("team.0.name") would be made from nothing.
					if (splitPath(key).some(isIndexPart)) throw new Refuse(`A new block's list is given whole: set "${splitPath(key)[0]}" to all its rows.`);
					const why = whyNotTaken(field, value, key, context);
					if (why) throw new Refuse(why);
					data = setAtPath(data, key, parseField(field, value)) as Record<string, unknown>;
					given.push([key, field, value]);
				}
				const at = change.at === undefined ? blocks.length : position(change.at, '"at"', blocks.length);
				blocks.splice(at, 0, { ...made, data });
				return {
					summary: `Added a ${def.label} block at position ${at}.`,
					asked: given.map(([key, field, value]) => ({ label: labelOf(field, key), rule: ruleOf(field), value, read: () => getAtPath(blocksOf()[at]?.data, key) })),
				};
			}
			case 'remove_block': {
				const blocks = blocksOf();
				const i = position(change.block, 'block', blocks.length - 1);
				const [gone] = blocks.splice(i, 1);
				return { summary: `Removed block ${i} (${site.blocks[gone!.type]?.label ?? (sharedEntryOf(gone!) ? 'a shared block' : gone!.type)}).` };
			}
			case 'move_block': {
				const blocks = blocksOf();
				const i = position(change.block, 'block', blocks.length - 1);
				const to = position(change.to, '"to"', blocks.length - 1);
				const [moved] = blocks.splice(i, 1);
				blocks.splice(to, 0, moved!);
				return { summary: `Moved block ${i} to position ${to}.` };
			}
			case 'add_row': {
				const scope = scopeOf(change.block);
				const { list, rows } = listAt(scope, change.field);
				if (list.max !== undefined && rows.length >= list.max) throw new Refuse(`${labelOf(list, change.field)} takes at most ${list.max} ${list.itemNoun ?? 'rows'}.`);
				const at = change.at === undefined ? rows.length : position(change.at, '"at"', rows.length);
				const why = whyRowNotTaken(list, change.value, `${change.field}.${at}`, context);
				if (why) throw new Refuse(why);
				const [row] = parseField(list, [change.value]) as unknown[];
				const next = [...rows];
				next.splice(at, 0, row);
				scope.put(setAtPath(scope.data, change.field, next) as Record<string, unknown>);
				const { block, field: path } = change;
				return {
					summary: `Added a row to ${labelOf(list, path)} at position ${at}.`,
					asked: [{ label: labelOf(list, path), rule: ruleOf(list), value: change.value, read: () => getAtPath(scopeOf(block).data, `${path}.${at}`) }],
				};
			}
			case 'remove_row': {
				const scope = scopeOf(change.block);
				const { list, rows } = listAt(scope, change.field);
				const i = position(change.row, 'row', rows.length - 1);
				if (list.min !== undefined && rows.length <= list.min) throw new Refuse(`${labelOf(list, change.field)} keeps at least ${list.min} ${list.itemNoun ?? 'rows'}.`);
				const next = [...rows];
				next.splice(i, 1);
				scope.put(setAtPath(scope.data, change.field, next) as Record<string, unknown>);
				return { summary: `Removed row ${i} from ${labelOf(list, change.field)}.` };
			}
			case 'move_row': {
				const scope = scopeOf(change.block);
				const { list, rows } = listAt(scope, change.field);
				const i = position(change.row, 'row', rows.length - 1);
				const to = position(change.to, '"to"', rows.length - 1);
				const next = [...rows];
				const [moved] = next.splice(i, 1);
				next.splice(to, 0, moved);
				scope.put(setAtPath(scope.data, change.field, next) as Record<string, unknown>);
				return { summary: `Moved row ${i} of ${labelOf(list, change.field)} to position ${to}.` };
			}
			default:
				throw new Refuse(`"op" must be one of set, add_block, remove_block, move_block, add_row, remove_row, move_row.`);
		}
	};

	for (const [i, change] of changes.entries()) {
		// Each change works on its own copy, so one that's refused part-way leaves nothing behind.
		const before = doc;
		doc = structuredClone(doc);
		try {
			const { summary, asked } = one(change);
			if (roundTrip && asked?.length) {
				// The backstop: each value, as saving would store it, has to keep every word that was asked for.
				const made = doc;
				doc = roundTrip(made);
				try {
					for (const a of asked) {
						const kept = wordsOf(a.read());
						const lost = [...wordsOf(a.value)].filter((w) => !kept.has(w));
						if (lost.length) throw new Refuse(`${a.label} wasn't kept as sent: saving it would drop ${named(lost.slice(0, 6))}${lost.length > 6 ? ' and more' : ''}. It takes ${a.rule}.`);
					}
				} finally {
					doc = made;
				}
			}
			taken.push({ change: i, summary });
		} catch (error) {
			// Anything one change throws is that change's refusal: the others still apply.
			doc = before;
			const c = (isObject(change) ? change : {}) as { field?: unknown; block?: unknown; type?: unknown };
			const where = typeof c.field === 'string' ? (c.block !== undefined ? `block ${String(c.block)}, ${c.field}` : c.field) : c.block !== undefined ? `block ${String(c.block)}` : typeof c.type === 'string' ? `a new ${c.type} block` : `change ${i}`;
			const reason = error instanceof Refuse ? error.message : `That change couldn't be made (${error instanceof Error ? error.message : String(error)}).`;
			notTaken.push({ change: i, where, reason, ...(error instanceof Refuse && error.elsewhere ? { elsewhere: error.elsewhere } : {}) });
		}
	}
	return { document: doc, taken, notTaken };
}
