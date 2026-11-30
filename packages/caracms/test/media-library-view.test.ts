// The media library's listing rule and click rule (media library Decisions 3 to 6): what the stage
// lists and in what order (`shownItems`), and the selection a click makes (`clickSelection`).
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { clickSelection, shownItems, type LibItem, type LibNarrow } from '../src/editor/client/media/library-view.ts';

const image = (name: string, over: { bytes?: number | null; used?: number } = {}): LibItem =>
	({
		kind: 'image',
		key: `uploads/${name}`,
		name,
		bytes: over.bytes === undefined ? 1000 : over.bytes,
		usedIn: Array.from({ length: over.used ?? 0 }, (_, i) => ({ collection: 'pages', path: `p${i}`, title: `P${i}` })),
		deletable: true,
	}) as unknown as LibItem;

const clip = (id: string, title: string, over: { used?: number; ready?: boolean } = {}): LibItem =>
	({
		id,
		title,
		ready: over.ready ?? true,
		errored: false,
		usedIn: Array.from({ length: over.used ?? 0 }, (_, i) => ({ collection: 'pages', path: `p${i}`, title: `P${i}` })),
	}) as unknown as LibItem;

const idOf = (x: LibItem) => ('key' in x ? x.key : `clip:${x.id}`);
const names = (list: LibItem[]) => list.map((x) => ('key' in x ? x.name : (x.title ?? '')));
const narrow = (over: Partial<LibNarrow> = {}): LibNarrow => ({ q: '', order: 'new', show: 'all', fresh: new Set(), ...over });
const fresh = (...items: LibItem[]) => new Set(items.map(idOf));

describe('shownItems: find', () => {
	const list = [image('Harbour.jpg'), image('harbour-wall.jpg', { used: 1 }), image('Fields.png')];

	test('is case-insensitive and ignores surrounding spaces', () => {
		assert.deepEqual(names(shownItems(list, 'images', narrow({ q: '  HARBOUR ' }))), ['Harbour.jpg', 'harbour-wall.jpg']);
	});

	test('nothing matching lists nothing; an empty find lists everything', () => {
		assert.deepEqual(shownItems(list, 'images', narrow({ q: 'zzz' })), []);
		assert.equal(shownItems(list, 'images', narrow({ q: '   ' })).length, 3);
	});

	test('combines with the Show filter', () => {
		assert.deepEqual(names(shownItems(list, 'images', narrow({ q: 'harbour', show: 'used' }))), ['harbour-wall.jpg']);
		assert.deepEqual(names(shownItems(list, 'images', narrow({ q: 'harbour', show: 'unused' }))), ['Harbour.jpg']);
	});

	test('does not change the list it was given', () => {
		const copy = [...list];
		shownItems(list, 'images', narrow({ order: 'name' }));
		assert.deepEqual(list, copy);
	});
});

describe('shownItems: order', () => {
	test('Name is case-insensitive, with numbers in order', () => {
		const list = [image('photo-10.jpg'), image('Banana.jpg'), image('photo-2.jpg'), image('apple.jpg')];
		assert.deepEqual(names(shownItems(list, 'images', narrow({ order: 'name' }))), ['apple.jpg', 'Banana.jpg', 'photo-2.jpg', 'photo-10.jpg']);
	});

	test('Largest is biggest first, and puts unknown sizes last', () => {
		const list = [image('small', { bytes: 10 }), image('unknown', { bytes: null }), image('huge', { bytes: 9000 }), image('mid', { bytes: 500 })];
		assert.deepEqual(names(shownItems(list, 'images', narrow({ order: 'big' }))), ['huge', 'mid', 'small', 'unknown']);
	});

	test('Newest keeps the listing order', () => {
		const list = [image('c'), image('a'), image('b')];
		assert.deepEqual(names(shownItems(list, 'images', narrow({ order: 'new' }))), ['c', 'a', 'b']);
	});

	test('a clip has no byte size: Largest keeps its listing order on the clips tab', () => {
		const list = [clip('2', 'Zebra'), clip('1', 'Ant')];
		assert.deepEqual(names(shownItems(list, 'clips', narrow({ order: 'big' }))), ['Zebra', 'Ant']);
	});
});

