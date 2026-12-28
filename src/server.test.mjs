// Tests for "@machhub-dev/sdk-ts/server": a tool runs only for a call MACHHUB
// signed for it, once, and reads as the person who asked.

import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { ToolError, defineNodeTool, defineTool } from '../dist/server.js';
import { TokenStore } from '../dist/services/http.service.js';

const { publicKey, privateKey } = generateKeyPairSync('ed25519');
process.env.MACHHUB_TOOL_PUBLIC_KEY = publicKey.export({ format: 'jwk' }).x;
process.env.MACHHUB_RUNTIME_ID = 'plantXmchXabc';
process.env.MACHHUB_HTTP_URL = 'http://machhub.test:6188';
console.error = () => {};

const b64 = (v) => Buffer.from(typeof v === 'string' ? v : JSON.stringify(v)).toString('base64url');
const ARGS = '{"sku":"A-1"}';

function token({ claims = {}, header = {}, key = privateKey, body = ARGS } = {}) {
	const now = Math.floor(Date.now() / 1000);
	const text = `${b64({ alg: 'EdDSA', typ: 'machhub-app-tool+jwt', ...header })}.${b64({
		v: 1, iss: 'machhub', aud: 'plantXmchXabc', sub: 'users:aida', username: 'aida', workspace: 'domains:plant',
		app: 'hmi', tool: 'stock_level', effect: 'read', jti: randomUUID(), iat: now, exp: now + 60,
		args_sha256: createHash('sha256').update(body).digest('hex'), ...claims,
	})}`;
	return `${text}.${sign(null, Buffer.from(text), key).toString('base64url')}`;
}

const request = (assertion, { body = ARGS, key = 'run-key' } = {}) =>
	new Request('http://127.0.0.1/_machhub/tools/stock_level', {
		method: 'POST', body,
		headers: { ...(assertion && { 'x-machhub-tool-assertion': assertion }), ...(key && { 'x-machhub-tool-key': key }) },
	});

test('a signed call runs the handler as the person, in either framework shape', async () => {
	const seen = [];
	const tool = defineTool('stock_level', ({ args, user, app, workspace }) => {
		seen.push({ args, user, app, workspace });
		return { on_hand: 12 };
	});
	for (const input of [request(token()), { request: request(token()) }]) {
		const res = await tool(input);
		assert.equal(res.status, 200);
		assert.deepEqual(await res.json(), { result: { on_hand: 12 } });
	}
	assert.equal(seen.length, 2);
	assert.deepEqual(seen[0], { args: { sku: 'A-1' }, user: { id: 'users:aida', username: 'aida' }, app: 'hmi', workspace: 'domains:plant' });
});

test('any call MACHHUB did not sign for this tool is refused before the handler', async () => {
	let ran = 0;
	const tool = defineTool('stock_level', () => ++ran);
	const now = Math.floor(Date.now() / 1000);
	const other = generateKeyPairSync('ed25519').privateKey;
	const used = token();
	assert.equal((await tool(request(used))).status, 200);
	ran = 0;
	const [h, , s] = token().split('.');
	const cases = {
		'no assertion': request(null),
		'not a token': request('abc'),
		'another key': request(token({ key: other })),
		'changed claims': request(`${h}.${b64({ sub: 'users:admin' })}.${s}`),
		'alg none': request(token({ header: { alg: 'none' } })),
		'another type of token': request(token({ header: { typ: 'JWT' } })),
		'another issuer': request(token({ claims: { iss: 'x' } })),
		'another version': request(token({ claims: { v: 2 } })),
		'another app or an old start': request(token({ claims: { aud: 'plantXmchXold' } })),
		'another tool': request(token({ claims: { tool: 'other' } })),
		'a write': request(token({ claims: { effect: 'write' } })),
		'expired': request(token({ claims: { iat: now - 120, exp: now - 60 } })),
		'too long a life': request(token({ claims: { exp: now + 3600 } })),
		'from the future': request(token({ claims: { iat: now + 30, exp: now + 60 } })),
		'no times': request(token({ claims: { iat: undefined, exp: undefined } })),
		'changed arguments': request(token(), { body: '{"sku":"B-2"}' }),
		'nobody': request(token({ claims: { sub: '' } })),
		'no key': request(token(), { key: null }),
		'replayed': request(used),
	};
	for (const [name, req] of Object.entries(cases)) {
		const res = await tool(req);
		assert.equal(res.status, 401, name);
		assert.deepEqual(Object.keys(await res.json()), ['error'], name);
	}
	assert.equal(ran, 0);
});

