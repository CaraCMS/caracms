/**
 * Sign-in's pieces, built once per process over the live runtime (M4 Phase 3):
 * the whitelist, link tokens and rate limits in Redis, the backup account and the
 * session. The guard (guard.ts) and the sign-in pages (login.ts) share one of these.
 *
 * `identify()` is the per-request check: the signed cookie, then **the whitelist
 * again** (a `link` session whose address is no longer on it is `removed`, Decision
 * 11), or the backup account with the same username and password as at sign-in.
 * It makes no Redis call: the whitelist's client half is read from the in-memory
 * `drafts` copy, so a guard check never wakes Redis.
 */
import { SITE_SETTINGS_FILE } from '../git.ts';
import type { Person } from '../messages.ts';
import type { RedisClient } from '../redis.ts';
import { createWhitelist, type Whitelist } from './allow.ts';
import { deliverLink, type Delivery } from './email.ts';
import { sendsEmail } from '../../email.ts';
import { issueKey, verifyKey } from './keys.ts';
import { createLinkStore, createRateLimits, type LinkStore, type RateLimits } from './links.ts';
import {
	backupConfig,
	backupPerson,
	clearedSessionCookie,
	freshPayload,
	readCookie,
	renewedPayload,
	safeEqual,
	SESSION_LIFE_S,
	SESSION_RENEW_MS,
	sessionCookie,
	sessionCookieName,
	signSession,
	verifySession,
	type BackupConfig,
	type SessionPayload,
} from './session.ts';

export type SignedOutReason = 'signed-out' | 'removed';

export type Identity =
	| { state: 'in'; person: Person; payload: SessionPayload; /** A renewed Set-Cookie value, when the cookie is over an hour old. */ renew: string | null }
	| { state: 'out'; reason: SignedOutReason };

/** Who a private site's gate is looking at: an editor (who may also read) or a reader (who may only read). */
export type ReaderIdentity = { state: 'in'; role: 'editor' | 'reader'; person: Person; payload: SessionPayload; renew: string | null } | { state: 'out'; reason: SignedOutReason };

export interface AuthOptions {
	secret: string;
	/** CARACMS_ALLOW's entries (mode.ts → LiveSettings.allow). */
	agency: readonly string[];
	backup: { user: string; password: string } | null;
	/** Secure cookies (`__Host-`, `Secure`): a production server. */
	secure: boolean;
	redis: RedisClient;
	/** Site Settings' text from the `drafts` copy, or null. */
	readSettings: () => string | null;
	/** The site's name, for the email and the confirm page: a getter reads Site Settings' brand as committed (M5a Decision 10). */
	siteName: string | (() => string);
	/**
	 * The origin emailed links point at (the site's public address). Required to email
	 * a link: a request's own Host header is never used for an emailed link, or anyone
	 * could have a real token mailed out pointing at their own host.
	 */
	siteOrigin: string | null;
	env: Record<string, string | undefined>;
	now?: () => number;
	log?: (line: string) => void;
	/** The site is private: Site Settings' readers may sign in to read it (never to edit). */
	privateSite?: boolean;
	/** Tests: replace the delivery (email or log). */
	deliver?: typeof deliverLink;
}

export interface Auth {
	readonly secure: boolean;
	/** The site's public origin (`AuthOptions.siteOrigin`): the mismatch sentences name it (runs-anywhere Decision 7). */
	readonly siteOrigin: string | null;
	readonly cookieName: string;
	readonly whitelist: Whitelist;
	readonly links: LinkStore;
	readonly limits: RateLimits;
	readonly backup: BackupConfig;
	/** Read on each use: Site Settings' brand name can change while the server runs (M5a). */
	readonly siteName: string;
	readonly now: () => number;
	readonly log: (line: string) => void;
	/** The site is private (the config's `visibility`). */
	readonly privateSite: boolean;
	/**
	 * **An editor**, from the session cookie: the address must be on CARACMS_ALLOW or
	 * `editors` (or be the backup account). A reader is `out` here: every place that asks
	 * "is this person signed in" for the editor asks this.
	 */
	identify(cookieHeader: string | null): Identity;
	/** Anyone who may read a private site: an editor, or (on a private site) an address on `readers`. */
	identifyReader(cookieHeader: string | null): ReaderIdentity;
	/** May this address ask for a sign-in link: an editor, or a reader on a private site. */
	admits(email: string): boolean;
	/** A new reader key for this address (keys.ts). Throws when the site's address isn't known. */
	issueKey(email: string): string;
	/** The person a reader key passes, checked against the lists now; null when it's no pass. */
	checkKey(key: string | null): { role: 'editor' | 'reader'; person: Person } | null;
	/** The Set-Cookie value for a new session. */
	startSession(identity: { kind: 'link'; email: string } | { kind: 'backup' }): string;
	clearCookie(): string;
	/**
	 * Sign out: end the session this cookie belongs to, so no copy of it works again, renewed
	 * or not. Kept in Redis until the session could no longer be alive. Never throws; a
	 * cookie that isn't a session ends nothing.
	 */
	endSession(cookieHeader: string | null): Promise<void>;
	/** The sessions ended before this process started have been read from Redis. Never rejects. */
	readonly ready: Promise<void>;
	/** Issue and deliver a link, after the response. Never throws. */
	sendLink(email: string, next: string, requestOrigin: string): Promise<Delivery | 'not-sent'>;
	/** Links being sent right now (tests wait on them). */
	readonly sending: Set<Promise<unknown>>;
}

