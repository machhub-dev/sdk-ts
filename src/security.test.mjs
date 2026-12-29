// What the SDK refuses or keeps apart: ids that would point a request at
// another route or collection, answers that arrive after a sign-out, one
// person's chat and live data shown to another.
//
// Run: npm test        (node --test, no framework)

import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { promisify } from 'node:util';

import { AIClients } from '../dist/classes/ai-clients.js';
import { Auth } from '../dist/classes/auth.js';
import { Chat } from '../dist/classes/chat.js';
import { Collection } from '../dist/classes/collection.js';
import { Processes } from '../dist/classes/processes.js';
import { Workspace } from '../dist/classes/workspace.js';
import { defineTool } from '../dist/server.js';
import { HTTPService, identityOf } from '../dist/services/http.service.js';
import { MQTTService } from '../dist/services/mqtt.service.js';
import { SDK } from '../dist/sdk-ts.js';

// mqtt's own packet parser, for a broker small enough to read.
const packets = createRequire(createRequire(import.meta.url).resolve('mqtt'))('mqtt-packet');

const jwt = (claims) => `h.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.s`;
const ana = (n = 1) => jwt({ id: 'users:ana', username: 'ana', n });
const ben = jwt({ id: 'users:ben', username: 'ben' });

// Stubs fetch; `reply(call)` gives {status, body} or a string for a raw body.
function setup(t, reply = () => ({ body: {} })) {
	const calls = [];
	const real = globalThis.fetch;
	globalThis.fetch = async (url, init = {}) => {
		const u = new URL(url);
		const call = { method: init.method ?? 'GET', path: u.pathname, query: u.search, authorization: init.headers?.Authorization };
		calls.push(call);
		const a = await reply(call, calls.length);
		return new Response(typeof a === 'string' ? a : JSON.stringify(a.body), { status: a.status ?? 200 });
	};
	t.after(() => (globalThis.fetch = real));
	const http = new HTTPService('http://sdk.test', 'machhub', 'plant');
	return { calls, http, auth: new Auth(http, 'plant'), key: http.tokenStorageKey };
}

test('an id cannot point a request at another route', async (t) => {
	const { calls, http, auth } = setup(t);
	const evil = '../../tree/folders/f1?x=1#';
	const encoded = '..%2F..%2Ftree%2Ffolders%2Ff1%3Fx=1%23';

	await auth.getUserById(evil);
	await auth.updateUser(evil, {});
	await auth.deleteUser(evil);
	await auth.resetPassword(evil);
	await auth.addUserToGroup(evil, evil);
	await new AIClients(http).removeKey(evil);
	await new Processes(http).changeTriggers({ Table: 'processes', ID: evil }, []);
	await new Collection(http, null, evil).getAll();
	await new Collection(http, null, evil).count();
	await new Collection(http, null, evil).create({});

	assert.deepEqual(calls.map((c) => c.path.replaceAll(encoded, 'X')), [
		'/machhub/auth/user/X', '/machhub/auth/user/X', '/machhub/auth/user/X', '/machhub/auth/user/X/reset-password',
		'/machhub/auth/group/X/user/X', '/machhub/assistant/mcp/keys/X', '/machhub/processes/triggers/processes:X',
		'/machhub/X/all', '/machhub/X/count', '/machhub/X',
	]);
	assert.ok(calls.every((c) => c.query === ''));
});

test('ordinary ids go out as before: the user routes read them undecoded', async (t) => {
	const { calls, http, auth } = setup(t);
	await auth.getUserById('users:abc');
	await auth.getUserById('users:⟨a-1⟩');
	await new Processes(http).changeTriggers({ Table: 'processes', ID: 'p1' }, []);
	await new Collection(http, null, 'my orders').getAll();
	assert.deepEqual(calls.map((c) => c.path), [
		'/machhub/auth/user/users:abc', '/machhub/auth/user/users:%E2%9F%A8a-1%E2%9F%A9',
		'/machhub/processes/triggers/processes:p1', '/machhub/my%20orders/all',
	]);
});

test('"." and ".." are refused everywhere, before any request', async (t) => {
	const { calls, http, auth } = setup(t);
	const c = new Collection(http, null, 'orders');
	const w = new Workspace(http);
	for (const id of ['.', '..']) {
		for (const call of [
			() => c.deleteView(id), () => c.view(id), () => w.deleteFolder(id), () => w.item(id), () => new AIClients(http).approve(id),
			() => auth.deleteUser(id), () => new Collection(http, null, id).getAll(), () => auth.checkPermission('f', 'read', id), () => auth.checkAction('f', id),
		]) await assert.rejects(call(), /cannot be "\."/);
	}
	assert.equal(calls.length, 0);
});