describe('shownItems: Show', () => {
	const used = image('used.jpg', { used: 2 });
	const unused = image('unused.jpg');
	const list = [used, unused];

	test('Used and Unused split the listing; All lists both', () => {
		assert.deepEqual(names(shownItems(list, 'images', narrow({ show: 'used' }))), ['used.jpg']);
		assert.deepEqual(names(shownItems(list, 'images', narrow({ show: 'unused' }))), ['unused.jpg']);
		assert.equal(shownItems(list, 'images', narrow()).length, 2);
	});

	test('a clip still processing shows under any filter', () => {
		const processing = clip('9', 'Rendering', { ready: false });
		assert.equal(shownItems([processing], 'clips', narrow({ show: 'used' })).length, 1);
		assert.equal(shownItems([processing], 'clips', narrow({ show: 'unused' })).length, 1);
	});
});

describe('shownItems: fresh', () => {
	const a = image('a.jpg', { used: 1 });
	const b = image('b.jpg');
	const c = image('c.jpg', { used: 1 });
	const justAdded = image('zz-new.jpg', { used: 1 });
	const list = [a, b, c, justAdded];

	test('fresh items come first under any order', () => {
		const f = fresh(justAdded);
		assert.deepEqual(names(shownItems(list, 'images', narrow({ fresh: f, order: 'new' }))), ['zz-new.jpg', 'a.jpg', 'b.jpg', 'c.jpg']);
		assert.deepEqual(names(shownItems(list, 'images', narrow({ fresh: f, order: 'name' }))), ['zz-new.jpg', 'a.jpg', 'b.jpg', 'c.jpg']);
		assert.equal(names(shownItems(list, 'images', narrow({ fresh: f, order: 'big' })))[0], 'zz-new.jpg');
	});

	test('fresh items are never hidden by Used or Unused', () => {
		const unusedFresh = image('fresh-unused.jpg');
		const usedFresh = image('fresh-used.jpg', { used: 1 });
		const all = [a, b, unusedFresh, usedFresh];
		const f = fresh(unusedFresh, usedFresh);
		assert.deepEqual(names(shownItems(all, 'images', narrow({ fresh: f, show: 'used' }))), ['fresh-unused.jpg', 'fresh-used.jpg', 'a.jpg']);
		assert.deepEqual(names(shownItems(all, 'images', narrow({ fresh: f, show: 'unused' }))), ['fresh-unused.jpg', 'fresh-used.jpg', 'b.jpg']);
	});

	test('find narrows fresh items too', () => {
		const f = fresh(justAdded);
		assert.deepEqual(names(shownItems(list, 'images', narrow({ fresh: f, q: 'a.jpg' }))), ['a.jpg']);
		assert.deepEqual(names(shownItems(list, 'images', narrow({ fresh: f, q: 'zz' }))), ['zz-new.jpg']);
	});
});

describe('shownItems: held (what a bulk delete kept)', () => {
	const keptUsed = image('kept-used.jpg', { used: 1 });
	const free = image('free.jpg');
	const other = image('other-used.jpg', { used: 1 });
	const list = [keptUsed, free, other];

	test('stays listed under the Unused filter, though the refetch now marks it used', () => {
		const held = new Set([idOf(keptUsed)]);
		assert.deepEqual(names(shownItems(list, 'images', narrow({ show: 'unused', held }))), ['kept-used.jpg', 'free.jpg']);
		// Without being held, it is hidden.
		assert.deepEqual(names(shownItems(list, 'images', narrow({ show: 'unused' }))), ['free.jpg']);
	});

	test('keeps its own place in the order, not the front', () => {
		const held = new Set([idOf(other)]);
		assert.deepEqual(names(shownItems(list, 'images', narrow({ show: 'unused', held }))), ['free.jpg', 'other-used.jpg']);
		assert.deepEqual(names(shownItems(list, 'images', narrow({ show: 'unused', held, order: 'name' }))), ['free.jpg', 'other-used.jpg']);
	});

	test('find still narrows it', () => {
		const held = new Set([idOf(keptUsed)]);
		assert.deepEqual(shownItems(list, 'images', narrow({ show: 'unused', held, q: 'free' })).map(idOf), [idOf(free)]);
	});

	test('does nothing under All', () => {
		const held = new Set([idOf(keptUsed)]);
		assert.deepEqual(names(shownItems(list, 'images', narrow({ held }))), ['kept-used.jpg', 'free.jpg', 'other-used.jpg']);
	});
});

