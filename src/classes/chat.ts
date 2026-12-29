import { HTTPException, HTTPService, identityOf } from "../services/http.service.js";
import type {
  ChatAnswer,
  ChatAskOptions,
  ChatOptions,
  ChatClientTool,
  ChatClientToolSchema,
  ChatConfirmRequest,
  ChatError,
  ChatEvents,
  ChatSessionSummary,
  ChatTurn,
} from "../types/chat.models.js";

/** The one-line refusals the server gives, for an app to show as they are. */
export const ChatMessages = {
  notReady: "This app's chat isn't set up yet. Ask your admin.",
  budget: "Chat is out of budget for today. Ask your supervisor.",
  sharedLogin: "Sign in with your own account to confirm this.",
} as const;

const KEEPALIVE_MS = 5 * 60 * 1000;

type Listener = (...args: any[]) => void;

interface PendingTurn {
  turn: ChatTurn;
  resolve: (a: ChatAnswer) => void;
  reject: (e: Error & { code?: string }) => void;
}

interface PendingDecision {
  resolve: () => void;
  reject: (e: Error) => void;
}

/**
 * A hosted app's own AI chat (MACHHUB 2, app agents), opened with
 * `sdk.chat()`. It talks to the agent built from this app's
 * machhub.app.json, as the signed-in operator, so it can do only what both
 * the agent and the operator may do; a change waits for the operator to
 * confirm the server's sentence. Ask one question at a time; nothing
 * connects until the first ask.
 *
 * Needs a hosted app with a signed-in operator who holds "app assistant".
 */
export class Chat {
  private httpService: HTTPService;
  private WS: any;
  private agent?: string;
  private session?: string;
  private socket: any = null;
  private opening: Promise<void> | null = null;
  private keepalive: ReturnType<typeof setInterval> | null = null;
  private listeners = new Map<string, Set<Listener>>();
  private tools = new Map<string, ChatClientTool>();
  private toolSchemas = new Map<string, ChatClientToolSchema>();
  private current: PendingTurn | null = null;
  private decisions = new Map<string, PendingDecision>();
  private turns: ChatTurn[] = [];
  private closed = false;
  // Who the session, socket and turns belong to; null before the first connect.
  private owner: string | null = null;
  private unwatch: (() => void) | null = null;

  constructor(httpService: HTTPService, options: ChatOptions = {}) {
    this.httpService = httpService;
    this.agent = options.agent;
    this.session = options.session;
    this.WS = options.WebSocket ?? (globalThis as any).WebSocket;
    for (const spec of options.tools ?? []) {
      this.toolSchemas.set(spec.name, {
        ...(spec.description !== undefined ? { description: spec.description } : {}),
        ...(spec.params !== undefined ? { params: spec.params } : {}),
      });
      if (spec.handler) {
        this.tools.set(spec.name, spec.handler);
      }
    }
  }

  /** Listens for an event; returns a function that stops listening. */
  on<E extends keyof ChatEvents>(event: E, listener: ChatEvents[E]): () => void {
    let set = this.listeners.get(event);
    if (!set) this.listeners.set(event, (set = new Set()));
    set.add(listener as Listener);
    return () => set!.delete(listener as Listener);
  }

  /**
   * Runs a client tool the manifest lists, when the model asks for it. What
   * it returns goes back to the model; a throw goes back as an error.
   * Passing a schema registers the tool dynamically (and updates an open socket).
   */
  handle(name: string, tool: ChatClientTool): void;
  handle(name: string, schema: ChatClientToolSchema, tool: ChatClientTool): void;
  handle(
    name: string,
    schemaOrTool: ChatClientToolSchema | ChatClientTool,
    maybeTool?: ChatClientTool,
  ): void {
    if (typeof schemaOrTool === "function") {
      this.tools.set(name, schemaOrTool);
      return;
    }
    if (maybeTool) {
      this.tools.set(name, maybeTool);
    }
    this.toolSchemas.set(name, {
      ...(schemaOrTool.description !== undefined ? { description: schemaOrTool.description } : {}),
      ...(schemaOrTool.params !== undefined ? { params: schemaOrTool.params } : {}),
    });
    if (this.socket && this.socket.readyState === 1) {
      this.send({ type: "register_tools", tools: this.buildToolSpecs() });
    }
  }

