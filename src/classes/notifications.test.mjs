// Tests for sdk.notifications: the paths and bodies it sends to /machhub/notifications.
//
// Run: npm test

import assert from 'node:assert/strict';
import test from 'node:test';

import { Notifications } from '../../dist/classes/notifications.js';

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
					const a = answers[path];
					return typeof a === 'function' ? a() : a;
				},
				async post(path) {
					calls.push({ method: 'POST', path, body: this.body });
					const a = answers[path];
					return typeof a === 'function' ? a() : a;
				}
			};
		}
	};
}

test('send posts to notifications/send with RecordIDs and raw addresses', async () => {
	const calls = [];
	const notifications = new Notifications(
		recordingHttpService(calls, {
			'notifications/send': {
				status: 'sent',
				channelID: 'notification_channels:c1',
				channelName: 'Ops Email',
				channelType: 'email',
				deliveries: [{ deliveryID: 'notification_deliveries:d1', status: 'sent' }]
			}
		})
	);

	const res = await notifications.send({
		channel: { Table: 'notification_channels', ID: 'c1' },
		recipients: [{ Table: 'notification_recipients', ID: 'r1' }, 'ops@plant.example'],
		subject: 'Line 1',
		body: 'Pump pressure high',
		format: 'text',
		async: true
	});

	assert.equal(res.status, 'sent');
	assert.deepEqual(calls[0], {
		method: 'POST',
		path: 'notifications/send',
		body: {
			channel: 'notification_channels:c1',
			body: 'Pump pressure high',
			subject: 'Line 1',
			recipients: ['notification_recipients:r1', 'ops@plant.example'],
			format: 'text',
			async: true
		}
	});
});

test('send validates channel and body', async () => {
	const notifications = new Notifications(recordingHttpService([]));
	await assert.rejects(() => notifications.send({ channel: '', body: 'hi' }), /channel is required/);
	await assert.rejects(() => notifications.send({ channel: 'c1', body: '  ' }), /body is required/);
});

test('channels, recipients, templates and deliveries hit expected endpoints', async () => {
	const calls = [];
	const notifications = new Notifications(
		recordingHttpService(calls, {
			'notifications/channels': null,
			'notifications/recipients': [{ name: 'Lead' }],
			'notifications/templates': [{ name: 'Standard' }],
			'notifications/deliveries': { items: [], total: 0 }
		})
	);

	assert.deepEqual(await notifications.channels(), []);
	assert.equal((await notifications.recipients()).length, 1);
	assert.equal((await notifications.templates()).length, 1);
	const page = await notifications.deliveries({
		statuses: ['sent', 'failed'],
		channelID: { Table: 'notification_channels', ID: 'c1' },
		limit: 25
	});
	assert.deepEqual(page, { items: [], total: 0 });
	assert.deepEqual(calls[3], {
		method: 'GET',
		path: 'notifications/deliveries',
		query: {
			status: 'sent,failed',
			channelID: 'notification_channels:c1',
			limit: '25'
		}
	});
});
