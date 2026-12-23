import { HTTPService } from "../services/http.service.js";
import { RecordID, RecordIDToString } from "../types/recordID.models.js";
import {
  NotificationChannel,
  NotificationDeliveryPage,
  NotificationDeliveryQuery,
  NotificationRecipient,
  NotificationTemplate,
  SendNotificationRequest,
  SendNotificationResult,
} from "../types/notifications.models.js";

const refString = (id: string | RecordID) => (typeof id === "string" ? id : RecordIDToString(id));

function deliveryParams(q: NotificationDeliveryQuery): Record<string, string> {
  const p: Record<string, string> = {};
  if (q.start) p.start = q.start.toISOString();
  if (q.end) p.end = q.end.toISOString();
  if (q.statuses?.length) p.status = q.statuses.join(",");
  if (q.ruleID) p.ruleID = refString(q.ruleID);
  if (q.channelID) p.channelID = refString(q.channelID);
  if (q.eventKey) p.eventKey = q.eventKey;
  if (q.search) p.search = q.search;
  if (q.limit !== undefined) p.limit = String(q.limit);
  if (q.offset !== undefined) p.offset = String(q.offset);
  return p;
}

/**
 * The Workspace's notifications: list channels, recipients, templates and
 * delivery history, and send through any configured notification channel
 * (email, msgraph, telegram, whatsapp, teams, slack, webhook, onboard_display).
 *
 * Reading needs the notifications feature; sending needs it at read-write.
 * A hosted app acts as its signed-in user. Channel and rule configuration stays
 * in MACHHUB.
 */
export class Notifications {
  private httpService: HTTPService;

  constructor(httpService: HTTPService) {
    this.httpService = httpService;
  }

  /**
   * Sends a notification through any enabled channel in this Workspace.
   * Synchronous by default; pass `async: true` to queue in the outbox with
   * automatic retries.
   */
  async send(request: SendNotificationRequest): Promise<SendNotificationResult> {
    const channel = refString(request.channel).trim();
    if (!channel) throw new Error("channel is required.");
    if (!request.body || !request.body.trim()) throw new Error("body is required.");

    const payload: Record<string, unknown> = {
      channel,
      body: request.body,
    };
    if (request.subject !== undefined) payload.subject = request.subject;
    if (request.recipients?.length) {
      payload.recipients = request.recipients.map(refString);
    }
    if (request.format !== undefined) payload.format = request.format;
    if (request.priority !== undefined) payload.priority = request.priority;
    if (request.eventType !== undefined) payload.eventType = request.eventType;
    if (request.async !== undefined) payload.async = request.async;

    const res = await this.httpService.request.withJSON(payload).post<SendNotificationResult>("notifications/send");
    return { ...res, deliveries: res?.deliveries ?? [] };
  }

  /** Lists configured notification channels in this Workspace (secrets omitted). */
  async channels(): Promise<NotificationChannel[]> {
    const res = await this.httpService.request.get<NotificationChannel[]>("notifications/channels");
    return res ?? [];
  }

  /** Lists saved notification recipients in this Workspace. */
  async recipients(): Promise<NotificationRecipient[]> {
    const res = await this.httpService.request.get<NotificationRecipient[]>("notifications/recipients");
    return res ?? [];
  }

  /** Lists notification templates (custom and built-in) in this Workspace. */
  async templates(): Promise<NotificationTemplate[]> {
    const res = await this.httpService.request.get<NotificationTemplate[]>("notifications/templates");
    return res ?? [];
  }

  /** Queries notification delivery history, newest first. */
  async deliveries(query: NotificationDeliveryQuery = {}): Promise<NotificationDeliveryPage> {
    const res = await this.httpService.request.get<NotificationDeliveryPage>(
      "notifications/deliveries",
      deliveryParams(query)
    );
    return { items: res?.items ?? [], total: res?.total ?? 0 };
  }
}
