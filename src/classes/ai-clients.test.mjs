// Tests for sdk.aiClients: what it sends to /machhub/assistant/mcp and the
// shapes an app gets back.

import assert from 'node:assert/strict';
import test from 'node:test';

import { AIClients } from '../../dist/classes/ai-clients.js';
import { HTTPService } from '../../dist/services/http.service.js';

function over(base, answers) {
	const calls = [];
	globalThis.fetch = async (url, init) => {
		const at = `${init?.method ?? 'GET'} ${new URL(url).pathname}`;
		calls.push({ at, body: init?.body && JSON.parse(init.body) });
		const a = answers[at];
		return a === undefined ? new Response('missing', { status: 404 }) : Response.json(a);
	};
	return { calls, ai: new AIClients(new HTTPService(base, 'machhub', 'plant')) };
}

const rawKey = { id: { Table: 'api_token', ID: 'k1' }, name: 'laptop', expiration: 30, createdDt: '2026-12-01T00:00:00Z', changes: true };

test('info gives the address on the app itself, for either kind of hosting', async () => {
	const answer = { enabled: true, changes: false, path: '/machhub/mcp', app: 'stores', name: 'Stores' };
	for (const [base, path, want] of [
		['http://box:9321', '/machhub', 'http://box:9321/machhub/mcp'],
		['https://box/stores/', '/stores/machhub', 'https://box/stores/machhub/mcp'],
	]) {
		const { ai } = over(base, { [`GET ${path}/assistant/mcp`]: answer });
		assert.deepEqual(await ai.info(), { enabled: true, changes: false, app: 'stores', name: 'Stores', url: want });
	}
});

test('keys are made, listed and removed', async () => {
	const at = '/machhub/assistant/mcp/keys';
	const { ai, calls } = over('http://box:9321', {
		[`GET ${at}`]: [rawKey], [`POST ${at}`]: { token: 't', key: rawKey }, [`DELETE ${at}/api_token:k1`]: { success: true },
	});
	const [key] = await ai.keys();
	assert.equal(key.id, 'api_token:k1');
	assert.equal(key.expires.toISOString(), '2026-12-31T00:00:00.000Z');
	const made = await ai.createKey({ name: 'laptop', days: 30 });
	assert.equal(made.token, 't');
	assert.deepEqual(calls[1].body, { name: 'laptop', expiration: 30, changes: false });
	await ai.removeKey(key.id);
	assert.equal(calls[2].at, `DELETE ${at}/api_token:k1`);
});

test('changes are read and decided', async () => {
	const at = '/machhub/assistant/mcp/changes';
	const raw = { action_id: 'act-1', asks: 'Reorder SEAL-40?', status: 'waiting_for_approval', expires: '2026-12-01T00:15:00Z' };
	const { ai } = over('http://box:9321', {
		[`GET ${at}`]: [raw], [`GET ${at}/act-1`]: { ...raw, can_approve: true, tool: 'Reorder' },
		[`POST ${at}/act-1/approve`]: { ...raw, status: 'ran', output: 1 }, [`POST ${at}/act-1/decline`]: { ...raw, status: 'declined' },
	});
	const [change] = await ai.changes();
	assert.equal(change.id, 'act-1');
	assert.equal(change.canApprove, undefined);
	assert.ok(change.expires instanceof Date);
	assert.equal((await ai.change('act-1')).canApprove, true);
	assert.equal((await ai.approve('act-1')).status, 'ran');
	assert.equal((await ai.decline('act-1')).status, 'declined');
	await assert.rejects(ai.change('nope'), { status: 404 });
});