test('getOne, update and delete take only records of their own collection', async (t) => {
	const { calls, http } = setup(t);
	const orders = new Collection(http, null, 'orders');
	const own = ['orders:1', 'plant.orders:1', '⟨plant-1.orders⟩:1', '`plant-1.orders`:⟨a-1⟩', { Table: 'plant.orders', ID: '1' }];
	for (const id of own) {
		await orders.getOne(id);
		await orders.update(id, {});
		await orders.delete(id);
	}
	assert.equal(calls.length, own.length * 3);
	await new Collection(http, null, 'my orders').getOne({ Table: '(plant.my orders)', ID: '1' });
	calls.length = 0;

	for (const id of ['plant.users:1', 'users:1', 'plant.reorders:1', 'auth', ':1', { Table: 'plant.users', ID: '1' }]) {
		for (const op of ['getOne', 'update', 'delete']) await assert.rejects(orders[op](id, {}), /not a record of this collection/);
	}
	await assert.rejects(orders.getOne(''), /ID must be provided/);
	assert.equal(calls.length, 0);
});

test('getAll options cannot replace a filter', async (t) => {
	const { calls, http } = setup(t);
	await new Collection(http, null, 'orders').filter('owner', '=', 'ana')
		.getAll({ 'filter[owner][=][string]': 'ben', limit: 5, expand: ['line'], fields: 'qty' });
	const q = new URLSearchParams(calls[0].query);
	assert.deepEqual(Object.fromEntries(q), { 'filter[owner][=][string]': 'ana', expand: 'line', fields: 'qty' });
});

test('a failed scoped permission check is not answered without the scope', async (t) => {
	let scoped;
	const { calls, auth } = setup(t, (c) => (c.path.includes('/scope/') ? scoped : { body: { allowed: true } }));
	for (scoped of [{ status: 403, body: {} }, { status: 500, body: {} }, { status: 401, body: {} }]) {
		await assert.rejects(auth.checkPermission('f', 'read', 'domain'), /failed to checkPermission/);
		await assert.rejects(auth.checkAction('f', 'domain'), /failed to checkAction/);
	}
	assert.equal(calls.length, 6);
	// An older server: no such route, answered with 404 or with MACHHUB's own page.
	for (scoped of [{ status: 404, body: {} }, '<!doctype html>']) {
		assert.deepEqual(await auth.checkPermission('f', 'read', 'domain'), { allowed: true });
		assert.deepEqual(await auth.checkAction('f', 'domain'), { allowed: true });
	}
});

test('a refresh or password change that ends after a sign-out stores nothing', async (t) => {
	let release;
	const { http, auth, key } = setup(t, () => new Promise((r) => (release = r)));
	const users = new Collection(http, null, 'customers').auth;
	const answer = { body: { token: ana(2), tkn: ana(2), expires: 9e9, record: {} } };
	for (const start of [() => users.refresh(), () => users.changePassword('a', 'b'), () => auth.changePassword('a', 'b')]) {
		for (const next of [null, ben]) {
			http.tokens.set(key, ana());
			const pending = start();
			await users.signOut();
			if (next) http.tokens.set(key, next);
			release(answer);
			await pending;
			assert.equal(http.tokens.get(key), next);
		}
		// Still the same person: stored, also when the token changed meanwhile.
		http.tokens.set(key, ana());
		const pending = start();
		http.tokens.set(key, ana(3));
		release(answer);
		await pending;
		assert.equal(http.tokens.get(key), ana(2));
	}
});

test('logout removes the token when the application id is in brackets', async (t) => {
	const { calls } = setup(t, () => ({ body: { tkn: 'tkn-1' } }));
	const http = new HTTPService('http://sdk.test', 'machhub', '⟨plant-1⟩');
	const auth = new Auth(http, '⟨plant-1⟩');
	await auth.login('ana', 'pw');
	await auth.getCurrentUser();
	assert.equal(calls.at(-1).authorization, 'Bearer tkn-1');
	await auth.logout();
	await auth.getCurrentUser();
	assert.equal(calls.at(-1).authorization, undefined);
});

function chatSetup(t) {
	const sockets = [];
	const tickets = [];
	const s = setup(t, (c) => {
		tickets.push(c);
		return { body: { ticket: 'tk', session_id: `s${tickets.length}` } };
	});
	class Socket {
		constructor() {
			this.sent = [];
			sockets.push(this);
			queueMicrotask(() => { this.readyState = 1; this.onopen?.(); });
		}
		send(d) { this.sent.push(JSON.parse(d)); }
		close() { this.readyState = 3; this.onclose?.({ code: 1000 }); }
		reply(m) { this.onmessage?.({ data: JSON.stringify(m) }); }
	}
	s.http.tokens.set(s.key, ana());
	return { ...s, sockets, tickets, chat: new Chat(s.http, { WebSocket: Socket }) };
}
const tick = () => new Promise((r) => setTimeout(r, 5));

