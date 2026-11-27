import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createSearch, words, type SearchPage } from '../../src/starlight-kit/mcp/search.ts';

const page = (id: string, title: string, body = ''): SearchPage => ({ id, title, markdown: `# ${title}\n\n${body}` });

const pages: SearchPage[] = [
	page('/', 'Help', 'Welcome. Read about [widgets](/widgets/scheduling-widgets) here.'),
	page('/widgets/body-only', 'Body Only', 'You can schedule a widget. Schedule it again. Schedule, schedule, schedule.'),
	page('/widgets/heading-and-body', 'Heading And Body', '## Schedule a widget\n\nPick a time to schedule it. Scheduling is easy; scheduled widgets wait.'),
	page('/widgets/scheduling-widgets', 'Scheduling Widgets', 'Pick a time.'),
	page('/widgets/approvals', 'Approvals', '## How approval works\n\nSomeone approves it.'),
	page('/widgets/code', 'Code', '```md\n## Frobnicate\n```\n\n![frobnicate diagram](/images/frobnicate.png)'),
];
const search = createSearch(pages);
const ids = (query: string, limit?: number) => search(query, limit).map((p) => p.id);

test('words: plurals and -ed / -ing forms stem to one word', () => {
	assert.deepEqual(words('schedule scheduled scheduling schedules'), ['schedul', 'schedul', 'schedul', 'schedul']);
	assert.deepEqual(words('approvals approval'), ['approval', 'approval']);
});

test('words: lowercase, split on punctuation, stop words dropped, link and image addresses dropped', () => {
	assert.deepEqual(words('How do I Post-a-Widget?!'), ['post', 'widget']);
	assert.deepEqual(words('See [the guide](https://example.com/secret-path) and ![a chart](/img/hidden.png)'), ['see', 'guid', 'chart']);
	assert.deepEqual(words('<https://example.com/x> plain'), ['plain']);
	assert.deepEqual(words('Café 2fa'), ['café', '2fa']);
	assert.deepEqual(words('the and of, ...'), []);
});

test('a title match ranks above every page with the word only in headings or body', () => {
	assert.deepEqual(ids('schedule'), ['/widgets/scheduling-widgets', '/widgets/heading-and-body', '/widgets/body-only']);
});

test('heading + capped body: heading page (4 + 3) beats body-only page (capped at 3)', () => {
	const [, second, third] = ids('schedule');
	assert.equal(second, '/widgets/heading-and-body');
	assert.equal(third, '/widgets/body-only');
});

test('link targets in the body are not searched: Home only links to scheduling-widgets', () => {
	assert.ok(!ids('schedule').includes('/'));
});

test('case-blind, punctuation ignored, stemmed forms find the same pages', () => {
	const base = ids('schedule');
	assert.deepEqual(ids('SCHEDULE'), base);
	assert.deepEqual(ids('Scheduled'), base);
	assert.deepEqual(ids('scheduling!!'), base);
	assert.deepEqual(ids('...schedule?'), base);
	assert.deepEqual(ids('approval'), ['/widgets/approvals']);
	assert.deepEqual(ids('Approvals'), ['/widgets/approvals']);
});

test('a query of only stop words, blanks or punctuation returns [] without throwing', () => {
	assert.deepEqual(search('how do I'), []);
	assert.deepEqual(search('   '), []);
	assert.deepEqual(search(''), []);
	assert.deepEqual(search('?!.,'), []);
});

test('a word in no page returns []', () => {
	assert.deepEqual(search('zebra'), []);
});

test('fenced code headings count as body, and image addresses are not searched', () => {
	assert.deepEqual(ids('frobnicate'), ['/widgets/code']); // body: the fence's line + the alt text
	assert.deepEqual(search('hidden'), []);
	assert.deepEqual(search('png'), []);
});

test('repeated query words count once', () => {
	const once = createSearch([page('/a', 'A', 'widget')]);
	assert.equal(once('widget widget widget').length, 1);
	// Same ranking as a single word: the title page still wins.
	assert.deepEqual(ids('schedule schedule'), ids('schedule'));
});

test('never more than 8 results, and ties keep input order', () => {
	const many = Array.from({ length: 12 }, (_, i) => page(`/p${i}`, `Page ${i}`, 'gadget'));
	const searchMany = createSearch(many);
	const hits = searchMany('gadget').map((p) => p.id);
	assert.equal(hits.length, 8);
	assert.deepEqual(hits, many.slice(0, 8).map((p) => p.id));
	assert.equal(searchMany('gadget', 3).length, 3);
	assert.equal(searchMany('gadget', 20).length, 12);
});

test('OR across query words: the sum decides the order', () => {
	// "approval widget": approvals page has approval in its title (10) and body; others only widget.
	assert.equal(ids('approval widget')[0], '/widgets/approvals');
});
