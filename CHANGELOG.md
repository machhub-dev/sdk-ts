# Changelog

## 2.0.0-beta.0

For MACHHUB 2. Published under the npm tag `next`; `latest` stays on 1.x.

### Changed (breaking, Node.js only)

- Each `SDK` instance keeps its own sign-in. Before, all instances with the same application id in one Node.js process shared it. Code that signs in on one instance and makes requests on another must use the same instance. Browser apps are unchanged.
- The SDK no longer uses a `localStorage` that exists in Node.js itself (a recent Node.js version or a polyfill without a `window`). The sign-in is kept in memory there.
- `Initialize` with an `httpUrl` on another server signs the instance out, in Node.js.
- With an `application_id` and no URLs, `Initialize` uses `http://localhost:6188` and `ws://localhost:180`, as documented, not the Designer's port 61888. `Initialize()` with no config still uses the Designer.

### Changed (breaking)

- Each `SDK` instance has its own live-data (MQTT) connection, with its own broker address and key, and `Close()` ends only that one. It opens on first use, so a wrong `mqttUrl` shows then and not in `Initialize`.
- `getOne`, `update` and `delete` refuse a record ID of another collection.
- `getAll` options are `expand` and `fields` only. Other keys are ignored: use `filter`, `sort` and `limit`.
- `checkAction` and `checkPermission` throw when the server fails or refuses. They ask without the scope only when the server does not have the scoped route.
- An ID or name that is `.` or `..` is refused.
- An open chat closes, and forgets its turns, when the person signs out or someone else signs in.

### Security

- In Node.js, one person's sign-in token could be sent with another person's requests.
- IDs and collection names are encoded in request paths, so they cannot point a request at another route.
- A refresh or password change that ends after a sign-out no longer signs the person in again.
- `sdk.auth.logout` removes the token when the application id is in the bracketed form.
- `defineTool` stops reading a request at 1 MiB.
- An error in a tag callback is logged and no longer stops later messages.

### Added

- `sdk.notifications`: send through the Workspace's channels, and read channels, recipients, templates and delivery history.
- `sdk.alarms`: the live list, history, acknowledge and shelve.
- `sdk.chat()`: a hosted app's own AI chat. It can name an agent switched on as a chatbot, register client tools as it runs, and list, reopen and delete saved chats.
- `sdk.aiClients`: a person's MCP address, keys and approvals, inside the app.
- `sdk.explorer`: read, preview and apply the Explorer document.
- `sdk.server`: the server's version and capabilities.
- App users: sign up, sign in and manage the users of a collection.
- `@machhub-dev/sdk-ts/server`: `defineTool` and `defineNodeTool`, for tools a server-rendered app answers.
- `sdk.tag.connected`, `sdk.tag.onConnectionChange`, and each value's quality as a third argument to `subscribe` callbacks.
- `AsRecordIDString`.
- Every request names the SDK and its version in `X-Machhub-Client`.

### Fixed

- Record IDs with hyphens no longer keep the `⟨⟩` brackets.
- Path-hosted apps keep the page's port in their addresses.
- Plain text tag values no longer log a JSON warning.

## 2.0.0-next.0

First preview for MACHHUB 2.
