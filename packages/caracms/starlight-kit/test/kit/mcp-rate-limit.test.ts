import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clientKey, createRateLimiter, RATE_LIMIT, RATE_WINDOW_MS, tooManyRequests } from '../../src/starlight-kit/mcp/rate-limit.ts';

const GATED = Symbol.for('caracms.gated');

test('defaults: 300 a minute', () => {
	assert.equal(RATE_LIMIT, 300);
	assert.equal(RATE_WINDOW_MS, 60_000);
});

test('the 301st hit inside the minute is refused with Retry-After and the JSON-RPC body', async () => {
	let clock = 1_000_000;
	const limiter = createRateLimiter({ now: () => clock });
	for (let i = 0; i < 300; i++) {
		assert.deepEqual(limiter.hit('1.2.3.4'), { ok: true });
		clock += 100; // 300 hits over 30 s
	}
	const refused = limiter.hit('1.2.3.4');
	assert.deepEqual(refused, { ok: false, retryAfter: 30 });

	assert.equal(refused.ok, false);
	const response = tooManyRequests(refused.ok ? 0 : refused.retryAfter);
	assert.equal(response.status, 429);
	assert.equal(response.headers.get('retry-after'), '30');
	assert.equal(response.headers.get('content-type'), 'application/json');
	assert.equal(await response.text(), '{"jsonrpc":"2.0","error":{"code":-32000,"message":"Too many requests"},"id":null}');

	// Another IP is unaffected.
	assert.deepEqual(limiter.hit('5.6.7.8'), { ok: true });

	// Still refused near the end of the window, with Retry-After at least 1.
	clock = 1_000_000 + RATE_WINDOW_MS - 1;
	assert.deepEqual(limiter.hit('1.2.3.4'), { ok: false, retryAfter: 1 });

	// The count resets after the minute.
	clock = 1_000_000 + RATE_WINDOW_MS;
	assert.deepEqual(limiter.hit('1.2.3.4'), { ok: true });
});

test('limit and window can be set, and expired keys are pruned without changing answers', () => {
	let clock = 0;
	const limiter = createRateLimiter({ limit: 2, windowMs: 1000, now: () => clock });
	assert.equal(limiter.hit('a').ok, true);
	assert.equal(limiter.hit('a').ok, true);
	assert.equal(limiter.hit('a').ok, false);
	for (let i = 0; i < 50; i++) limiter.hit(`k${i}`);
	clock = 5000; // past every window; this hit triggers a prune
	assert.equal(limiter.hit('a').ok, true);
	assert.equal(limiter.hit('k1').ok, true);
});

function withGate<T>(value: unknown, fn: () => T): T {
	const g = globalThis as Record<symbol, unknown>;
	const had = Object.prototype.hasOwnProperty.call(g, GATED);
	const before = g[GATED];
	if (value === undefined) delete g[GATED];
	else g[GATED] = value;
	try {
		return fn();
	} finally {
		if (had) g[GATED] = before;
		else delete g[GATED];
	}
}

const req = (ip?: string) => new Request('http://localhost/mcp', { method: 'POST', headers: ip === undefined ? {} : { 'x-caracms-client-ip': ip } });

test('without the gate flag the header is ignored and everyone shares one bucket', () => {
	withGate(undefined, () => {
		assert.equal(clientKey(req('1.2.3.4')), 'shared');
		assert.equal(clientKey(req()), 'shared');
	});
	withGate('true', () => assert.equal(clientKey(req('1.2.3.4')), 'shared')); // only boolean true counts
});

test('with the gate flag the header is trusted (trimmed, cut at 64), empty falls back to shared', () => {
	withGate(true, () => {
		assert.equal(clientKey(req(' 1.2.3.4 ')), '1.2.3.4');
		assert.equal(clientKey(req('x'.repeat(100))), 'x'.repeat(64));
		assert.equal(clientKey(req('   ')), 'shared');
		assert.equal(clientKey(req()), 'shared');
	});
	assert.notEqual((globalThis as Record<symbol, unknown>)[GATED], true);
});