  /** The chat session id, once the chat has connected. */
  get sessionId(): string | undefined {
    return this.session;
  }

  /** Asks a question; resolves with the answer, rejects with a one-line error. */
  async ask(question: string, options: ChatAskOptions = {}): Promise<ChatAnswer> {
    if (this.closed) throw new Error("This chat is closed.");
    if (!question.trim()) throw new Error("Ask a question.");
    this.dropIfNotOwner();
    if (this.current) throw Object.assign(new Error("Wait for this answer first."), { code: "busy" });
    await this.open();
    const turn: ChatTurn = { question, at: new Date() };
    this.turns.push(turn);
    return new Promise<ChatAnswer>((resolve, reject) => {
      this.current = { turn, resolve, reject };
      this.send({ question, sources: options.sources, page: options.page });
    });
  }

  /** Cancels the answer in flight. */
  stop(): void {
    if (this.current) this.send({ type: "cancel" });
  }

  /** Lists persisted chat sessions for this chatbot. */
  async sessions(): Promise<ChatSessionSummary[]> {
    const query = this.agent ? { agent: this.agent } : undefined;
    const res = await this.httpService.request.get<{ sessions?: any[] } | any[]>(
      "assistant/sessions",
      query,
    );
    const list = Array.isArray(res) ? res : (res?.sessions ?? []);
    return list.map((s: any): ChatSessionSummary => ({
      sessionId: s.session_id ?? "",
      agentId: s.agent_id ?? "",
      title: s.title ?? "",
      turnCount: s.turn_count ?? 0,
      ...(s.created_at ? { createdAt: new Date(s.created_at) } : {}),
      ...(s.updated_at ? { updatedAt: new Date(s.updated_at) } : {}),
    }));
  }

  /** Deletes a persisted chat session (defaults to the current session). */
  async deleteSession(sessionId?: string): Promise<boolean> {
    const id = sessionId ?? this.session;
    if (!id) return false;
    const query = this.agent ? { agent: this.agent } : undefined;
    try {
      const res = await this.httpService.request.delete<{ deleted?: boolean }>(
        `assistant/sessions/${encodeURIComponent(id)}`,
        query,
      );
      const deleted = res?.deleted !== undefined ? Boolean(res.deleted) : true;
      if (deleted && id === this.session) {
        this.turns = [];
      }
      return deleted;
    } catch (e) {
      if (e instanceof HTTPException && e.status === 404) return false;
      throw e;
    }
  }

  /** The questions and answers of this chat, oldest first. */
  async history(): Promise<ChatTurn[]> {
    this.dropIfNotOwner();
    if (this.turns.length === 0 && this.session) {
      const who = this.signedIn();
      const session = this.session;
      try {
        const query = this.agent ? { agent: this.agent } : undefined;
        const res = await this.httpService.request.get<{ turns?: any[] }>(
          `assistant/sessions/${encodeURIComponent(session)}`,
          query,
        );
        // Never one person's turns for the next, and never over a newer question.
        const same = this.signedIn() === who && this.session === session && this.turns.length === 0;
        if (same && Array.isArray(res?.turns)) {
          this.owner = who;
          this.turns = res.turns.map((t: any): ChatTurn => ({
            question: t.question ?? "",
            ...(t.answer !== undefined && t.answer !== null
              ? {
                  answer: {
                    text: typeof t.answer === "string" ? t.answer : (t.answer.text ?? ""),
                    citations: Array.isArray(t.citations)
                      ? t.citations
                      : Array.isArray(t.answer?.citations)
                        ? t.answer.citations
                        : [],
                    ...(t.trace_id !== undefined ? { traceId: t.trace_id } : {}),
                    ...(t.tool_calls !== undefined ? { toolCalls: t.tool_calls } : {}),
                  },
                }
              : {}),
            at: t.at ? new Date(t.at) : new Date(),
          }));
        }
      } catch {
        // Fall back to local turns when the session does not exist or cannot be reached.
      }
    }
    return this.turns.map((t) => ({ ...t }));
  }

  /** Closes the chat. A change waiting for confirmation is dropped. */
  close(): void {
    this.closed = true;
    this.teardown();
  }

  private signedIn(): string {
    return identityOf(this.httpService.tokens.get(this.httpService.tokenStorageKey));
  }

