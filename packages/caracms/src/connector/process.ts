/**
 * The process's connector, beside the live editor it works through: one per process, so
 * the minute a key's "yes" is remembered for, and the limits per address, are shared by
 * every request. Null in local mode, where there are no people, locks or drafts to be a
 * tab among.
 */
import type { ResolvedSite } from '../config.ts';
import { SITE_SETTINGS_FILE } from '../config.ts';
import { brandFrom } from '../editor/brand.ts';
import { editorMode, isProductionServer, liveEditorOf } from '../editor/server/mode.ts';
import { authFor } from '../live/auth/index.ts';
import { clientIp } from '../live/auth/request.ts';
import { connectorCloud, connectorKeys } from './keys.ts';
import { createConnector, type Connector } from './handler.ts';

const SHARED = Symbol.for('caracms.connector');
type Shared = { [SHARED]?: Promise<Connector | null> };

/** Astro's `clientAddress` getter throws where the adapter gives no address. */
type Addressed = { clientAddress: string; site?: URL };
const addressOf = (context: Addressed) => () => {
	try {
		return context.clientAddress;
	} catch {
		return undefined;
	}
};

const ADDRESSES = new WeakMap<Request, () => string | undefined>();

export async function connectorFor(site: ResolvedSite, context: Addressed & { request: Request }): Promise<Connector | null> {
	ADDRESSES.set(context.request, addressOf(context));
	const g = globalThis as Shared;
	g[SHARED] ??= (async () => {
		const mode = editorMode();
		if (mode.kind !== 'live') return null;
		const live = await liveEditorOf(site);
		if (!live) return null;
		const auth = await authFor(site, mode.settings, context.site);
		const cloud = connectorCloud();
		const production = isProductionServer();
		return createConnector({
			site,
			live,
			auth,
			keys: cloud ? connectorKeys(cloud, { memoryMs: live.runtime.timings.connectorKeyMs, now: live.runtime.now, log: (line) => console.log(`[caracms] ${line}`) }) : null,
			clientIp: (request) => clientIp(request, ADDRESSES.get(request) ?? (() => undefined), production),
			siteName: () => brandFrom(live.runtime.git.read(SITE_SETTINGS_FILE), site).name,
			now: live.runtime.now,
		});
	})().catch((error: unknown) => {
		delete g[SHARED];
		throw error;
	});
	return g[SHARED];
}

/** Forget the process's connector (tests that change the environment). */
export function resetConnector(): void {
	delete (globalThis as Shared)[SHARED];
}

export const NOT_LIVE = () =>
	new Response(JSON.stringify({ error: 'The connector works where the editor is in live mode; it is in local mode here.', code: 'not-live' }), {
		status: 404,
		headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
	});
