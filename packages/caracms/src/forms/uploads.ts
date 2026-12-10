/**
 * How many large form posts the server reads at once. A post with files can be 25 MB, and
 * all of it is held in memory until the submission is stored, so the number being read at
 * one time is what decides how much memory the forms can take: at most two per visitor (an
 * IPv4 address or an IPv6 /64, as the rate limit counts one) and four on the whole server.
 * One past either is refused before a byte of it is read. A post that says it is small
 * (a `Content-Length` within the fields' cap) is read under that cap and never counted.
 *
 * In this process's memory: it counts what this process is holding.
 */
import { visitorOf } from './rate-limit.ts';

export const UPLOADS_AT_ONCE = { perVisitor: 2, overall: 4 } as const;

export const UPLOADS_BUSY_MESSAGE = 'A lot of files are being sent to us right now. Please try again in a minute, or email us.';
/** Seconds, for `Retry-After`. */
export const UPLOADS_RETRY_AFTER = 30;

export interface UploadSlots {
	/** Take a place for one large post: the function that gives it back, or who is full (`visitor`: 429, `site`: 503). */
	enter(ip: string): (() => void) | 'visitor' | 'site';
}

export function uploadSlots(limits: { perVisitor: number; overall: number } = UPLOADS_AT_ONCE): UploadSlots {
	const held = new Map<string, number>();
	let total = 0;
	return {
		enter(ip) {
			const visitor = visitorOf(ip);
			const mine = held.get(visitor) ?? 0;
			if (mine >= limits.perVisitor) return 'visitor';
			if (total >= limits.overall) return 'site';
			held.set(visitor, mine + 1);
			total++;
			let given = false;
			return () => {
				if (given) return;
				given = true;
				total--;
				const left = (held.get(visitor) ?? 1) - 1;
				if (left > 0) held.set(visitor, left);
				else held.delete(visitor);
			};
		},
	};
}

const SLOT = Symbol.for('caracms.uploadSlots');

/** The process's own, kept on `globalThis` so Vite's module copies share it. */
export function processUploadSlots(): UploadSlots {
	const g = globalThis as Record<symbol, UploadSlots | undefined>;
	return (g[SLOT] ??= uploadSlots());
}