  // The chat is one person's. After a sign-out, or a sign-in as someone else,
  // the next person starts with a new session and no turns.
  private dropIfNotOwner(): void {
    if (this.owner === null || this.owner === this.signedIn()) return;
    this.owner = null;
    this.session = undefined;
    if (this.socket) this.teardown();
    this.turns = [];
  }

  // ── socket ────────────────────────────────────────────────────────────

  private async open(): Promise<void> {
    if (this.socket && this.socket.readyState === 1) return;
    if (this.opening) return this.opening;
    this.opening = this.connect().finally(() => {
      this.opening = null;
    });
    return this.opening;
  }

  private async connect(): Promise<void> {
    if (!this.WS) throw new Error("This environment has no WebSocket.");
    const owner = (this.owner = this.signedIn());
    const changed = () => Object.assign(new Error("The sign-in changed. Ask again."), { code: "sign_in" });
    const toolSpecs = this.buildToolSpecs();
    const ticketBody: Record<string, unknown> =
      this.agent || toolSpecs.length > 0
        ? {
            ...(this.agent ? { agent: this.agent } : {}),
            ...(this.session ? { session: this.session } : {}),
            ...(toolSpecs.length > 0 ? { tools: toolSpecs } : {}),
          }
        : {};
    let ticket: { ticket: string; session_id: string };
    try {
      ticket = await this.httpService.request
        .withJSON(ticketBody)
        .post("assistant/ticket", this.session ? { session: this.session } : undefined);
    } catch (e) {
      throw refusal(e);
    }
    if (this.signedIn() !== owner) throw changed();
    this.session = ticket.session_id;
    const base = String((this.httpService as any).url?.href ?? "").replace(/\/$/, "");
    const url = new URL(base + "/assistant/ws/" + encodeURIComponent(ticket.session_id));
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    url.searchParams.set("ticket", ticket.ticket);

    await new Promise<void>((resolve, reject) => {
      const ws = new this.WS(url.toString());
      let opened = false;
      ws.onopen = () => {
        if (this.signedIn() !== owner) {
          reject(changed());
          ws.close();
          return;
        }
        opened = true;
        this.socket = ws;
        this.unwatch = this.httpService.tokens.onChange(() => this.dropIfNotOwner());
        this.keepalive = setInterval(() => this.send({ type: "ping" }), KEEPALIVE_MS);
        // Never what keeps a Node process alive.
        (this.keepalive as any)?.unref?.();
        resolve();
      };
      ws.onmessage = (ev: any) => this.receive(typeof ev.data === "string" ? ev.data : String(ev.data));
      ws.onerror = () => {
        if (!opened) reject(Object.assign(new Error("The chat could not be reached."), { code: "socket" }));
      };
      ws.onclose = (ev: any) => {
        if (!opened) {
          const code = ev?.code === 4409 ? "not_ready" : "socket";
          reject(Object.assign(new Error(code === "not_ready" ? ChatMessages.notReady : "The chat could not be reached."), { code }));
          return;
        }
        if (this.socket === ws) this.socket = null;
        this.dropped();
      };
    });
  }

  private buildToolSpecs(): Array<{ name: string; description?: string; params?: Record<string, any> }> {
    const specs: Array<{ name: string; description?: string; params?: Record<string, any> }> = [];
    for (const [name, schema] of this.toolSchemas) {
      specs.push({
        name,
        ...(schema.description !== undefined ? { description: schema.description } : {}),
        ...(schema.params !== undefined ? { params: schema.params } : {}),
      });
    }
    return specs;
  }

  private send(frame: Record<string, unknown>): void {
    if (this.socket && this.socket.readyState === 1) this.socket.send(JSON.stringify(frame));
  }

  private emit(event: string, ...args: unknown[]): void {
    for (const fn of this.listeners.get(event) ?? []) {
      try {
        fn(...args);
      } catch (e) {
        console.error("(Chat) A listener threw:", e);
      }
    }
  }

