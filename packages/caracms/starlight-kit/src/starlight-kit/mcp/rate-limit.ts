/**
 * The MCP route's rate limit: a guard against runaway bots, not people.
 * 300 POSTs a minute per client IP, in memory, a fixed window per key starting at its first
 * hit; over it, 429 with `Retry-After` and a JSON-RPC error body. Pure, so it runs in plain
 * Node and the tests drive it with an injected clock.
 */

export const RATE_LIMIT = 300; // POSTs
export const RATE_WINDOW_MS = 60_000;

/**
 * The header and process mark repeat caracms's `src/live/auth/request.ts`
 * (`CLIENT_IP_HEADER`, `GATED_MARK`), which aren't exported: `caracms start`'s gate writes
 * the visitor's IP into this header on every request, replacing any copy the visitor sent,
 * and marks its process. Without the mark nothing replaced the header, so it isn't trusted.
 */
const CLIENT_IP_HEADER = 'x-caracms-client-ip';
const GATED_MARK = Symbol.for('caracms.gated');

export function createRateLimiter(options: { limit?: number; windowMs?: number; now?: () => number } = {}): {
	hit(key: string): { ok: true } | { ok: false; retryAfter: number };
} {
	const limit = options.limit ?? RATE_LIMIT;
	const windowMs = options.windowMs ?? RATE_WINDOW_MS;
	const now = options.now ?? Date.now;
	const windows = new Map<string, { start: number; count: number }>();
	let lastPrune = now();

	return {
		hit(key) {
			const time = now();
			if (time - lastPrune >= windowMs) {
				// Now and then, drop keys whose window is over, so the map can't grow forever.
				for (const [k, w] of windows) if (time - w.start >= windowMs) windows.delete(k);
				lastPrune = time;
			}
			let window = windows.get(key);
			if (!window || time - window.start >= windowMs) {
				window = { start: time, count: 0 };
				windows.set(key, window);
			}
			window.count++;
			if (window.count <= limit) return { ok: true };
			return { ok: false, retryAfter: Math.max(1, Math.ceil((window.start + windowMs - time) / 1000)) };
		},
	};
}

/** The key for a request: `x-caracms-client-ip` (trimmed, cut at 64 chars) only when globalThis[Symbol.for('caracms.gated')] === true and the header is non-empty; otherwise 'shared' (one bucket for everyone). */
export function clientKey(request: Request): string {
	// Same rule as caracms's clientIp in production (src/live/auth/request.ts), repeated here.
	if ((globalThis as Record<symbol, unknown>)[GATED_MARK] !== true) return 'shared';
	const ip = request.headers.get(CLIENT_IP_HEADER)?.trim();
	return ip ? ip.slice(0, 64) : 'shared';
}

/** 429, `Retry-After: <retryAfter>`, Content-Type application/json, body exactly {"jsonrpc":"2.0","error":{"code":-32000,"message":"Too many requests"},"id":null} */
export function tooManyRequests(retryAfter: number): Response {
	return new Response('{"jsonrpc":"2.0","error":{"code":-32000,"message":"Too many requests"},"id":null}', {
		status: 429,
		headers: { 'Retry-After': String(retryAfter), 'Content-Type': 'application/json' },
	});
}
