// The URLs the SDK builds from where an app is hosted.
//
// Run: npm test        (node --test, no framework)

import assert from 'node:assert/strict';
import test from 'node:test';

import { hostingUrls } from '../../dist/utils/hosting.js';

const page = (host, hostname, protocol = 'http:') => ({ host, hostname, protocol });
const portsIn = (url) => (new URL(url).host.match(/:\d+$/g) ?? []).length;

test('path hosting keeps a non-default port on the page, in the HTTP and WebSocket URLs', () => {
	const urls = hostingUrls(
		{ port: '6190', hostingMode: 'path', pathHosted: '/shield' },
		page('plant.local:8080', 'plant.local')
	);

	assert.equal(urls.httpUrl, 'http://plant.local:8080/shield/');
	assert.equal(urls.mqttUrl, 'ws://plant.local:8080/shield/mqtt');
	assert.equal(new URL(urls.mqttUrl).port, '8080');
});

test('path hosting on the default port carries no port', () => {
	const http = hostingUrls({ port: '6190', hostingMode: 'path', pathHosted: '/shield' }, page('plant.local', 'plant.local'));
	assert.equal(http.httpUrl, 'http://plant.local/shield/');
	assert.equal(http.mqttUrl, 'ws://plant.local/shield/mqtt');

	const https = hostingUrls(
		{ port: '6190', hostingMode: 'path', pathHosted: '/shield' },
		page('plant.local', 'plant.local', 'https:')
	);
	assert.equal(https.httpUrl, 'https://plant.local/shield/');
	assert.equal(https.mqttUrl, 'wss://plant.local/shield/mqtt');
});

test('path hosting on an IPv6 host keeps its brackets and its one port', () => {
	const urls = hostingUrls({ port: '6190', hostingMode: 'path', pathHosted: '/shield' }, page('[::1]:8080', '[::1]'));

	assert.equal(urls.httpUrl, 'http://[::1]:8080/shield/');
	assert.equal(urls.mqttUrl, 'ws://[::1]:8080/shield/mqtt');
	assert.equal(new URL(urls.mqttUrl).port, '8080');
	assert.equal(new URL(urls.httpUrl).hostname, '[::1]');

	const bare = hostingUrls({ port: '6190', hostingMode: 'path', pathHosted: '/shield' }, page('[::1]', '[::1]'));
	assert.equal(bare.mqttUrl, 'ws://[::1]/shield/mqtt');
});

test('no URL carries two ports, whatever the hosting mode', () => {
	const cases = [
		[{ port: '6190', hostingMode: 'path', pathHosted: '/a' }, page('h:8080', 'h')],
		[{ port: '6190', hostingMode: 'path', pathHosted: '/a' }, page('[::1]:8080', '[::1]')],
		[{ port: '6190', hostingMode: 'port' }, page('h:6190', 'h')],
		[{ port: '61888' }, page('h:5173', 'h')],
		[{ port: '6190', hostingMode: 'path', pathHosted: '/a' }, undefined],
	];
	for (const [cfg, where] of cases) {
		const { httpUrl, mqttUrl } = hostingUrls(cfg, where);
		for (const url of [httpUrl, mqttUrl]) {
			assert.ok(portsIn(url) <= 1, url);
			assert.doesNotThrow(() => new URL(url), url);
		}
	}
});

test('port hosting and the dev server are unchanged', () => {
	// Behind a proxy: the page's own host, without the internal port.
	assert.deepEqual(hostingUrls({ port: '6190', hostingMode: 'port' }, page('machhub.dev', 'machhub.dev', 'https:')), {
		httpUrl: 'https://machhub.dev',
		mqttUrl: 'wss://machhub.dev/mqtt',
	});
	// Mode absent counts as port hosting; the dev server port is explicit.
	assert.deepEqual(hostingUrls({ port: '61888' }, page('localhost:5173', 'localhost')), {
		httpUrl: 'http://localhost:61888',
		mqttUrl: 'ws://localhost:61888/mqtt',
	});
	// Outside a browser: localhost and the configured port.
	assert.deepEqual(hostingUrls({ port: '61888' }), {
		httpUrl: 'http://localhost:61888',
		mqttUrl: 'ws://localhost:61888/mqtt',
	});
});

test('path hosting outside a browser uses localhost with the path', () => {
	assert.deepEqual(hostingUrls({ port: '6190', hostingMode: 'path', pathHosted: '/a' }), {
		httpUrl: 'http://localhost/a/',
		mqttUrl: 'ws://localhost/a/mqtt',
	});
});