  private receive(raw: string): void {
    let m: any;
    try {
      m = JSON.parse(raw);
    } catch {
      return;
    }
    switch (m.type) {
      case "delta":
        this.emit("delta", m.text ?? "");
        break;
      case "status":
        this.emit("status", m.text ?? "");
        break;
      case "answer": {
        const answer: ChatAnswer = {
          text: m.text ?? "",
          citations: m.citations ?? [],
          traceId: m.trace_id,
          toolCalls: m.tool_calls,
        };
        this.emit("answer", answer);
        this.finish((t) => {
          t.turn.answer = answer;
          t.resolve(answer);
        });
        break;
      }
      case "stopped":
        this.emit("stopped");
        this.finish((t) => {
          t.turn.stopped = true;
          t.reject(Object.assign(new Error("Stopped."), { code: "stopped" }));
        });
        break;
      case "error": {
        const error: ChatError = { message: m.text ?? "Something went wrong.", code: m.code };
        this.emit("error", error);
        if (error.code === "busy") break; // the question in flight goes on
        this.finish((t) => {
          t.turn.error = error;
          t.reject(Object.assign(new Error(error.message), { code: error.code }));
        });
        break;
      }
      case "confirm_request":
        this.emit("confirm", this.confirmRequest(m));
        break;
      case "confirm_ok":
        this.decided(m.action_id);
        break;
      case "confirm_error":
        this.decided(m.action_id, m.text ?? "That could not be confirmed.");
        break;
      case "client_tool":
        void this.runClientTool(m.call_id, m.name, m.args ?? {});
        break;
    }
  }

  private finish(fn: (t: PendingTurn) => void): void {
    const t = this.current;
    this.current = null;
    if (t) fn(t);
  }

  private confirmRequest(m: any): ChatConfirmRequest {
    const actionId: string = m.action_id;
    const asked = this.socket;
    const decide = (type: "confirm" | "decline") =>
      new Promise<void>((resolve, reject) => {
        this.dropIfNotOwner();
        // Only on the connection that asked, so never as another person.
        if (!this.socket || this.socket !== asked) {
          reject(new Error("The chat closed; nothing was changed."));
          return;
        }
        this.decisions.set(actionId, { resolve, reject });
        this.send({ type, action_id: actionId });
      });
    return {
      actionId,
      tool: m.tool ?? "",
      text: m.text ?? "",
      expires: m.expires ? new Date(m.expires) : new Date(Date.now() + 60_000),
      canConfirm: m.can_confirm !== false,
      confirm: () => decide("confirm"),
      decline: () => decide("decline"),
    };
  }

  private decided(actionId: string, failure?: string): void {
    const d = this.decisions.get(actionId);
    if (!d) return;
    this.decisions.delete(actionId);
    failure ? d.reject(Object.assign(new Error(failure), { code: "confirm" })) : d.resolve();
  }

  private async runClientTool(callId: string, name: string, args: Record<string, any>): Promise<void> {
    const tool = this.tools.get(name);
    let result: unknown;
    if (!tool) {
      result = { error: `this app does not handle ${name}` };
    } else {
      try {
        result = (await tool(args)) ?? { ok: true };
      } catch (e: any) {
        result = { error: e?.message ?? String(e) };
      }
    }
    this.send({ type: "client_tool_result", call_id: callId, result });
  }

  private dropped(): void {
    this.stopKeepalive();
    this.unwatch?.();
    this.unwatch = null;
    for (const [, d] of this.decisions) d.reject(new Error("The chat closed; nothing was changed."));
    this.decisions.clear();
    this.finish((t) => {
      const error: ChatError = { message: "The chat closed before the answer came.", code: "socket" };
      t.turn.error = error;
      t.reject(Object.assign(new Error(error.message), { code: error.code }));
    });
    this.emit("close");
  }

  private stopKeepalive(): void {
    if (this.keepalive) clearInterval(this.keepalive);
    this.keepalive = null;
  }

  private teardown(): void {
    const ws = this.socket;
    this.socket = null;
    this.dropped();
    try {
      ws?.close();
    } catch {
      /* already closed */
    }
  }
}

/** A ticket refusal as the one line the server gave. */
function refusal(e: unknown): Error & { code?: string } {
  if (e instanceof HTTPException) {
    try {
      const body = JSON.parse(e.body);
      if (body?.message) return Object.assign(new Error(body.message), { code: body.code });
    } catch {
      /* not JSON */
    }
    if (e.status === 409) return Object.assign(new Error(ChatMessages.notReady), { code: "not_ready" });
    if (e.status === 401) return Object.assign(new Error("Sign in to use the chat."), { code: "sign_in" });
  }
  return Object.assign(new Error("The chat could not be reached."), { code: "socket" });
}
