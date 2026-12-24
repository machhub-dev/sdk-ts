# Changelog

## 2.0.0-beta.0

For MACHHUB 2. Published under the npm tag `next`; `latest` stays on 1.x.

### Added

- `sdk.notifications`: send through the Workspace's channels, and read channels, recipients, templates and delivery history.
- `sdk.alarms`: the live list, history, acknowledge and shelve.
- `sdk.chat()`: a hosted app's own AI chat.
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
