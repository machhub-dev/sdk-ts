import { HTTPService, pathSegment } from "../services/http.service.js";
import type {
  AIClientChange,
  AIClientChangeStatus,
  AIClientKey,
  AIClientsInfo,
  CreateAIClientKeyInput,
} from "../types/ai-clients.models.js";
import { RecordID, RecordIDToString } from "../types/recordID.models.js";

const BASE = "assistant/mcp";
const DAY_MS = 24 * 60 * 60 * 1000;

interface RawKey {
  id: RecordID | string;
  name: string;
  expiration: number;
  createdDt: string;
  changes: boolean;
}

interface RawChange {
  action_id: string;
  asks: string;
  status: AIClientChangeStatus;
  note?: string;
  expires?: string;
  tool?: string;
  can_approve?: boolean;
  output?: unknown;
  error?: string;
}

const keyOf = (k: RawKey): AIClientKey => {
  const created = new Date(k.createdDt);
  return {
    id: typeof k.id === "string" ? k.id : RecordIDToString(k.id),
    name: k.name,
    changes: !!k.changes,
    created,
    expires: new Date(created.getTime() + k.expiration * DAY_MS),
  };
};

const changeOf = (c: RawChange): AIClientChange => {
  const { action_id, can_approve, expires, ...rest } = c;
  return {
    ...rest,
    id: action_id,
    ...(expires && { expires: new Date(expires) }),
    ...(can_approve !== undefined && { canApprove: can_approve }),
  };
};

/**
 * A hosted app's own people connecting their AI clients to it (MACHHUB 2):
 * the app shows the address, makes keys and approves changes, so nobody has to
 * open MACHHUB.
 *
 * It needs a hosted app and a signed-in MACHHUB user holding "App assistant".
 * Everything here is that person's own, in this app only.
 */
export class AIClients {
  private httpService: HTTPService;

  constructor(httpService: HTTPService) {
    this.httpService = httpService;
  }

  /** Whether the app is open to AI clients, and the address they connect to. */
  async info(): Promise<AIClientsInfo> {
    const { enabled, changes, app, name } = await this.httpService.request.get<AIClientsInfo>(BASE);
    return { enabled, changes, app, name, url: this.httpService.urlOf("mcp") };
  }

  /** The person's keys for this app. */
  async keys(): Promise<AIClientKey[]> {
    return ((await this.httpService.request.get<RawKey[] | null>(`${BASE}/keys`)) ?? []).map(keyOf);
  }

  /** Makes a key. `token` is shown once: MACHHUB keeps only a hash of it. */
  async createKey(input: CreateAIClientKeyInput): Promise<{ token: string; key: AIClientKey }> {
    const res = await this.httpService.request
      .withJSON({ name: input.name, expiration: input.days, changes: input.changes ?? false })
      .post<{ token: string; key: RawKey }>(`${BASE}/keys`);
    return { token: res.token, key: keyOf(res.key) };
  }

  /** Deletes one of the person's keys. A client using it stops working at once. */
  async removeKey(id: string): Promise<void> {
    await this.httpService.request.delete(`${BASE}/keys/${pathSegment(id)}`);
  }

  /** The person's changes that wait for them. */
  async changes(): Promise<AIClientChange[]> {
    return ((await this.httpService.request.get<RawChange[] | null>(`${BASE}/changes`)) ?? []).map(changeOf);
  }

  /** One change, decided or not: the `change` in the approval page's address. */
  async change(id: string): Promise<AIClientChange> {
    return changeOf(await this.httpService.request.get<RawChange>(`${BASE}/changes/${encodeURIComponent(id)}`));
  }

  /** Runs the change, once, as the person. Call it only from their own click. */
  async approve(id: string): Promise<AIClientChange> {
    return changeOf(await this.httpService.request.post<RawChange>(`${BASE}/changes/${encodeURIComponent(id)}/approve`));
  }

  /** Refuses the change. Nothing runs. */
  async decline(id: string): Promise<AIClientChange> {
    return changeOf(await this.httpService.request.post<RawChange>(`${BASE}/changes/${encodeURIComponent(id)}/decline`));
  }
}
