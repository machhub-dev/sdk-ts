/** Whether this app is open to its people's own AI clients. */
export interface AIClientsInfo {
  /** An admin opened the app to AI clients, and MCP is on. */
  enabled: boolean;
  /** This person's AI client may ask for changes, each waiting for their approval. */
  changes: boolean;
  /** The address a client connects to, on this app's own address. */
  url: string;
  /** The app's id and name. */
  app: string;
  name: string;
}

/** A key the signed-in person made for their own AI client. It opens this app only. */
export interface AIClientKey {
  id: string;
  name: string;
  /** May ask for changes. */
  changes: boolean;
  created: Date;
  expires: Date;
}

export interface CreateAIClientKeyInput {
  name: string;
  /** Days until it stops working, 1 to 365. */
  days: number;
  /** Let it ask for changes. Default false. */
  changes?: boolean;
}

/** waiting_for_approval is the only one a person can still decide. */
export type AIClientChangeStatus =
  | 'waiting_for_approval' | 'running' | 'ran' | 'failed' | 'declined' | 'expired' | 'unknown';

/** A change the person's AI client asked for. Nothing runs until they approve it. */
export interface AIClientChange {
  id: string;
  /** What it will do, in the server's words: show this, never the model's. */
  asks: string;
  status: AIClientChangeStatus;
  /** One line on how it ended. */
  note?: string;
  expires?: Date;
  /** The tool's title. */
  tool?: string;
  /** False when changes are off or the person may not approve. Only `change` and a decision set it. */
  canApprove?: boolean;
  output?: unknown;
  error?: string;
}
