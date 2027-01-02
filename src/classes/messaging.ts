import { HTTPService, pathSegment } from "../services/http.service.js";
import { RecordID, RecordIDToString } from "../types/recordID.models.js";
import {
  CreateMessagingChannelInput,
  CreateMessagingTemplateInput,
  MessagingChannel,
  MessagingEvent,
  MessagingEventsFilter,
  MessagingOverview,
  MessagingProviderDescriptor,
  MessagingSendInput,
  MessagingSendResult,
  MessagingTemplate,
  MessagingVerifyResult,
  SimulateInboundInput,
  UpdateMessagingChannelInput,
} from "../types/messaging.models.js";

type Wrapped<T> = T | { data: T };

const refString = (id: string | RecordID): string =>
  typeof id === "string" ? id : RecordIDToString(id);

function requireId(id: string, label: string): string {
  const trimmed = id?.trim();
  if (!trimmed) throw new Error(`${label} is required.`);
  return pathSegment(trimmed);
}

function unwrap<T>(res: Wrapped<T>): T {
  if (
    res !== null &&
    res !== undefined &&
    typeof res === "object" &&
    "data" in res &&
    (res as { data?: T }).data !== undefined
  ) {
    return (res as { data: T }).data;
  }
  return res as T;
}

function unwrapList<T>(
  res: Wrapped<T[] | { items?: T[]; templates?: T[] }> | null | undefined,
  altKey?: "items" | "templates"
): T[] {
  if (!res) return [];
  const value = unwrap(res);
  if (Array.isArray(value)) return value;
  if (value && typeof value === "object" && altKey) {
    const nested = (value as Record<string, unknown>)[altKey];
    if (Array.isArray(nested)) return nested as T[];
  }
  return [];
}

function eventsParams(filter: MessagingEventsFilter): Record<string, string> {
  const q: Record<string, string> = {};
  if (filter.channelId) {
    const cid = refString(filter.channelId).trim();
    if (cid) q.channelId = cid;
  }
  if (filter.provider) q.provider = filter.provider;
  if (filter.direction) q.direction = filter.direction;
  if (filter.status) q.status = filter.status;
  if (filter.search) q.search = filter.search;
  if (filter.since) {
    q.since = filter.since instanceof Date ? filter.since.toISOString() : filter.since;
  }
  if (filter.limit !== undefined) q.limit = String(filter.limit);
  if (filter.offset !== undefined) q.offset = String(filter.offset);
  return q;
}

/**
 * The Workspace's omnichannel Messaging Channels: manage providers
 * (WhatsApp, Instagram, Messenger, TikTok, Telegram, Web Chat), configure and
 * verify channels, sync and manage templates, inspect inbound/outbound events,
 * simulate inbound messages, and send outbound messages.
 */
export class MessagingService {
  private httpService: HTTPService;

  constructor(httpService: HTTPService) {
    this.httpService = httpService;
  }

  /** Lists supported messaging providers and their dynamic field descriptors. */
  async providers(): Promise<MessagingProviderDescriptor[]> {
    const res = await this.httpService.request.get<Wrapped<MessagingProviderDescriptor[]> | null>(
      "messaging/providers"
    );
    return unwrapList(res);
  }

  /** Returns 24h messaging counts and channel health summary. */
  async overview(): Promise<MessagingOverview> {
    const res = await this.httpService.request.get<Wrapped<MessagingOverview>>(
      "messaging/overview"
    );
    return unwrap(res);
  }

  /** Lists configured messaging channels in this Workspace (secrets omitted). */
  async channels(): Promise<MessagingChannel[]> {
    const res = await this.httpService.request.get<Wrapped<MessagingChannel[]> | null>(
      "messaging/channels"
    );
    return unwrapList(res);
  }

  /** Gets one messaging channel by id. */
  async getChannel(id: string): Promise<MessagingChannel> {
    const res = await this.httpService.request.get<Wrapped<MessagingChannel>>(
      `messaging/channels/${requireId(id, "channel id")}`
    );
    return unwrap(res);
  }

  /** Creates a new messaging channel. */
  async createChannel(input: CreateMessagingChannelInput): Promise<MessagingChannel> {
    const res = await this.httpService.request
      .withJSON(input as unknown as Record<string, unknown>)
      .post<Wrapped<MessagingChannel>>("messaging/channels");
    return unwrap(res);
  }

