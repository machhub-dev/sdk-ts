import { RecordID } from "./recordID.models.js";

export type NotificationFormat = "text" | "markdown" | "html" | "json";

/** Low, medium, high or critical, as alarms use. */
export type NotificationPriority = "critical" | "high" | "medium" | "low";

export type NotificationDeliveryStatus =
  | "pending"
  | "sending"
  | "sent"
  | "retrying"
  | "failed"
  | "suppressed"
  | "cancelled";

export type NotificationChannelType =
  | "email"
  | "msgraph"
  | "telegram"
  | "whatsapp"
  | "teams"
  | "slack"
  | "webhook"
  | "onboard_display"
  | (string & {});

export interface NotificationChannel {
  id?: RecordID | string;
  domainID?: RecordID | string;
  name: string;
  description?: string;
  type: NotificationChannelType;
  enabled?: boolean;
  settings?: Record<string, string>;
  secretsSet?: Record<string, boolean>;
  rateLimitPerMinute?: number;
  status?: string;
  statusMessage?: string;
  lastTestedAt?: string;
  lastSuccessAt?: string;
  lastFailureAt?: string;
  createdDt?: string;
  updatedDt?: string;
}

export interface NotificationRecipient {
  id?: RecordID | string;
  domainID?: RecordID | string;
  name: string;
  description?: string;
  enabled?: boolean;
  addresses?: Record<string, string>;
  createdDt?: string;
  updatedDt?: string;
}

export interface NotificationTemplateVariant {
  channelType: string;
  subject?: string;
  body: string;
  format: NotificationFormat;
}

export interface NotificationTemplate {
  id?: RecordID | string;
  domainID?: RecordID | string;
  key?: string;
  name: string;
  description?: string;
  source: string;
  subject?: string;
  body: string;
  format: NotificationFormat;
  variants?: NotificationTemplateVariant[];
  builtIn?: boolean;
  createdDt?: string;
  updatedDt?: string;
}

export interface NotificationAttempt {
  at: string;
  durationMs: number;
  ok: boolean;
  statusCode?: number;
  error?: string;
  permanent?: boolean;
}

export interface NotificationDelivery {
  id?: RecordID | string;
  domainID?: RecordID | string;
  ruleID?: RecordID | string;
  ruleName?: string;
  channelID?: RecordID | string;
  channelName?: string;
  channelType?: string;
  recipientID?: RecordID | string;
  recipientName?: string;
  address?: string;
  templateID?: string;
  source: string;
  eventType?: string;
  eventKey?: string;
  eventSummary?: string;
  priority?: string;
  test?: boolean;
  subject?: string;
  body?: string;
  format?: string;
  status: NotificationDeliveryStatus;
  statusReason?: string;
  attempts: number;
  maxAttempts: number;
  nextAttemptAt?: string;
  attemptLog?: NotificationAttempt[];
  providerRef?: string;
  createdAt?: string;
  updatedAt?: string;
  sentAt?: string;
}

export interface NotificationDeliveryQuery {
  start?: Date;
  end?: Date;
  statuses?: NotificationDeliveryStatus[];
  ruleID?: string | RecordID;
  channelID?: string | RecordID;
  eventKey?: string;
  search?: string;
  limit?: number;
  offset?: number;
}

export interface NotificationDeliveryPage {
  items: NotificationDelivery[];
  total: number;
}

export interface SendNotificationRequest {
  /** Channel record ID ("notification_channels:<id>") or exact channel name. */
  channel: string | RecordID;
  /** Message body. */
  body: string;
  /** Optional subject line (used by email, msgraph, teams, slack, webhook). */
  subject?: string;
  /**
   * Recipient references ("notification_recipients:<id>", "users:<id>",
   * "groups:<id>") and/or raw addresses (email, Telegram chat ID, WhatsApp phone).
   * Not needed for self-addressed channels (teams, slack, webhook, onboard_display).
   */
  recipients?: Array<string | RecordID>;
  /**
   * Message format. Left out, the body is sent as plain text, or in the
   * channel's own format when it is written in it (HTML tags, a JSON object).
   */
  format?: NotificationFormat;
  /** Optional priority. */
  priority?: NotificationPriority;
  /** Optional event type label recorded in delivery history. */
  eventType?: string;
  /** When true, queue in the outbox with automatic retries instead of sending now. */
  async?: boolean;
}

export interface SendNotificationDelivery {
  deliveryID: string;
  recipientName?: string;
  address?: string;
  status: string;
  error?: string;
  providerRef?: string;
}

export interface SendNotificationResult {
  status: "sent" | "partial" | "failed" | "queued";
  channelID: string;
  channelName: string;
  channelType: string;
  deliveries: SendNotificationDelivery[];
  skipped?: string[];
}
