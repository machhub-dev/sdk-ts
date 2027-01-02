// Tests for sdk.messaging: paths, bodies, query params, and { data } unwrapping.
//
// Run: npm test

import assert from 'node:assert/strict';
import test from 'node:test';

import { SDK } from '../../dist/sdk-ts.js';
import { MessagingService } from '../../dist/classes/messaging.js';

function recordingHttpService(calls, answers = {}) {
	return {
		get request() {
			return {
				body: undefined,
				withJSON(body) {
					this.body = body;
					return this;
				},
				async get(path, query) {
					calls.push({ method: 'GET', path, query });
					const a = answers[`GET ${path}`] ?? answers[path];
					return typeof a === 'function' ? a() : a;
				},
				async post(path) {
					calls.push({ method: 'POST', path, body: this.body });
					const a = answers[`POST ${path}`] ?? answers[path];
					return typeof a === 'function' ? a() : a;
				},
				async put(path) {
					calls.push({ method: 'PUT', path, body: this.body });
					const a = answers[`PUT ${path}`] ?? answers[path];
					return typeof a === 'function' ? a() : a;
				},
				async delete(path) {
					calls.push({ method: 'DELETE', path });
					const a = answers[`DELETE ${path}`] ?? answers[path];
					return typeof a === 'function' ? a() : a;
				}
			};
		}
	};
}

test('sdk.messaging throws before Initialize and is available after Initialize', async () => {
	const sdk = new SDK();
	assert.throws(() => sdk.messaging, /SDK is not initialized.+`messaging`/);
	const ok = await sdk.Initialize({
		application_id: 'plant',
		httpUrl: 'http://127.0.0.1:6188',
		mqttUrl: 'ws://127.0.0.1:180'
	});
	assert.equal(ok, true);
	assert.ok(sdk.messaging instanceof MessagingService);
	sdk.Close();
});

test('providers, overview, and channel CRUD endpoints work and unwrap { data }', async () => {
	const calls = [];
	const svc = new MessagingService(
		recordingHttpService(calls, {
			'GET messaging/providers': { data: [{ type: 'whatsapp', label: 'WhatsApp' }] },
			'GET messaging/overview': { data: { channelsTotal: 2, inbound24h: 5, outbound24h: 4, failed24h: 0 } },
			'GET messaging/channels': [{ id: 'messaging_channels:c1', name: 'WA Main', provider: 'whatsapp' }],
			'GET messaging/channels/messaging_channels:c1': { data: { id: 'messaging_channels:c1', name: 'WA Main', provider: 'whatsapp' } },
			'POST messaging/channels': { data: { id: 'messaging_channels:c2', name: 'IG DM', provider: 'instagram', mode: 'simulator' } },
			'PUT messaging/channels/messaging_channels:c2': { id: 'messaging_channels:c2', name: 'IG Updated', provider: 'instagram' },
			'DELETE messaging/channels/messaging_channels:c2': { success: true },
			'POST messaging/channels/messaging_channels:c1/verify': { data: { success: true, verified: true } }
		})
	);

	assert.deepEqual(await svc.providers(), [{ type: 'whatsapp', label: 'WhatsApp' }]);
	assert.equal((await svc.overview()).inbound24h, 5);
	assert.equal((await svc.channels()).length, 1);
	assert.equal((await svc.getChannel('messaging_channels:c1')).name, 'WA Main');

	const created = await svc.createChannel({ name: 'IG DM', provider: 'instagram', mode: 'simulator' });
	assert.equal(created.id, 'messaging_channels:c2');

	const updated = await svc.updateChannel('messaging_channels:c2', { name: 'IG Updated' });
	assert.equal(updated.name, 'IG Updated');

	await svc.deleteChannel('messaging_channels:c2');
	const verify = await svc.verifyChannel('messaging_channels:c1');
	assert.equal(verify.verified, true);

	assert.equal(calls.length, 8);
	assert.equal(calls[4].method, 'POST');
	assert.equal(calls[4].path, 'messaging/channels');
	assert.equal(calls[5].method, 'PUT');
	assert.equal(calls[6].method, 'DELETE');
	assert.equal(calls[7].path, 'messaging/channels/messaging_channels:c1/verify');
});

test('simulateInbound, templates, events, and send handle payloads, filters, and validation', async () => {
	const calls = [];
	const since = new Date('2027-01-01T00:00:00.000Z');
	const svc = new MessagingService(
		recordingHttpService(calls, {
			'POST messaging/channels/c1/simulate': {
				data: { id: 'e1', provider: 'whatsapp', direction: 'inbound', body: 'Hi', status: 'received', simulated: true }
			},
			'POST messaging/channels/c1/templates/sync': {
				data: [{ id: 't1', name: 'welcome', body: 'Hello {{1}}' }]
			},
			'GET messaging/templates': null,
			'POST messaging/templates': { id: 't2', name: 'followup', body: 'Checking in' },
			'PUT messaging/templates/t2': { data: { id: 't2', name: 'followup', body: 'Updated' } },
			'DELETE messaging/templates/t2': { success: true },
			'GET messaging/events': { data: [{ id: 'e1', provider: 'whatsapp', direction: 'inbound', status: 'received' }] },
			'POST messaging/send': { data: { status: 'sent', externalId: 'wamid.123', simulated: true } }
		})
	);

	const sim = await svc.simulateInbound('c1', { senderName: 'Ali', senderPhone: '+60123456789', body: 'Hi' });
	assert.equal(sim.direction, 'inbound');
	assert.equal(sim.simulated, true);

	const synced = await svc.syncTemplates('c1');
	assert.equal(synced.length, 1);

	assert.deepEqual(await svc.templates({ channelId: 'c1', provider: 'whatsapp' }), []);
	assert.deepEqual(calls[2], {
		method: 'GET',
		path: 'messaging/templates',
		query: { channelId: 'c1', provider: 'whatsapp' }
	});

	const tpl = await svc.createTemplate({ channelId: { Table: 'messaging_channels', ID: 'c1' }, name: 'followup', body: 'Checking in' });
	assert.equal(tpl.id, 't2');
	assert.equal(calls[3].body.channelId, 'messaging_channels:c1');

	const tplUpd = await svc.updateTemplate('t2', { body: 'Updated' });
	assert.equal(tplUpd.body, 'Updated');
	await svc.deleteTemplate('t2');

	const evts = await svc.events({
		channelId: { Table: 'messaging_channels', ID: 'c1' },
		provider: 'whatsapp',
		direction: 'inbound',
		since,
		limit: 50,
		offset: 10
	});
	assert.equal(evts.length, 1);
	assert.deepEqual(calls[6], {
		method: 'GET',
		path: 'messaging/events',
		query: {
			channelId: 'messaging_channels:c1',
			provider: 'whatsapp',
			direction: 'inbound',
			since: '2027-01-01T00:00:00.000Z',
			limit: '50',
			offset: '10'
		}
	});

	const sent = await svc.send({
		channelId: { Table: 'messaging_channels', ID: 'c1' },
		to: '+60123456789',
		body: 'Hello!'
	});
	assert.equal(sent.status, 'sent');
	assert.equal(calls[7].body.channelId, 'messaging_channels:c1');

	await assert.rejects(() => svc.send({ channelId: '', to: '+60123' }), /channelId is required/);
	await assert.rejects(() => svc.send({ channelId: 'c1', to: '   ' }), /to is required/);
	await assert.rejects(() => svc.getChannel(' '), /channel id is required/);
	await assert.rejects(() => svc.deleteTemplate(''), /template id is required/);
});