export function createAuth(options: AuthOptions): Auth {
	const now = options.now ?? Date.now;
	const log = options.log ?? ((line: string) => console.log(`[caracms] sign-in: ${line}`));
	const backup = backupConfig(options.backup, options.secret, log);
	const privateSite = options.privateSite ?? false;
	const whitelist = createWhitelist({ agency: options.agency, readSettings: options.readSettings, settingsFile: SITE_SETTINGS_FILE, log, readersOn: privateSite });
	const links = createLinkStore(options.redis);
	const limits = createRateLimits(options.redis);
	const cookieName = sessionCookieName(options.secure);
	const sending = new Set<Promise<unknown>>();
	const cookieFor = (payload: SessionPayload) => sessionCookie(signSession(payload, options.secret), { secure: options.secure });
	const renewOf = (payload: SessionPayload) => (now() - payload.renewed > SESSION_RENEW_MS ? cookieFor(renewedPayload(payload, now())) : null);

	// Sessions that were signed out: their ids, in memory so a request is checked without a
	// round trip, and in Redis (each until its session's 90 days are up) so a restart keeps them.
	const ENDED = 'caracms:auth:ended:';
	const ended = new Set<string>();
	const ready = options.redis
		.scan(`${ENDED}*`)
		.then((keys) => {
			for (const key of keys) ended.add(key.slice(ENDED.length));
		})
		.catch((error: unknown) => log(`could not read the signed-out sessions from Redis: ${error instanceof Error ? error.message : String(error)}`));

	/** The cookie's person, with `onList` deciding whether a link session's address still counts. */
	const fromCookie = (cookieHeader: string | null, onList: (email: string) => boolean): Identity => {
		const payload = verifySession(readCookie(cookieHeader, cookieName), options.secret, now());
		if (!payload || ended.has(payload.sid)) return { state: 'out', reason: 'signed-out' };
		let person: Person;
		if (payload.kind === 'link') {
			if (!onList(payload.email)) return { state: 'out', reason: 'removed' };
			person = { email: payload.email };
		} else {
			// Same username AND the same password as at sign-in, and the account still on.
			const ok = backup.enabled && safeEqual(payload.user, backup.user) && safeEqual(payload.fingerprint, backup.fingerprint);
			if (!ok) return { state: 'out', reason: 'signed-out' };
			person = backupPerson(backup.user);
		}
		return { state: 'in', person, payload, renew: renewOf(payload) };
	};

	return {
		secure: options.secure,
		siteOrigin: options.siteOrigin,
		cookieName,
		whitelist,
		links,
		limits,
		backup,
		get siteName() {
			return typeof options.siteName === 'function' ? options.siteName() : options.siteName;
		},
		now,
		log,
		sending,
		privateSite,
		identify: (cookieHeader) => fromCookie(cookieHeader, (email) => whitelist.allows(email)),
		identifyReader(cookieHeader) {
			const who = fromCookie(cookieHeader, (email) => whitelist.reads(email));
			if (who.state !== 'in') return who;
			const role = who.payload.kind === 'backup' || whitelist.allows(who.person.email) ? 'editor' : 'reader';
			return { ...who, role };
		},
		admits: (email) => whitelist.reads(email),
		issueKey(email) {
			if (!options.siteOrigin) throw new Error("the site's public address isn't known (set SITE_URL)");
			const key = issueKey({ email, site: options.siteOrigin, secret: options.secret, now: now() });
			log(`reader key handed out: ${email}`);
			return key;
		},
		checkKey(key) {
			if (!key) return null;
			const email = verifyKey(key, { site: options.siteOrigin, secret: options.secret, now: now() });
			if (!email || !whitelist.reads(email)) return null;
			return { role: whitelist.allows(email) ? 'editor' : 'reader', person: { email } };
		},
		startSession(identity) {
			if (identity.kind === 'link') return cookieFor(freshPayload({ kind: 'link', email: identity.email }, now()));
			if (!backup.enabled) throw new Error('the backup account is off');
			return cookieFor(freshPayload({ kind: 'backup', user: backup.user, fingerprint: backup.fingerprint }, now()));
		},
		clearCookie: () => clearedSessionCookie({ secure: options.secure }),
		ready,
		async endSession(cookieHeader) {
			const payload = verifySession(readCookie(cookieHeader, cookieName), options.secret, now());
			if (!payload) return;
			ended.add(payload.sid);
			try {
				await options.redis.set(`${ENDED}${payload.sid}`, '1', { px: Math.max(1, payload.started + SESSION_LIFE_S * 1000 - now()) });
			} catch (error) {
				log(`a signed-out session could not be recorded in Redis, so a restart would forget it: ${error instanceof Error ? error.message : String(error)}`);
			}
		},
		sendLink(email, next, requestOrigin) {
			const work = (async (): Promise<Delivery | 'not-sent'> => {
				try {
					const emailing = sendsEmail(options.env);
					const origin = options.siteOrigin ?? (emailing ? null : requestOrigin);
					if (!origin) {
						log("no sign-in link sent: the site's public address isn't known (set SITE_URL, when the site is built and when it runs).");
						return 'not-sent';
					}
					const token = await links.issue(email, next);
					const link = `${origin}/admin/login/confirm?token=${token}`;
					return await (options.deliver ?? deliverLink)({ to: email, link, siteName: typeof options.siteName === 'function' ? options.siteName() : options.siteName, env: options.env, log });
				} catch (error) {
					log(`could not issue a sign-in link: ${error instanceof Error ? error.message : String(error)}`);
					return 'not-sent';
				}
			})();
			sending.add(work);
			void work.finally(() => sending.delete(work));
			return work;
		},
	};
}