  /** Updates an existing messaging channel. */
  async updateChannel(id: string, input: UpdateMessagingChannelInput): Promise<MessagingChannel> {
    const res = await this.httpService.request
      .withJSON(input as unknown as Record<string, unknown>)
      .put<Wrapped<MessagingChannel>>(`messaging/channels/${requireId(id, "channel id")}`);
    return unwrap(res);
  }

  /** Deletes a messaging channel. */
  async deleteChannel(id: string): Promise<void> {
    await this.httpService.request.delete(
      `messaging/channels/${requireId(id, "channel id")}`
    );
  }

  /** Verifies a channel's credentials and connectivity with its provider. */
  async verifyChannel(id: string): Promise<MessagingVerifyResult> {
    const res = await this.httpService.request.post<Wrapped<MessagingVerifyResult>>(
      `messaging/channels/${requireId(id, "channel id")}/verify`
    );
    return unwrap(res);
  }

  /** Simulates an inbound message on a channel (useful in simulator mode and testing). */
  async simulateInbound(id: string, input: SimulateInboundInput): Promise<MessagingEvent> {
    const res = await this.httpService.request
      .withJSON(input as unknown as Record<string, unknown>)
      .post<Wrapped<MessagingEvent | { event?: MessagingEvent }>>(
        `messaging/channels/${requireId(id, "channel id")}/simulate`
      );
    const data = unwrap(res);
    if (
      data &&
      typeof data === "object" &&
      !("direction" in data) &&
      "event" in data &&
      data.event
    ) {
      return data.event;
    }
    return data as MessagingEvent;
  }

  /** Syncs templates from the channel's upstream provider (or simulator fixtures). */
  async syncTemplates(id: string): Promise<MessagingTemplate[]> {
    const res = await this.httpService.request.post<
      Wrapped<MessagingTemplate[] | { templates?: MessagingTemplate[] }> | null
    >(`messaging/channels/${requireId(id, "channel id")}/templates/sync`);
    return unwrapList(res, "templates");
  }

  /** Lists message templates, optionally filtered by channelId and/or provider. */
  async templates(filter?: { channelId?: string; provider?: string }): Promise<MessagingTemplate[]> {
    const query: Record<string, string> = {};
    if (filter?.channelId) query.channelId = filter.channelId;
    if (filter?.provider) query.provider = filter.provider;
    const res = await this.httpService.request.get<Wrapped<MessagingTemplate[]> | null>(
      "messaging/templates",
      Object.keys(query).length ? query : undefined
    );
    return unwrapList(res);
  }

  /** Creates a message template. */
  async createTemplate(input: CreateMessagingTemplateInput): Promise<MessagingTemplate> {
    const payload: Record<string, unknown> = { ...input };
    if (input.channelId !== undefined) {
      payload.channelId = refString(input.channelId);
    }
    const res = await this.httpService.request
      .withJSON(payload)
      .post<Wrapped<MessagingTemplate>>("messaging/templates");
    return unwrap(res);
  }

  /** Updates a message template. */
  async updateTemplate(
    id: string,
    input: Partial<CreateMessagingTemplateInput>
  ): Promise<MessagingTemplate> {
    const payload: Record<string, unknown> = { ...input };
    if (input.channelId !== undefined) {
      payload.channelId = refString(input.channelId);
    }
    const res = await this.httpService.request
      .withJSON(payload)
      .put<Wrapped<MessagingTemplate>>(`messaging/templates/${requireId(id, "template id")}`);
    return unwrap(res);
  }

  /** Deletes a message template. */
  async deleteTemplate(id: string): Promise<void> {
    await this.httpService.request.delete(
      `messaging/templates/${requireId(id, "template id")}`
    );
  }

  /** Lists inbound and outbound messaging events, newest first. */
  async events(filter: MessagingEventsFilter = {}): Promise<MessagingEvent[]> {
    const query = eventsParams(filter);
    const res = await this.httpService.request.get<
      Wrapped<MessagingEvent[] | { items?: MessagingEvent[] }> | null
    >("messaging/events", Object.keys(query).length ? query : undefined);
    return unwrapList(res, "items");
  }

  /** Sends an outbound message or template message through a configured channel. */
  async send(input: MessagingSendInput): Promise<MessagingSendResult> {
    const channelId = refString(input.channelId).trim();
    if (!channelId) throw new Error("channelId is required.");
    if (!input.to || !input.to.trim()) throw new Error("to is required.");

    const payload: Record<string, unknown> = {
      ...input,
      channelId,
      to: input.to.trim(),
    };
    const res = await this.httpService.request
      .withJSON(payload)
      .post<Wrapped<MessagingSendResult>>("messaging/send");
    return unwrap(res);
  }
}
