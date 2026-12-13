/**
 * A live site (helpers/live-site.ts) that is on CaraCMS Cloud, for the tests of what only
 * the Cloud makes possible (the connector's keys): the site gets a cloud key and a cloud
 * address that is a small local HTTP server answering the four key routes from
 * `FakeKeyCloud` (helpers/connector-world.ts). Media is the in-memory one, so no bucket is
 * reached. The stand-in can be taken down and brought back, as a cloud outage would be.
 */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { resetConnector } from '../../src/connector/process.ts';
import { CLOUD, FakeKeyCloud, SITE_KEY } from './connector-world.ts';
import { startLiveSite, type LiveSite } from './live-site.ts';

export interface KeyCloudSite extends LiveSite {
	cloud: FakeKeyCloud;
	/** Take the stand-in away (every call from the site fails) or bring it back. */
	setCloud(state: 'up' | 'down'): void;
}

export async function startKeyCloudSite(name: string, env: Record<string, string> = {}): Promise<KeyCloudSite> {
	const cloud = new FakeKeyCloud(() => Date.now());
	const server: Server = createServer(async (req, res) => {
		const chunks: Buffer[] = [];
		for await (const chunk of req) chunks.push(chunk as Buffer);
		if (cloud.state === 'down') return void req.socket.destroy();
		const answer = await cloud.fetch(new URL(req.url ?? '/', CLOUD).href, { method: req.method, headers: req.headers as Record<string, string>, body: Buffer.concat(chunks).toString('utf8') });
		res.writeHead(answer.status, { 'content-type': 'application/json' }).end(await answer.text());
	});
	await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
	const port = (server.address() as AddressInfo).port;
	// The connector is one per process, and remembers keys: a site started here starts it fresh.
	resetConnector();
	const live = await startLiveSite(name, { CARACMS_CLOUD_KEY: SITE_KEY, CARACMS_CLOUD_URL: `http://127.0.0.1:${port}`, CARACMS_MEDIA: 'memory', ...env });
	return {
		...live,
		cloud,
		setCloud: (state) => {
			cloud.state = state;
		},
		async close() {
			await live.close();
			resetConnector();
			server.closeAllConnections();
			await new Promise((done) => server.close(done));
		},
	};
}
