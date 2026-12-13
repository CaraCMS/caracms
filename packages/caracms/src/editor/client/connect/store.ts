/**
 * Connect Claude's state: the signed-in person's connector keys on this site, read from and
 * changed through `/_caracms/connector` (../../../connector/handler.ts → `setup`).
 *
 * A key's text is in `made` only: the server answers with it once, when it's made, and it's
 * dropped when the person says they've copied it or leaves the page. Nothing here is kept
 * between page loads.
 */
import type { Editor } from '../editor.ts';
import { createStore, type Store } from '../state/store.ts';
import { ENDPOINTS, type ConnectorKeyView, type ConnectorSetupResponse } from '../../types.ts';

export interface ConnectState {
	/** The server's last answer; null until the first one arrives. */
	setup: ConnectorSetupResponse | null;
	/** The key just made, shown once. */
	made: { id: string; key: string; label: string } | null;
	/** A call is out: 'load', 'make', or the id of the key being ended. */
	busy: string | null;
	/** Why Make a key didn't work, beside the form. */
	makeError: string | null;
}

export interface Connect {
	state: Store<ConnectState>;
	/** Read the keys. `quiet`: keep what's shown while it loads (the menu opening, a retry). */
	load(): Promise<void>;
	make(label: string): Promise<boolean>;
	/** End a key. Answers the reason when it didn't work. */
	end(id: string): Promise<string | null>;
	/** The person has copied the new key: stop showing it. */
	done(): void;
}

const all = new WeakMap<Editor, Connect>();

const TRY_AGAIN = "That didn't reach the site. Check your connection and try again.";

/** The MCP server's name in Claude's settings: the site's name in lower case with hyphens. */
export const serverName = (site: string): string =>
	site
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-+|-+$/g, '') || 'my-site';

export const workingKeys = (keys: readonly ConnectorKeyView[]) => keys.filter((k) => k.endedAt === null);

/** "Today" for a time on today's date, else "2 Dec", with the year when it isn't this one. */
export function dayOf(ms: number, now = Date.now()): string {
	const d = new Date(ms);
	if (d.toDateString() === new Date(now).toDateString()) return 'Today';
	const sameYear = d.getFullYear() === new Date(now).getFullYear();
	return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }) }).format(d);
}

/** When a key was last used: "Not yet", "Just now", "12 min ago", "3 h ago", "Yesterday", then the day. */
export function usedOf(ms: number | null, now = Date.now()): string {
	if (ms === null) return 'Not yet';
	const minutes = Math.floor((now - ms) / 60_000);
	if (minutes < 1) return 'Just now';
	if (minutes < 60) return `${minutes} min ago`;
	if (minutes < 24 * 60) return `${Math.floor(minutes / 60)} h ago`;
	if (minutes < 48 * 60) return 'Yesterday';
	return dayOf(ms, now);
}

export function connectFor(editor: Editor): Connect {
	const had = all.get(editor);
	if (had) return had;
	const state = createStore<ConnectState>({ setup: editor.connectStart, made: null, busy: null, makeError: null });
	let loading: Promise<void> | null = null;

	const post = async (body: Record<string, unknown>): Promise<{ ok: true; setup: ConnectorSetupResponse } | { ok: false; error: string }> => {
		try {
			const response = await fetch(ENDPOINTS.connector, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
			const answer = (await response.json().catch(() => null)) as (ConnectorSetupResponse & { error?: string }) | null;
			if (!response.ok || !answer || !('state' in answer)) return { ok: false, error: answer?.error ?? TRY_AGAIN };
			return { ok: true, setup: answer };
		} catch {
			return { ok: false, error: TRY_AGAIN };
		}
	};

	const connect: Connect = {
		state,
		load() {
			loading ??= (async () => {
				state.update({ busy: state.get().busy ?? 'load' });
				try {
					const response = await fetch(ENDPOINTS.connector, { headers: { Accept: 'application/json' } });
					const answer = (await response.json().catch(() => null)) as ConnectorSetupResponse | null;
					// A signed-out answer is the live session's to show (its next poll says so); the page keeps what it had.
					if (response.ok && answer && 'state' in answer) state.update({ setup: answer });
					else if (response.status !== 401) throw new Error('no answer');
				} catch {
					const had = state.get().setup;
					state.update({
						setup: {
							state: 'unavailable',
							address: had?.address ?? `${location.origin}/_caracms/mcp`,
							site: had?.site ?? editor.brand.get().name,
							you: had?.you ?? editor.you?.email ?? '',
							message: TRY_AGAIN,
							keys: [],
						},
					});
				} finally {
					if (state.get().busy === 'load') state.update({ busy: null });
					loading = null;
				}
			})();
			return loading;
		},
		async make(label) {
			if (state.get().busy) return false;
			state.update({ busy: 'make', makeError: null });
			const answer = await post({ action: 'make', label });
			if (!answer.ok) {
				state.update({ busy: null, makeError: answer.error });
				return false;
			}
			state.update({ busy: null, setup: answer.setup, made: answer.setup.made ?? null });
			return true;
		},
		async end(id) {
			state.update({ busy: id });
			const answer = await post({ action: 'end', id });
			if (!answer.ok) {
				state.update({ busy: null });
				return answer.error;
			}
			// An ended key that was the one just made has nothing left to copy.
			state.update({ busy: null, setup: answer.setup, made: state.get().made?.id === id ? null : state.get().made });
			return null;
		},
		done() {
			state.update({ made: null });
		},
	};
	// Leaving the page drops the key's text: it is shown once.
	editor.view.subscribe((next, previous) => {
		if (previous.level === 'connect' && next.level !== 'connect') state.update({ made: null, makeError: null });
	});
	all.set(editor, connect);
	return connect;
}
