# @machhub-dev/sdk-ts

Official TypeScript SDK for the MACHHUB platform by [Intellogic Technology Sdn Bhd](https://intellogic.com.my).

## Overview

MACHHUB is an industrial IoT platform for building real-time data-driven applications. This SDK provides a unified TypeScript interface to interact with MACHHUB services, including:

- **Authentication** — Login, session management, and permission checks
- **Collections** — Query and manage structured data with a fluent, chainable API
- **Tags** — Publish and subscribe to real-time machine/sensor data over MQTT
- **Historian** — Retrieve historical tag data and run time-series queries
- **Processes** — Execute named processes defined on the MACHHUB platform
- **Data Bridges** — Read an external SQL database through MACHHUB's stored connection
- **MACHHUB 2** — Workspace folders and items, Knowledge search, alarms, notifications, an app's AI chat and tools, the Explorer, and app users

Python has its own SDK with the same areas: `machhub-sdk`.

The SDK supports both browser and Node.js environments and can be initialized with an explicit config or automatically when used alongside the MACHHUB VS Code Extension.

## Installation

```bash
npm install @machhub-dev/sdk-ts
```

For MACHHUB 2, install the beta: `npm install @machhub-dev/sdk-ts@next`. The parts marked "MACHHUB 2" below are only in that version.

## Quick Start

**With explicit config:**

```typescript
import { SDK, type SDKConfig } from '@machhub-dev/sdk-ts';

const config: SDKConfig = {
  application_id: 'your-app-id',
  httpUrl: 'http://localhost:6188', // optional; the page's own host in a browser, else http://localhost:6188
  mqttUrl: 'ws://localhost:180',    // optional; the page's own host in a browser, else ws://localhost:180
  developer_key: 'your-dev-key',   // optional
};

const sdk = new SDK();
await sdk.Initialize(config);
```

**With the MACHHUB VS Code Extension:**

When running inside a MACHHUB Extension environment, `Initialize()` can be called without any config. The SDK will automatically resolve the application ID and connection URLs from the Extension context.

```typescript
import { SDK } from '@machhub-dev/sdk-ts';

const sdk = new SDK();
await sdk.Initialize(); // config not required when using the Extension
```

## Modules

### Auth

```typescript
// Login
const session = await sdk.auth.login('username', 'password');

// Get current user
const user = await sdk.auth.getCurrentUser();

// Logout
await sdk.auth.logout();
```

#### App users (MACHHUB 2)

A collection with sign-in switched on holds app users, who sign in with email and password. They are not MACHHUB users.

```typescript
const users = sdk.collection('customers').auth;

await users.signUp('ana@example.com', 'a-password', { name: 'Ana' });
const { record, expires } = await users.signIn('ana@example.com', 'a-password');

users.current();            // { collection, record, expires }, or null when signed out or expired
await users.refresh();      // a fresh token before `expires`
await users.changePassword('a-password', 'a-new-password');
await users.signOut();            // this SDK instance only
await users.signOutEverywhere();  // every device

// A manager sets an app user's password
await users.setPassword('customers:abc', 'a-new-password');
```

The token is stored where `sdk.auth.login` stores its own and sent on every later request, so an SDK instance holds one signed-in identity: signing in an app user replaces a MACHHUB login, and the reverse. A failed call throws a `CollectionAuthError` with the server's `code` (`invalid_credentials`, `conflict`, `locked`, ...) and HTTP `status`.

#### Sign-in on a Node.js server

In a browser the sign-in is kept in `localStorage`. In Node.js each `SDK` instance keeps its own, in memory: it is not shared with other instances and is gone when the process stops.

A server that signs people in needs one `SDK` per signed-in person. **Do not share one instance between people**: every request on it is sent as the last person who signed in.

```typescript
const sessions = new Map<string, SDK>(); // your session id -> that person's SDK

const sdk = new SDK();
await sdk.Initialize(config);
await sdk.auth.login(username, password);
sessions.set(sessionId, sdk);
```

On sign-out, call `sdk.auth.logout()` and `sdk.Close()`, and remove the entry. Each instance has its own live-data connection, so this does not touch anyone else's.

### Collection

Query and manage data collections with a fluent builder API.

```typescript
const results = await sdk.collection('my-collection')
  .filter('status', '=', 'active')
  .sort('created_dt', 'desc')
  .limit(20)
  .offset(0)
  .expand('related_field')
  .getAll();

const orders = sdk.collection('orders');
const made = await orders.create({ sku: 'A-1', qty: 5 });
await orders.update(made.id, { qty: 6 });   // only the changed fields
const open = await sdk.collection('orders').filter('status', '=', 'open').count();
await orders.delete(made.id);
```

MACHHUB 2 adds saved views (`views`, `view`, `createView`, `updateView`, `deleteView`) and a record's earlier values (`history(recordId)`, for a collection that keeps them).

### Tag

Publish and subscribe to real-time tag data over MQTT.

```typescript
// List all tags
const tags = await sdk.tag.getAllTags();

// Subscribe to live data
await sdk.tag.subscribe('my/topic', (data, topic) => {
  console.log(topic, data);
});

// Publish data
await sdk.tag.publish('my/topic', { value: 42 });

// Unsubscribe
await sdk.tag.unsubscribe('my/topic');
```

A value an adapter read carries its quality as a third argument (`good`, `uncertain` or `bad`, with the device timestamp when known):

```typescript
await sdk.tag.subscribe('Plant/Pump101/Speed', (value, topic, meta) => {
  if (meta?.quality === 'bad') showBad();
});
```

Which points of a data source are failing is on the retained topic `_MACHHUB/datasources/health/<workspace key>/<source id>`.

Watch the live-data connection, for example to grey out a screen on comms loss:

```typescript
const stop = sdk.tag.onConnectionChange(up => banner.hidden = up);
console.log(sdk.tag.connected);
```

### Historian

Access historical tag data.

```typescript
// Fetch historical data from a start time
const history = await sdk.historian.getHistoricalData(
  'my/topic',
  new Date('2024-01-01T00:00:00Z'),
  '1h' // optional range
);

// Get the last N values (max 100)
const latest = await sdk.historian.getLastNValues('my/topic', 10);

// Subscribe to live historized data
await sdk.historian.subscribeLiveData('my/topic', (data) => {
  console.log(data);
});

// One CSV of several tags, in 5-minute averages
const csv = await sdk.historian.getHistoricalDataAsCSV(
  ['my/topic', 'my/other'],
  new Date('2024-01-01T00:00:00Z'),
  new Date('2024-01-02T00:00:00Z'),
  'Asia/Kuala_Lumpur', '5_minute', 'mean'
);
```

With a range, `getHistoricalData` answers the window that ends now and ignores the start time.

`historian.query(text)` sends a raw query to whichever database holds the history, in its own language. It needs the `raw_query` feature, and breaks when that database is changed. Prefer the calls above.

### Processes

Execute named processes defined on the MACHHUB platform.

```typescript
// Execute a process by name
const result = await sdk.processes.execute('my-process', { key: 'value' });

// Execute without input
await sdk.processes.execute('my-process');

await sdk.processes.getProcesses();
await sdk.processes.changeTriggers('processes:abc', [{ type: 'cron', config: { cron_expression: '0 * * * *' } }]);
```

Inside a MACHHUB Process `sdk` is ready to use, with two more areas:

```typescript
sdk.log.info('reconciled', rows.length, 'rows');   // this Process's own log
const key = sdk.env.require('ERP_API_KEY');        // a variable set under Processes > Environment
const url = sdk.env.get('ERP_URL', 'http://localhost:8080');
```

### Data Bridges

```typescript
const rows = await sdk.bridge('databridges:erp').rows('SELECT sku, qty FROM stock WHERE qty < ?', [10]);
```

Reads only. `query` also answers the columns and whether the rows were cut short; `one` answers the first row or `null`.

### Server

```typescript
const { version } = await sdk.server.info();
const can = await sdk.server.has('some-capability');   // false on a server without the list
```

### Workspace (MACHHUB 2)

A Workspace (what MACHHUB 1 called a domain) holds folders, and items in them. Only what the caller may see is answered, with their access on each. `workspace_id` in the config is the same as `application_id`.

```typescript
const tree = await sdk.workspace.tree();                 // folders and items
const tables = await sdk.workspace.items({ type: 'collection', query: 'order', limit: 20 });
const item = await sdk.workspace.item('items:abc');

const views = await sdk.collection('orders').views();    // Table, Form and Gallery views

const folder = await sdk.workspace.createFolder({ name: 'Line 1' });   // parent: the root when left out
await sdk.workspace.renameFolder(folder.id, 'Line one');
await sdk.workspace.moveItem('items:abc', folder.id);
await sdk.workspace.versions('items:abc');               // version(id, n) answers one with its content
```

`updateFolder`, `moveFolder` and `deleteFolder` change folders too.

### Knowledge (MACHHUB 2)

Search the records and files of collections switched on for Knowledge. Each hit carries the passage, its record and, for a file, the page.

```typescript
const { hits } = await sdk.knowledge.search('pump pressure limit', { k: 5 });
```

### Alarms (MACHHUB 2)

The live list, history, acknowledge and shelve from MACHHUB's ISA-18.2 alarm engine. Rules are configured in MACHHUB. Reading needs the dashboard feature; acknowledging and shelving need it at read-write.

```typescript
const { alarms } = await sdk.alarms.live({ activeOnly: true });

// Polls the live list and calls back when it changes. Returns a stop function.
const stop = sdk.alarms.subscribe(snap => render(snap.alarms), { intervalMs: 2000 });

await sdk.alarms.ack(['alarm_rules:pump_101_trip'], 'Checked on site');
await sdk.alarms.shelve('alarm_rules:tank_2_low', 60, 'Sensor replacement');
const { items } = await sdk.alarms.occurrences({ openOnly: true, priorities: ['high', 'critical'] });
```

### Notifications (MACHHUB 2)

Send through the Workspace's notification channels: email, Microsoft 365, Telegram, WhatsApp, Teams, Slack, a webhook or the onboard display. Channels and rules are set up in MACHHUB. Reading needs the notifications feature; sending needs it at read-write.

```typescript
const result = await sdk.notifications.send({
  channel: 'Plant email',                       // name or record ID
  recipients: ['notification_recipients:shift_lead', 'ops@example.com'],
  subject: 'Line 3 stopped',
  body: 'Oven 2 is over temperature.',
  priority: 'high',
});
result.status;                                  // 'sent', 'partial', 'failed' or 'queued'

await sdk.notifications.channels();
await sdk.notifications.recipients();
const { items, total } = await sdk.notifications.deliveries({ statuses: ['failed'], limit: 20 });
```

- A failed delivery does not throw: check `status`, and `deliveries` for each error. An unknown channel, no usable recipient or a rate limit does.
- `async: true` queues the message and retries it for you.
- Teams, Slack, webhook and onboard display channels need no `recipients`.

### Chat (MACHHUB 2)

A hosted app's own AI chat. It talks to the agent built from the app's `machhub.app.json`, as the signed-in operator, so it can do only what both may do. A change waits for the operator to confirm the server's sentence.

```typescript
const chat = sdk.chat();
chat.on('delta', (text) => appendToBubble(text));
chat.on('status', (s) => showStatus(s));
chat.on('confirm', async (req) => {
  const ok = req.canConfirm && (await showConfirmCard(req.text, req.expires));
  ok ? await req.confirm() : await req.decline();
});
chat.handle('highlight_line', async ({ line }) => ({ highlighted: line }));

const answer = await chat.ask('What was L3 scrap last shift?');
chat.stop();   // cancels the answer in flight
chat.close();
```

It needs a hosted app, an approved agent, and an operator holding "App assistant". A kiosk login (a group marked shared login) may ask but never confirm. `history()` returns this chat's turns.

### Tools your server answers (MACHHUB 2)

A server-rendered app can answer tools with its own code. List each one in `machhub.app.json`:

```json
{ "agent": { "name": "Stores", "tools": { "routes": [{
  "name": "stock_level", "title": "Stock level", "description": "Stock on hand for a SKU.", "effect": "read",
  "params": { "type": "object", "additionalProperties": false, "required": ["sku"],
    "properties": { "sku": { "type": "string" } } },
  "permission": { "feature": "collections", "action": "read" }
}] } } }
```

Then answer it at `POST /_machhub/tools/<name>`:

```typescript
// SvelteKit: src/routes/_machhub/tools/stock_level/+server.ts
import { defineTool, ToolError } from '@machhub-dev/sdk-ts/server';

export const POST = defineTool('stock_level', async ({ args, user, sdk }) => {
  const rows = await sdk.collection('stock').filter('sku', '=', args.sku).getAll();
  if (!rows.length) throw new ToolError('No such SKU');   // the person sees this text
  return rows[0];
});
```

- Next.js: `app/%5Fmachhub/tools/stock_level/route.ts` (Next ignores folders that start with `_`).
- Nuxt: call the tool with `toWebRequest(event)`.
- Express: `app.post('/_machhub/tools/stock_level', defineNodeTool('stock_level', handler))`, before `express.json()`.

`defineTool` runs your code only for a call MACHHUB signed for this tool, once. `sdk` reads as the person who asked and cannot change data. Use it rather than a client signed in as the app, which would show everyone what the app can see. Tools here only read; a tool that changes something is a Process. An admin approves each tool before anyone can call it.

### Explorer (MACHHUB 2)

`sdk.explorer` reads the Explorer as one document and applies folders and items to it, by path and name. It needs a signed-in user with the Collections feature and acts as that user.

```typescript
const doc = await sdk.explorer.get();                       // { folders, items }
const plan = await sdk.explorer.validate(next);             // what applying would do; changes nothing
const done = await sdk.explorer.apply({
  folders: ['Line 1', 'Line 1/Ovens'],
  items: [{ folder: 'Line 1/Ovens', type: 'workflow', name: 'Oven check', definition: 'name: Oven check\n...' }],
});                                                         // done.actions: create, move, save, unchanged, skip
```

Workflows, Artifacts and Reports are made from their content (a workflow as an unpublished draft). Collections, processes and screens are only placed. Nothing is deleted and access is not changed.

### People's own AI clients (MACHHUB 2)

An app can be opened to its people's own AI clients, such as Claude Code, over MCP. `sdk.aiClients` lets them do everything inside the app: read the address, make a key, and approve what their client asks to change. They never open MACHHUB.

```typescript
const { enabled, changes, url } = await sdk.aiClients.info();   // url: <this app>/machhub/mcp

const { token, key } = await sdk.aiClients.createKey({ name: 'My laptop', days: 90, changes: true });
// Show `token` now: it cannot be read again. The client sends it as X-Machhub-Api-Key.
await sdk.aiClients.keys();
await sdk.aiClients.removeKey(key.id);

const waiting = await sdk.aiClients.changes();
const one = await sdk.aiClients.change(id);      // .asks, .status, .canApprove
await sdk.aiClients.approve(id);                  // runs once, as the person
await sdk.aiClients.decline(id);
```

Name the app's approval page in `machhub.app.json`. A change's link then opens it as `/ai-changes?change=<id>`:

```json
{ "agent": { "name": "Stores", "mcp": { "approve_path": "/ai-changes" } } }
```

- An admin opens the app to AI clients on its assistant card; `enabled` says whether it is.
- The person signs in to the app as a MACHHUB user holding "App assistant"; approving needs it at read-write. Users of a collection cannot use this.
- A key opens this app only. Each person holds at most 10 per app.
- Call `approve` only from the person's own click, after showing `asks`.

### Closing

The live-data (MQTT) connection opens when it is first used: a subscribe, a publish, or a look at `sdk.tag.connected`. A Node script or test that used it calls `sdk.Close()` when done, or it keeps the process running.

## Testing

`npm test` builds and runs the unit tests. With `MACHHUB_SDK_LIVE_URL` set it also runs `src/live.test.mjs` against that MACHHUB: it signs in (admin / admin, or `MACHHUB_SDK_LIVE_USER` / `_PASS`), makes an API key and a collection, exercises the v1 calls and the MACHHUB 2 reads, and removes both.

## License

[MPL-2.0](LICENSE)
