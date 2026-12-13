/**
 * Connector keys: the secret a person makes for one site and gives to Claude.
 *
 * **CaraCMS Cloud makes and keeps them** (as a hash), so a team can list them and end one
 * person's across every site. A site only ever asks the cloud whose key a hash is; the key
 * itself is sent to the cloud never, and stored nowhere here.
 *
 * **Three kinds of key exist and none passes as another**: the site's own (`cck_`, its
 * credential to the cloud), a reader's (`crk1_`, read-only, made by the site) and a
 * connector key (`cek_`, can edit). Each is told apart by its prefix before anything else.
 *
 * **A "yes" is remembered for a minute at most** (`connectorKeyMs`), per process, so a key
 * ended in the cloud stops within that. A "no", and any failure to ask, is never
 * remembered: with the cloud unreachable, or refusing the site's own key, the answer is
 * "unavailable", not "that key isn't known".
 */
import { createHash } from 'node:crypto';
import { bakedServices, servicesEnv, type Services } from '../live/services.ts';
import { cloudCall, isCloudRefusal, type CloudConnection } from '../live/cloud.ts';
import { readCloudUrl } from '../live/mode.ts';

export const CONNECTOR_KEY_PREFIX = 'cek_';
export const CONNECTOR_KEY_SHAPE = /^cek_[A-Za-z0-9_-]{43}$/;

/** What the cloud is sent in place of a key. */
export const hashKey = (key: string): string => createHash('sha256').update(key).digest('hex');