test('a server MACHHUB did not start refuses every call', async () => {
	const tool = defineTool('stock_level', () => 1);
	for (const name of ['MACHHUB_TOOL_PUBLIC_KEY', 'MACHHUB_RUNTIME_ID']) {
		const was = process.env[name];
		delete process.env[name];
		try {
			assert.equal((await tool(request(token()))).status, 401, name);
		} finally {
			process.env[name] = was;
		}
	}
});

test('sdk reads with the key of the call and never a signed-in token', async () => {
	const calls = [];
	const realFetch = globalThis.fetch;
	// A store that always has somebody signed in: the tool must not even look.
	const realGet = TokenStore.prototype.get;
	TokenStore.prototype.get = () => 'someone-elses-session';
	globalThis.fetch = async (url, init) => {
		calls.push({ url: String(url), headers: init?.headers ?? {} });
		return new Response('[]', { headers: { 'content-type': 'application/json' } });
	};
	try {
		const tool = defineTool('stock_level', ({ sdk }) => sdk.collection('stock').getAll());
		assert.equal((await tool(request(token()))).status, 200);
	} finally {
		globalThis.fetch = realFetch;
		TokenStore.prototype.get = realGet;
	}
	assert.equal(calls.length, 1);
	assert.ok(calls[0].url.startsWith('http://machhub.test:6188/machhub/'), calls[0].url);
	assert.equal(calls[0].headers['X-Machhub-Api-Key'], 'run-key');
	assert.equal(calls[0].headers.Domain, 'domains:plant');
	assert.equal(calls[0].headers.Authorization, undefined);
});

test('a ToolError reaches the person; any other error does not', async () => {
	const told = await defineTool('stock_level', () => { throw new ToolError('No such SKU'); })(request(token()));
	assert.equal(told.status, 422);
	assert.deepEqual(await told.json(), { error: 'No such SKU' });
	const hidden = await defineTool('stock_level', () => { throw new Error('password=hunter2'); })(request(token()));
	assert.equal(hidden.status, 500);
	assert.ok(!(await hidden.text()).includes('hunter2'));
});

test('a tool name is checked when it is defined', () => {
	assert.throws(() => defineTool('../x', () => 1), /not a tool name/);
	assert.throws(() => defineNodeTool('', () => 1), /not a tool name/);
});

test('defineNodeTool answers on a plain Node server and refuses the same calls', async (t) => {
	const tool = defineNodeTool('stock_level', ({ args }) => args.sku);
	let parsed = false;
	const server = createServer(async (req, res) => {
		if (parsed) for await (const _ of req);
		await tool(req, res);
	}).listen(0, '127.0.0.1');
	await new Promise((r) => server.once('listening', r));
	t.after(() => server.close());
	const send = (assertion, body = ARGS) => fetch(`http://127.0.0.1:${server.address().port}/`, {
		method: 'POST', body, headers: { 'x-machhub-tool-assertion': assertion, 'x-machhub-tool-key': 'k' },
	});
	const once = token();
	assert.deepEqual(await (await send(once)).json(), { result: 'A-1' });
	assert.equal((await send(once)).status, 401);
	assert.equal((await send(token(), '{"sku":"B"}')).status, 401);
	parsed = true;
	assert.equal((await send(token())).status, 500);
});

test('the package exports it apart from the browser entry', () => {
	const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
	assert.equal(pkg.exports['./server'].import.default, './dist/server.js');
	assert.ok(!readFileSync(new URL('./index.ts', import.meta.url), 'utf8').includes('./server.js'));
});
