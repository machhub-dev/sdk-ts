// Tools an app's own server answers for AI clients and the app's chat.
//
// This entry runs in Node only ("@machhub-dev/sdk-ts/server"); it is never
// part of the browser bundle. MACHHUB calls POST /_machhub/tools/<name> on the
// app's loopback port with a signed statement of the call. defineTool checks
// it before any of the app's code runs, and gives the handler a client that
// reads as the person who asked.

import { createHash, createPublicKey, verify, type KeyObject } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { Collection } from "./classes/collection.js";
import { Historian } from "./classes/historian.js";
import { HTTPService } from "./services/http.service.js";

/** Header with MACHHUB's signed statement of the call. */
export const TOOL_ASSERTION_HEADER = "x-machhub-tool-assertion";
/** Header with the person's read key, deleted when the call ends. */
export const TOOL_KEY_HEADER = "x-machhub-tool-key";
/** Where an app's server answers its tools. */
export const TOOL_PATH = "/_machhub/tools/";

const TOKEN_TYPE = "machhub-app-tool+jwt";
const ISSUER = "machhub";
const VERSION = 1;
const MAX_LIFETIME_SECONDS = 60;
const CLOCK_SKEW_SECONDS = 5;
const MAX_BODY_BYTES = 1 << 20;

/** Who the tool answers. */
export interface ToolUser {
  /** The MACHHUB user id, such as "users:abc". */
  id: string;
  /** Their sign-in name; empty when MACHHUB could not read it. */
  username: string;
}

/** MACHHUB, read as the person who asked. It cannot change data. */
export interface ToolSDK {
  collection(name: string): Collection;
  historian: Historian;
}

export interface ToolContext<Args = Record<string, any>> {
  /** The arguments, already checked against the manifest's params. */
  args: Args;
  user: ToolUser;
  sdk: ToolSDK;
  /** The Workspace's id and this app's id. */
  workspace: string;
  app: string;
}

export type ToolHandler<Args = Record<string, any>> = (context: ToolContext<Args>) => unknown | Promise<unknown>;

/** Throw this to tell the person why; any other error stays in the app's log. */
export class ToolError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ToolError";
  }
}

interface Claims {
  v: number;
  iss: string;
  aud: string;
  sub: string;
  username?: string;
  workspace: string;
  app: string;
  tool: string;
  effect: string;
  jti: string;
  iat: number;
  exp: number;
  args_sha256: string;
}

class Refused extends Error {}

// Calls already answered, with when each may be forgotten.
const seen: Map<string, number> = new Map();

function publicKey(): KeyObject {
  const raw = process.env.MACHHUB_TOOL_PUBLIC_KEY;
  if (!raw) throw new Refused("MACHHUB_TOOL_PUBLIC_KEY is not set; only a server MACHHUB started can answer tools");
  return createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: raw }, format: "jwk" });
}

function check(token: string | null | undefined, tool: string, body: Buffer): Claims {
  const parts = (token ?? "").split(".");
  if (parts.length !== 3) throw new Refused("there is no signed statement of the call");
  const [head, payload, signature] = parts;
  if (!verify(null, Buffer.from(`${head}.${payload}`), publicKey(), Buffer.from(signature, "base64url"))) {
    throw new Refused("the signature is not MACHHUB's");
  }
  const header = JSON.parse(Buffer.from(head, "base64url").toString("utf8"));
  const c = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as Claims;
  if (header.alg !== "EdDSA" || header.typ !== TOKEN_TYPE || c.iss !== ISSUER || c.v !== VERSION) {
    throw new Refused("it is not a tool call this SDK reads");
  }
  const runtime = process.env.MACHHUB_RUNTIME_ID;
  if (!runtime || c.aud !== runtime) throw new Refused("it is for another app, or from before this one restarted");
  if (c.tool !== tool) throw new Refused("it is for another tool");
  if (c.effect !== "read") throw new Refused("it is not a read");
  const now = Date.now() / 1000;
  if (!Number.isFinite(c.iat) || !Number.isFinite(c.exp) || c.exp - c.iat > MAX_LIFETIME_SECONDS ||
    c.iat > now + CLOCK_SKEW_SECONDS || c.exp < now - CLOCK_SKEW_SECONDS) {
    throw new Refused("it has expired");
  }
  if (c.args_sha256 !== createHash("sha256").update(body).digest("hex")) {
    throw new Refused("the arguments are not the ones that were signed");
  }
  if (!c.sub || !c.jti) throw new Refused("it names no person or call");
  // Last, so a call refused for any other reason does not use up its id.
  for (const [id, until] of seen) if (until < now) seen.delete(id);
  if (seen.has(c.jti)) throw new Refused("it was already used");
  seen.set(c.jti, c.exp + CLOCK_SKEW_SECONDS);
  return c;
}