/** A line for a log, with anything shaped like a connector key, or a `Bearer` value, blanked. */
export const withoutConnectorKeys = (line: string): string => line.replace(/cek_[A-Za-z0-9_-]*/g, 'cek_…').replace(/\b(Bearer)\s+[^\s"',;]+/gi, '$1 …');

type Env = Record<string, string | undefined>;

/**
 * The cloud this site is on, read from the site key as media and forms read it; null on a
 * self-hosted site, which has no connector. Read here, not from live settings: on the
 * in-memory GitHub nothing in those says the site is on the Cloud.
 */
export function connectorCloud(env: Env = process.env, services: Services | null = bakedServices()): Pick<CloudConnection, 'key' | 'url'> | null {
	env = servicesEnv(env, services);
	const key = env.CARACMS_CLOUD_KEY?.trim();
	if (!key) return null;
	const problems: string[] = [];
	const url = readCloudUrl(env.CARACMS_CLOUD_URL?.trim() || null, problems);
	return problems.length ? null : { key, url };
}

/** A key as the cloud lists it: never the key. */
export interface ConnectorKeyRow {
	id: string;
	label: string;
	lastFour: string;
	madeAt: number;
	lastUsedAt: number | null;
	endedAt: number | null;
}

export const CONNECTOR_UNAVAILABLE = "The connector can't check keys right now, because CaraCMS Cloud couldn't be reached. Try again in a minute.";

/**
 * The cloud's own sentence when it answered a refusal that a person can read (the team is
 * switched off, say), or null: nothing answered (unreachable, timed out, not the API's
 * shape), an answer of 5xx, or the site's own key refused (`unknown_key`, `revoked_key`:
 * the developer's to fix, and nothing a person here can act on). Never holds a key: the
 * cloud's sentences don't, and the site's key is only ever sent in a header.
 */
export function cloudSentence(error: unknown): string | null {
	if (!isCloudRefusal(error) || error.status === null || error.status >= 500) return null;
	if (['unreachable', 'unknown_key', 'revoked_key'].includes(error.error)) return null;
	return error.message.trim() || null;
}

export type KeyAnswer = { kind: 'ok'; id: string; email: string } | { kind: 'refused' } | { kind: 'unavailable'; message: string };

const text = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);
const time = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

const rowOf = (raw: unknown): ConnectorKeyRow | null => {
	if (!raw || typeof raw !== 'object') return null;
	const r = raw as Record<string, unknown>;
	const id = text(r.id);
	const madeAt = time(r.madeAt);
	if (!id || madeAt === null) return null;
	return { id, label: text(r.label) ?? '', lastFour: text(r.lastFour) ?? '', madeAt, lastUsedAt: time(r.lastUsedAt), endedAt: time(r.endedAt) };
};

export interface ConnectorKeys {
	/** Whose key this is, from memory or the cloud. A value not shaped like a connector key is refused without asking. */
	check(key: string): Promise<KeyAnswer>;
	/** Make a key for an address. The only time the key itself comes back. Throws the cloud's refusal. */
	make(email: string, label: string): Promise<{ id: string; key: string; lastFour: string; madeAt: number }>;
	/** An address's keys on this site, ended ones included, newest first. Throws the cloud's refusal. */
	list(email: string): Promise<ConnectorKeyRow[]>;
	/** End one of an address's keys. Forgotten here at once. Throws the cloud's refusal. */
	end(id: string, email: string): Promise<{ endedAt: number }>;
}

export function connectorKeys(connection: CloudConnection, options: { memoryMs: number; now?: () => number; log?: (line: string) => void }): ConnectorKeys {
	const now = options.now ?? Date.now;
	const log = options.log ?? (() => {});
	const remembered = new Map<string, { id: string; email: string; until: number }>();
	const prune = () => {
		if (remembered.size < 500) return;
		const t = now();
		for (const [hash, r] of remembered) if (r.until <= t) remembered.delete(hash);
	};
	return {
		async check(key) {
			if (!CONNECTOR_KEY_SHAPE.test(key)) return { kind: 'refused' };
			const hash = hashKey(key);
			const kept = remembered.get(hash);
			if (kept && kept.until > now()) return { kind: 'ok', id: kept.id, email: kept.email };
			remembered.delete(hash);
			let answer: Record<string, unknown>;
			try {
				answer = await cloudCall(connection, 'POST', '/v1/connector/keys/check', { hash });
			} catch (error) {
				// Unreachable, or the site's own key refused: neither says anything about this key.
				log(`connector: the key check didn't get an answer (${isCloudRefusal(error) ? error.error : error instanceof Error ? error.message : String(error)})`);
				const sentence = cloudSentence(error);
				return { kind: 'unavailable', message: sentence ? `The connector can't check keys right now. ${sentence}` : CONNECTOR_UNAVAILABLE };
			}
			if (answer.ok !== true) return answer.ok === false ? { kind: 'refused' } : { kind: 'unavailable', message: CONNECTOR_UNAVAILABLE };
			const id = text(answer.id);
			const email = text(answer.email)?.toLowerCase();
			if (!id || !email) return { kind: 'unavailable', message: CONNECTOR_UNAVAILABLE };
			prune();
			remembered.set(hash, { id, email, until: now() + options.memoryMs });
			return { kind: 'ok', id, email };
		},
		async make(email, label) {
			const answer = await cloudCall(connection, 'POST', '/v1/connector/keys/make', { email, label });
			const id = text(answer.id);
			const key = text(answer.key);
			if (!id || !key || !CONNECTOR_KEY_SHAPE.test(key)) throw new Error("CaraCMS Cloud's answer held no key.");
			return { id, key, lastFour: text(answer.lastFour) ?? key.slice(-4), madeAt: time(answer.madeAt) ?? now() };
		},
		async list(email) {
			const answer = await cloudCall(connection, 'POST', '/v1/connector/keys/list', { email });
			return (Array.isArray(answer.keys) ? answer.keys : []).map(rowOf).filter((r): r is ConnectorKeyRow => r !== null);
		},
		async end(id, email) {
			const answer = await cloudCall(connection, 'POST', '/v1/connector/keys/end', { id, email });
			for (const [hash, r] of remembered) if (r.id === id) remembered.delete(hash);
			return { endedAt: time(answer.endedAt) ?? now() };
		},
	};
}
