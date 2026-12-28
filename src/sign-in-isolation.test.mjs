// One SDK instance holds one signed-in identity. On a Node server that serves
// many people, one person's token must never go out with another's request.
//
// These run the real SDK (Initialize, sign-in, requests) against a small HTTP
// server that answers with the token it was sent.
//
// Run: npm test        (node --test, no framework)

import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { after, before, test } from 'node:test';

import { SDK } from '../dist/sdk-ts.js';

const APP = 'plant';
const servers = [];
let url;
let otherUrl;

async function startServer() {
	const server = createServer((req, res) => {
		let body = '';
		req.on('data', (chunk) => (body += chunk));
		req.on('end', () => {
			const sent = body ? JSON.parse(body) : {};
			const answer = { authorization: req.headers.authorization ?? null, key: req.headers['x-machhub-api-key'] ?? null };
			if (req.url.endsWith('/auth/login')) answer.tkn = `token-of-${sent.username}`;
			if (req.url.endsWith('/auth/sign-in')) {
				answer.token = `token-of-${sent.email}`;
				answer.expires = Math.floor(Date.now() / 1000) + 3600;
				answer.record = { id: `customers:${sent.email}`, email: sent.email };
			}
			// Answers cross each other, as they do on a busy server.
			setTimeout(() => {
				res.setHeader('content-type', 'application/json');
				res.end(JSON.stringify(answer));
			}, Math.random() * 10);
		});
	});
	await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
	servers.push(server);
	return `http://127.0.0.1:${server.address().port}`;
}

const sdks = [];
async function newSDK(httpUrl = url) {
	const sdk = new SDK();
	// Nothing listens on this MQTT port; only HTTP is under test.
	assert.equal(await sdk.Initialize({ application_id: APP, developer_key: 'dev-key', httpUrl, mqttUrl: 'ws://127.0.0.1:9' }), true);
	sdks.push(sdk);
	return sdk;
}

const seenBy = async (sdk) => (await sdk.auth.getCurrentUser()).authorization;

before(async () => {
	url = await startServer();
	otherUrl = await startServer();
});

after(() => {
	for (const sdk of sdks) sdk.Close();
	for (const server of servers) server.close();
});

test('a MACHHUB login stays in the SDK instance that made it', async () => {
	const ana = await newSDK();
	const ben = await newSDK();

	await ana.auth.login('ana', 'pw');

	assert.equal(await seenBy(ana), 'Bearer token-of-ana');
	assert.equal(await seenBy(ben), null, 'nobody signed in here');
	await assert.rejects(ben.auth.getJWTData(), /No JWT token/);

	await ben.auth.login('ben', 'pw');
	assert.equal(await seenBy(ana), 'Bearer token-of-ana', 'a later login elsewhere changes nothing');
	assert.equal(await seenBy(ben), 'Bearer token-of-ben');

	await ana.auth.logout();
	assert.equal(await seenBy(ana), null);
	assert.equal(await seenBy(ben), 'Bearer token-of-ben', 'a logout elsewhere changes nothing');
});

test('an app user sign-in stays in the SDK instance that made it', async () => {
	const ana = await newSDK();
	const ben = await newSDK();

	await ana.collection('customers').auth.signIn('ana@example.com', 'pw');

	assert.equal(ana.collection('customers').auth.current().record.email, 'ana@example.com');
	assert.equal(ben.collection('customers').auth.current(), null);
	assert.equal(await seenBy(ben), null);
});

test('an SDK that only has a developer key sends no one\'s token', async () => {
	const person = await newSDK();
	await person.auth.login('ana', 'pw');

	const keyOnly = await newSDK();
	const answer = await keyOnly.auth.getCurrentUser();

	assert.deepEqual(answer, { authorization: null, key: 'dev-key' });
});

test('25 people at once, one SDK each, never see another\'s token', async () => {
	await Promise.all(Array.from({ length: 25 }, async (_, i) => {
		const sdk = await newSDK();
		await sdk.auth.login(`user${i}`, 'pw');
		for (let n = 0; n < 4; n++) assert.equal(await seenBy(sdk), `Bearer token-of-user${i}`);
	}));
});

test('a localStorage in Node is not used: it is one store for the whole process', async (t) => {
	const items = new Map();
	const real = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
	Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
		getItem: (k) => items.get(k) ?? null, setItem: (k, v) => items.set(k, v), removeItem: (k) => items.delete(k)
	} });
	t.after(() => (real ? Object.defineProperty(globalThis, 'localStorage', real) : delete globalThis.localStorage));

	const ana = await newSDK();
	const ben = await newSDK();
	await ana.auth.login('ana', 'pw');

	assert.equal(await seenBy(ana), 'Bearer token-of-ana');
	assert.equal(await seenBy(ben), null);
	assert.equal(items.size, 0);
});

test('in a browser the sign-in still lives in localStorage and survives a reload', async (t) => {
	const items = new Map();
	const real = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
	const page = {
		getItem: (k) => items.get(k) ?? null, setItem: (k, v) => items.set(k, v), removeItem: (k) => items.delete(k)
	};
	Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: page });
	globalThis.window = { localStorage: page, location: new URL(url) };
	t.after(() => {
		delete globalThis.window;
		if (real) Object.defineProperty(globalThis, 'localStorage', real);
		else delete globalThis.localStorage;
	});

	await (await newSDK()).auth.login('ana', 'pw');

	assert.equal(items.get(`x-machhub-auth-tkn-${APP}`), 'token-of-ana', 'the slot apps already use');
	assert.equal(await seenBy(await newSDK()), 'Bearer token-of-ana', 'a new page load is still signed in');
});

test('Initialize again keeps the sign-in on the same server and drops it for another', async () => {
	const sdk = await newSDK();
	const config = { application_id: APP, mqttUrl: 'ws://127.0.0.1:9' };
	await sdk.auth.login('ana', 'pw');

	await sdk.Initialize({ ...config, httpUrl: url });
	assert.equal(await seenBy(sdk), 'Bearer token-of-ana');

	await sdk.Initialize({ ...config, httpUrl: otherUrl });
	assert.equal(await seenBy(sdk), null, 'one server\'s token never goes to another');
});