function clientFor(claims: Claims, key: string): ToolSDK {
  const http = new HTTPService(
    process.env.MACHHUB_HTTP_URL || "http://localhost:6188", "machhub",
    claims.workspace.replace(/^domains:/, ""), key, undefined, true,
  );
  return {
    collection: (name: string) => new Collection(http, null, name),
    historian: new Historian(http, null),
  };
}

interface Answer { status: number; body: string }

const failure = (status: number, error: string): Answer => ({ status, body: JSON.stringify({ error }) });

async function answer<Args>(name: string, handler: ToolHandler<Args>, body: Buffer, assertion?: string | null, key?: string | null): Promise<Answer> {
  let claims: Claims;
  let args: Args;
  try {
    claims = check(assertion, name, body);
    if (!key) throw new Refused("it carries no key");
    args = JSON.parse(body.toString("utf8"));
  } catch (error) {
    // The caller learns nothing; the developer finds the reason in the log.
    console.error(`[machhub] refused a call of ${name}: ${error instanceof Refused ? error.message : "it could not be read"}`);
    return failure(401, "The call was not signed by MACHHUB for this tool.");
  }
  try {
    const result = await handler({
      args,
      user: { id: claims.sub, username: claims.username ?? "" },
      sdk: clientFor(claims, key),
      workspace: claims.workspace,
      app: claims.app,
    });
    return { status: 200, body: JSON.stringify({ result: result === undefined ? null : result }) };
  } catch (error) {
    if (error instanceof ToolError) return failure(422, error.message);
    console.error(`[machhub] ${name} failed:`, error);
    return failure(500, "The app's tool failed; its log has the reason.");
  }
}

// The whole body, or null as soon as it passes MAX_BODY_BYTES: the call is not
// verified yet, so no more than that is held in memory.
async function readBody(request: Request): Promise<Buffer | null> {
  if (!request.body) return Buffer.alloc(0);
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return Buffer.concat(chunks);
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) {
      void reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
}

function assertName(name: string): void {
  if (!/^[A-Za-z][A-Za-z0-9_-]{0,47}$/.test(name)) {
    throw new Error(`"${name}" is not a tool name: use letters, digits, _ and -, starting with a letter`);
  }
}

/**
 * Answers one tool listed under `agent.tools.routes` in machhub.app.json.
 * Returns a handler for frameworks that use the web's Request and Response.
 *
 * ```typescript
 * // SvelteKit: src/routes/_machhub/tools/stock_level/+server.ts
 * export const POST = defineTool('stock_level', async ({ args, sdk }) => {
 *   return sdk.collection('stock').filter('sku', '=', args.sku).getAll();
 * });
 * ```
 */
export function defineTool<Args = Record<string, any>>(
  name: string, handler: ToolHandler<Args>,
): (input: Request | { request: Request }) => Promise<Response> {
  assertName(name);
  return async (input) => {
    const request = "request" in input ? input.request : input;
    const body = await readBody(request);
    const out = body === null
      ? failure(413, "The arguments are too large.")
      : await answer(name, handler, body, request.headers.get(TOOL_ASSERTION_HEADER), request.headers.get(TOOL_KEY_HEADER));
    return new Response(out.body, { status: out.status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
  };
}

/**
 * The same for Express and plain Node servers. Add it before any body parser:
 * the signature covers the exact bytes that were sent.
 *
 * ```typescript
 * app.post('/_machhub/tools/stock_level', defineNodeTool('stock_level', async ({ args }) => ...));
 * app.use(express.json());
 * ```
 */
export function defineNodeTool<Args = Record<string, any>>(
  name: string, handler: ToolHandler<Args>,
): (req: IncomingMessage, res: ServerResponse) => Promise<void> {
  assertName(name);
  return async (req, res) => {
    const send = (out: Answer) => {
      res.statusCode = out.status;
      res.setHeader("content-type", "application/json");
      res.setHeader("cache-control", "no-store");
      res.end(out.body);
    };
    const header = (key: string) => {
      const value = req.headers[key];
      return Array.isArray(value) ? value[0] : value;
    };
    if (req.readableEnded) {
      console.error(`[machhub] ${name}: a body parser read the call first; add the tool before it`);
      return send(failure(500, "The app's tool is set up after a body parser."));
    }
    const chunks: Buffer[] = [];
    let size = 0;
    try {
      for await (const chunk of req) {
        size += chunk.length;
        if (size > MAX_BODY_BYTES) return send(failure(413, "The arguments are too large."));
        chunks.push(Buffer.from(chunk));
      }
    } catch {
      return send(failure(400, "The call could not be read."));
    }
    send(await answer(name, handler, Buffer.concat(chunks), header(TOOL_ASSERTION_HEADER), header(TOOL_KEY_HEADER)));
  };
}