describe('clickSelection', () => {
	const ids = ['a', 'b', 'c', 'd', 'e'];
	const none = { sel: [] as string[], anchor: null as string | null };

	test('a plain click selects just that one and anchors there', () => {
		assert.deepEqual(clickSelection({ sel: ['a', 'b'], anchor: 'a' }, ids, 'c', { multi: true }), { sel: ['c'], anchor: 'c' });
	});

	test('a plain click on the only selected item keeps it selected', () => {
		assert.deepEqual(clickSelection({ sel: ['c'], anchor: 'c' }, ids, 'c', { multi: true }), { sel: ['c'], anchor: 'c' });
	});

	test('⌘-click adds, then removes, and moves the anchor', () => {
		const added = clickSelection({ sel: ['a'], anchor: 'a' }, ids, 'c', { meta: true, multi: true });
		assert.deepEqual(added, { sel: ['a', 'c'], anchor: 'c' });
		assert.deepEqual(clickSelection(added, ids, 'a', { meta: true, multi: true }), { sel: ['c'], anchor: 'a' });
	});

	test('the checkbox toggles like ⌘-click', () => {
		const added = clickSelection(none, ids, 'b', { checkbox: true, multi: true });
		assert.deepEqual(added, { sel: ['b'], anchor: 'b' });
		assert.deepEqual(clickSelection(added, ids, 'd', { checkbox: true, multi: true }), { sel: ['b', 'd'], anchor: 'd' });
		assert.deepEqual(clickSelection({ sel: ['b', 'd'], anchor: 'd' }, ids, 'b', { checkbox: true, multi: true }), { sel: ['d'], anchor: 'b' });
	});

	test('Shift-click selects the range from the anchor, either way round, and keeps the anchor', () => {
		assert.deepEqual(clickSelection({ sel: ['b'], anchor: 'b' }, ids, 'd', { shift: true, multi: true }), { sel: ['b', 'c', 'd'], anchor: 'b' });
		assert.deepEqual(clickSelection({ sel: ['d'], anchor: 'd' }, ids, 'b', { shift: true, multi: true }), { sel: ['b', 'c', 'd'], anchor: 'd' });
	});

	test('Shift-click replaces the selection; Shift and ⌘ together add the range to it', () => {
		assert.deepEqual(clickSelection({ sel: ['a', 'b'], anchor: 'b' }, ids, 'd', { shift: true, multi: true }), { sel: ['b', 'c', 'd'], anchor: 'b' });
		assert.deepEqual(clickSelection({ sel: ['a', 'b'], anchor: 'b' }, ids, 'd', { shift: true, meta: true, multi: true }), { sel: ['a', 'b', 'c', 'd'], anchor: 'b' });
	});

	test('Shift-click with no anchor selects just that one', () => {
		assert.deepEqual(clickSelection(none, ids, 'c', { shift: true, multi: true }), { sel: ['c'], anchor: 'c' });
	});

	test('clips never multi-select: ⌘, Shift and the checkbox each select one', () => {
		const state = { sel: ['a'], anchor: 'a' };
		assert.deepEqual(clickSelection(state, ids, 'c', { meta: true, multi: false }), { sel: ['c'], anchor: 'c' });
		assert.deepEqual(clickSelection(state, ids, 'c', { shift: true, multi: false }), { sel: ['c'], anchor: 'c' });
		assert.deepEqual(clickSelection(state, ids, 'c', { checkbox: true, multi: false }), { sel: ['c'], anchor: 'c' });
	});

	test('an id that cannot be selected changes nothing', () => {
		assert.deepEqual(clickSelection({ sel: ['a'], anchor: 'a' }, ids, 'nope', { multi: true }), { sel: ['a'], anchor: 'a' });
	});
});
