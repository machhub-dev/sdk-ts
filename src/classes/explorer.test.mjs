// Tests for sdk.explorer: what it sends to /machhub/designer/explorer and the
// shapes an app gets back.

import assert from 'node:assert/strict';
import test from 'node:test';

import { Explorer } from '../../dist/classes/explorer.js';
import { HTTPService } from '../../dist/services/http.service.js';

function over(answers) {
	const calls = [];
	globalThis.fetch = async (url, init) => {
		const at = `${init?.method ?? 'GET'} ${new URL(url).pathname}`;
		calls.push({ at, body: init?.body && JSON.parse(init.body), type: init?.headers && new Headers(init.headers).get('content-type') });
		const a = answers[at];
		return a === undefined ? new Response('missing', { status: 404 }) : a instanceof Response ? a : Response.json(a);
	};
	return { calls, explorer: new Explorer(new HTTPService('http://box:9321', 'machhub', 'plant')) };
}

const at = '/machhub/designer/explorer';
const doc = {
	folders: ['Line 1', 'Line 1/Ovens'],
	items: [{ folder: 'Line 1/Ovens', type: 'workflow', name: 'Oven check', definition: 'name: Oven check' }],
};

test('get reads the document, and fills a missing list', async () => {
	const { explorer } = over({ [`GET ${at}`]: doc });
	assert.deepEqual(await explorer.get(), doc);
	const { explorer: empty } = over({ [`GET ${at}`]: {} });
	assert.deepEqual(await empty.get(), { folders: [], items: [] });
});

test('validate posts the document and changes nothing', async () => {
	const answer = { applied: false, skipped: 0, actions: [{ kind: 'folder', folder: 'Line 1', do: 'create' }] };
	const { explorer, calls } = over({ [`POST ${at}/validate`]: answer });
	const res = await explorer.validate(doc);
	assert.equal(res.applied, false);
	assert.deepEqual(calls[0].body, doc);
	assert.match(calls[0].type, /application\/json/);
});

test('apply puts the document and answers what it did', async () => {
	const answer = {
		applied: true,
		skipped: 1,
		actions: [
			{ kind: 'item', folder: 'Line 1/Ovens', type: 'workflow', name: 'Oven check', do: 'create', saved: 'draft' },
			{ kind: 'item', folder: '', type: 'screen', name: 'Home', do: 'skip', reason: 'not in the Workspace' },
		],
	};
	const { explorer, calls } = over({ [`PUT ${at}`]: answer });
	const res = await explorer.apply(doc);
	assert.equal(calls[0].at, `PUT ${at}`);
	assert.deepEqual(calls[0].body, doc);
	assert.equal(res.actions[0].saved, 'draft');
	assert.equal(res.skipped, 1);
});

test('a half document is sent whole, and a refusal reaches the app', async () => {
	const { explorer, calls } = over({ [`PUT ${at}`]: new Response('unknown type', { status: 400 }) });
	await assert.rejects(explorer.apply({ folders: ['A'] }), { status: 400 });
	assert.deepEqual(calls[0].body, { folders: ['A'], items: [] });
	const { explorer: denied } = over({ [`GET ${at}`]: new Response('no', { status: 403 }) });
	await assert.rejects(denied.get(), { status: 403 });
});
