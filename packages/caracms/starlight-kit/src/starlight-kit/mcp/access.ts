/**
 * What the `/mcp` setup page shows the person reading it, from who caracms start's gate let in
 * (`caracms/visibility`'s `readerOf`). Pure: routes/mcp.ts passes the package's functions in, the
 * tests pass stand-ins.
 *
 * - `open`: nobody in particular. A public or unlisted site, or `astro dev` (no gate), where
 *   `/mcp` needs no key: the page as it always was.
 * - `key`: a person signed in to a private site, with a new key of their own (one per visit;
 *   nothing is stored, so every key handed out stays good until their access ends).
 * - `keys-off`: keys are off while the pre-launch password is on (it takes the request's one
 *   `Authorization` header). Checked first, as it holds for everyone.
 * - `backup`: the backup account is shared, so it gets no key.
 * - `no-key`: a key couldn't be made (sign-in isn't running): rare behind the gate, which needs it.
 */
export type PageAccess = { kind: 'open' } | { kind: 'key'; key: string } | { kind: 'keys-off' } | { kind: 'backup' } | { kind: 'no-key' };

/** `caracms/visibility`'s reader: a person by address, or the backup account. */
export type Reader = { kind: 'person'; email: string } | { kind: 'backup' };

export type AccessDeps = {
	readerOf: (request: Request) => Reader | null;
	keysOff: () => boolean;
	readerKey: (email: string) => Promise<string | null>;
};

export async function pageAccess(request: Request, deps: AccessDeps): Promise<PageAccess> {
	const reader = deps.readerOf(request);
	if (!reader) return { kind: 'open' };
	if (deps.keysOff()) return { kind: 'keys-off' };
	if (reader.kind === 'backup') return { kind: 'backup' };
	const key = await deps.readerKey(reader.email);
	return key ? { kind: 'key', key } : { kind: 'no-key' };
}