test('a chat does not go on as the last person after a sign-out', async (t) => {
	const { http, key, chat, sockets, tickets } = chatSetup(t);
	let confirm;
	chat.on('confirm', (c) => (confirm = c));
	const first = chat.ask('mine?');
	await tick();
	sockets[0].reply({ type: 'answer', text: 'secret' });
	await first;
	const second = chat.ask('and?');
	await tick();
	sockets[0].reply({ type: 'confirm_request', action_id: 'a1' });

	http.tokens.remove(key);
	await assert.rejects(second, /closed/);
	assert.equal(sockets[0].readyState, 3, 'the socket closes with the sign-out');
	assert.deepEqual(await chat.history(), []);

	http.tokens.set(key, ben);
	const third = chat.ask('hello');
	await tick();
	assert.equal(sockets.length, 2);
	assert.equal(tickets[1].authorization, `Bearer ${ben}`);
	assert.equal(tickets[1].query, '', "not the last person's session");
	await assert.rejects(confirm.confirm(), /nothing was changed/);
	assert.ok(!sockets[1].sent.some((m) => m.type === 'confirm'));
	sockets[1].reply({ type: 'answer', text: 'hi' });
	await third;
	assert.deepEqual((await chat.history()).map((x) => x.question), ['hello']);
	chat.close();
});

test('a fresh token of the same person keeps the chat', async (t) => {
	const { http, key, chat, sockets } = chatSetup(t);
	for (const n of [1, 2]) {
		http.tokens.set(key, ana(n));
		const asked = chat.ask(`q${n}`);
		await tick();
		sockets[0].reply({ type: 'answer', text: 'a' });
		await asked;
	}
	assert.equal(sockets.length, 1);
	assert.equal((await chat.history()).length, 2);
	chat.close();
});

test('a sign-out while the chat connects stops it', async (t) => {
	const { http, key, chat, sockets } = chatSetup(t);
	const asked = chat.ask('q');
	http.tokens.remove(key);
	await assert.rejects(asked, (e) => e.code === 'sign_in');
	assert.equal(sockets.length, 0);
});

test('identityOf tells a person from another, and an unreadable token from all others', () => {
	assert.equal(identityOf(null), '');
	assert.equal(identityOf(ana(1)), identityOf(ana(2)));
	assert.notEqual(identityOf(ana()), identityOf(ben));
	assert.notEqual(identityOf('x'), identityOf('y'));
});

test('a callback that throws does not stop later messages', async () => {
	const service = new MQTTService('ws://unused');
	const client = Object.assign(new EventEmitter(), { subscribe() {} });
	service.client = client;
	const got = [];
	service.addTopicHandler('a', (v) => { got.push(v); v.x.y; });
	service.addTopicHandler('b', async (v) => { got.push(v); throw new Error('later'); });
	const real = console.error;
	const logged = [];
	console.error = (...a) => logged.push(a);
	try {
		client.emit('message', 'a', Buffer.from('null'));
		client.emit('message', 'b', Buffer.from('1'));
		client.emit('message', 'a', Buffer.from('2'));
		await tick();
	} finally {
		console.error = real;
	}
	assert.deepEqual(got, [null, 1, 2]);
	assert.equal(logged.length, 3);
});

// A broker that accepts everyone and records keys, connections and values.
async function broker(t) {
	const open = new Set();
	const keys = [];
	const values = [];
	const server = createServer((s) => {
		open.add(s);
		s.on('error', () => {});
		s.on('close', () => open.delete(s));
		const send = (p) => s.write(packets.generate(p, { protocolVersion: 5 }));
		const parser = packets.parser({ protocolVersion: 5 });
		parser.on('packet', (p) => {
			const { cmd, messageId } = p;
			if (cmd === 'connect') { keys.push(String(p.password)); send({ cmd: 'connack', reasonCode: 0, sessionPresent: false }); }
			if (cmd === 'subscribe') send({ cmd: 'suback', messageId, granted: p.subscriptions.map(() => 2) });
			if (cmd === 'publish') { values.push(String(p.payload)); send({ cmd: 'pubrec', messageId, reasonCode: 0 }); }
			if (cmd === 'pubrel') send({ cmd: 'pubcomp', messageId, reasonCode: 0 });
			if (cmd === 'disconnect') s.end();
		});
		s.on('data', (d) => parser.parse(d));
	});
	await new Promise((r) => server.listen(0, '127.0.0.1', r));
	t.after(() => { for (const s of open) s.destroy(); server.close(); });
	return { open, keys, values, url: `mqtt://127.0.0.1:${server.address().port}` };
}
const until = async (ok) => { for (let i = 0; i < 100 && !ok(); i++) await tick(); assert.ok(ok()); };

