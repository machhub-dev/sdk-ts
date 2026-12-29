/** A source the answer drew on, as the server's provenance gives it. */
export interface ChatCitation {
  verb?: string;
  row_count?: number;
  note?: string;
  [key: string]: unknown;
}

/** A finished answer. */
export interface ChatAnswer {
  text: string;
  citations: ChatCitation[];
  traceId?: string;
  toolCalls?: number;
}

/** A refusal or failure, one line for the operator. */
export interface ChatError {
  message: string;
  /** "not_ready", "budget", "sign_in", "no_access", "busy", "confirm", "socket" or another server code. */
  code?: string;
}

/**
 * The server asks the operator to confirm a change. The sentence is the
 * server's, filled from the Process's confirm text: show it as it is.
 */
export interface ChatConfirmRequest {
  actionId: string;
  /** The tool's title, e.g. "Start changeover". */
  tool: string;
  /** e.g. "Start changeover on L3 to SKU 42?" */
  text: string;
  /** After this the change is dropped and nothing runs. */
  expires: Date;
  /** False for a shared (kiosk) login: it may decline, never confirm. */
  canConfirm: boolean;
  /** Confirm the change. Rejects with the server's one-line reason. */
  confirm(): Promise<void>;
  /** Decline: nothing runs. */
  decline(): Promise<void>;
}

/** A tool the app runs itself, in the operator's screen. */
export type ChatClientTool = (args: Record<string, any>) => unknown | Promise<unknown>;

/** Schema for a client tool declared to the assistant. */
export interface ChatClientToolSchema {
  description?: string;
  params?: Record<string, any>;
}

/** A client tool definition with an optional inline handler. */
export interface ChatClientToolSpec extends ChatClientToolSchema {
  name: string;
  handler?: ChatClientTool;
}

/** Summary of a persisted chat session returned by `chat.sessions()`. */
export interface ChatSessionSummary {
  sessionId: string;
  agentId: string;
  title: string;
  turnCount: number;
  createdAt?: Date;
  updatedAt?: Date;
}

export interface ChatAskOptions {
  /** Knowledge sources to narrow to; only the agent's own are used. */
  sources?: string[];
  /** The page the operator is on, for context. */
  page?: string;
}

export interface ChatOptions {
  /** Target any enabled Chatbot by slug, name, or record ID; omitted uses the hosted app's Default Chatbot or App Agent. */
  agent?: string;
  /** Reuse a chat session id to continue it. */
  session?: string;
  /** Client tools to register with the assistant for this chat. */
  tools?: ChatClientToolSpec[];
  /** A WebSocket constructor, where there is no global one. */
  WebSocket?: any;
}

/** One question and what came back, in this chat. */
export interface ChatTurn {
  question: string;
  answer?: ChatAnswer;
  error?: ChatError;
  stopped?: boolean;
  at: Date;
}

export interface ChatEvents {
  delta: (text: string) => void;
  status: (status: string) => void;
  answer: (answer: ChatAnswer) => void;
  error: (error: ChatError) => void;
  stopped: () => void;
  confirm: (request: ChatConfirmRequest) => void;
  close: () => void;
}