test('each SDK has its own live-data connection, opened on first use', async (t) => {
	const [one, two] = [await broker(t), await broker(t)];
	const a = new SDK();
	const b = new SDK();
	const config = { application_id: 'plant', httpUrl: 'http://127.0.0.1:9' };
	await a.Initialize({ ...config, mqttUrl: one.url, developer_key: 'key-a' });
	await b.Initialize({ ...config, mqttUrl: two.url, developer_key: 'key-b' });
	await tick();
	assert.equal(one.open.size + two.open.size, 0, 'Initialize alone connects nothing');

	a.tag.subscribe('x', () => {});
	assert.equal(b.tag.connected, false);
	await until(() => a.tag.connected && b.tag.connected);
	assert.deepEqual([one.keys, two.keys], [['key-a'], ['key-b']]);

	await a.Initialize({ ...config, mqttUrl: one.url, developer_key: 'key-a' });
	a.tag.subscribe('y', () => {});
	await tick();
	assert.equal(one.open.size, 1, 'the same broker and key keep the connection');

	const oldTag = a.tag;
	a.Close();
	await until(() => one.open.size === 0);
	assert.equal(two.open.size, 1, "Close ends this instance's connection only");
	assert.equal(oldTag.connected, false);
	await assert.rejects(oldTag.publish('x', 1), /Initialize/);
	b.Close();
	await until(() => two.open.size === 0);
});

test('a value published just before Close still arrives', async (t) => {
	const one = await broker(t);
	const sdk = new SDK();
	await sdk.Initialize({ application_id: 'plant', httpUrl: 'http://127.0.0.1:9', mqttUrl: one.url });
	await sdk.tag.publish('x', 42);
	sdk.Close();
	await until(() => one.values.length === 1 && one.open.size === 0);
	assert.deepEqual(one.values, ['42']);
});

test('Close with no broker lets the process end', async () => {
	const script = `import { SDK } from ${JSON.stringify(new URL('../dist/sdk-ts.js', import.meta.url).href)};
		const sdk = new SDK();
		await sdk.Initialize({ application_id: 'plant', httpUrl: 'http://127.0.0.1:9', mqttUrl: 'mqtt://127.0.0.1:9' });
		sdk.tag.connected;
		setTimeout(() => sdk.Close(), 100);`;
	await promisify(execFile)(process.execPath, ['--input-type=module', '-e', script], { timeout: 4000 });
});

test('in Node a named Workspace uses the documented ports, and no config the Designer', async (t) => {
	const { calls } = setup(t);
	const urls = async (config) => {
		const sdk = new SDK();
		assert.equal(await sdk.Initialize(config), true);
		return [sdk.http.httpService.urlOf(''), sdk.mqtt.url];
	};
	assert.deepEqual(await urls({ application_id: 'plant' }), ['http://localhost:6188/machhub/', 'ws://localhost:180']);
	assert.deepEqual(await urls(), ['http://localhost:61888/machhub/', 'ws://localhost:61888/mqtt']);
	assert.equal(calls.length, 0);
});

test('defineTool stops reading a body that is too large', async () => {
	let sent = 0;
	const body = new ReadableStream({ pull(c) { sent += 1 << 16; c.enqueue(new Uint8Array(1 << 16)); } });
	const res = await defineTool('big', () => 1)(new Request('http://x/', { method: 'POST', body, duplex: 'half' }));
	assert.equal(res.status, 413);
	assert.ok(sent < 2 << 20, `${sent} bytes read`);
});

test('turns read back from the server stay with the person who read them', async (t) => {
	let arrived;
	const wait = new Promise((r) => (arrived = r));
	let release;
	const held = new Promise((r) => (release = r));
	const turns = { body: { turns: [{ question: 'mine?', answer: 'secret' }] } };
	const { http, key } = setup(t, async (c) => {
		if (!c.path.endsWith('/s-late')) return turns;
		arrived();
		await held;
		return turns;
	});
	http.tokens.set(key, ana());
	const chat = new Chat(http, { session: 's-1', WebSocket: class {} });
	assert.equal((await chat.history()).length, 1);
	http.tokens.set(key, ben);
	assert.deepEqual(await chat.history(), [], 'the next person does not see them');

	http.tokens.set(key, ana());
	const late = new Chat(http, { session: 's-late', WebSocket: class {} });
	const asked = late.history();
	await wait;
	http.tokens.set(key, ben);
	release();
	assert.deepEqual(await asked, [], 'an answer after the sign-in changed is dropped');
});
