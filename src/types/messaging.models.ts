import { RecordID } from "./recordID.models.js";

export type MessagingProvider =
  | "whatsapp"
  | "instagram"
  | "messenger"
  | "tiktok"
  | "telegram"
  | "web";

export type MessagingChannelMode = "live" | "simulator";

export type MessagingFieldType =
  | "text"
  | "password"
  | "number"
  | "select"
  | "switch"
  | "textarea"
  | "url"
  | "email"
  | (string & {});

export interface MessagingFieldSpec {
  key: string;
  label: string;
  type: MessagingFieldType;
  required?: boolean;
  secret?: boolean;
  placeholder?: string;
  help?: string;
  description?: string;
  default?: string;
  options?: Array<{ value: string; label: string }>;
  showWhen?: { key: string; values: string[] };
  advanced?: boolean;
}

export interface MessagingProviderDescriptor {
  provider?: MessagingProvider | (string & {});
  type?: string;
  label: string;
  description?: string;
  icon?: string;
  fields?: MessagingFieldSpec[];
  configFields?: MessagingFieldSpec[];
  secretFields?: MessagingFieldSpec[];
  supportsTemplates?: boolean;
  supportsWebhook?: boolean;
  supportsSimulator?: boolean;
  setupHint?: string;
}

export type MessagingChannelStatus =
  | "connected"
  | "active"
  | "ok"
  | "pending"
  | "unverified"
  | "failed"
  | "error"
  | "disabled"
  | (string & {});

export interface MessagingChannel {
  id?: RecordID | string;
  domainId?: RecordID | string;
  domainID?: RecordID | string;
  name: string;
  description?: string;
  provider: MessagingProvider | (string & {});
  type?: string;
  enabled?: boolean;
  mode?: MessagingChannelMode;
  simulated?: boolean;
  config?: Record<string, unknown>;
  settings?: Record<string, unknown>;
  secretsSet?: Record<string, boolean>;
  verifyToken?: string;
  webhookPath?: string;
  webhookUrl?: string;
  lastStatus?: string;
  lastError?: string;
  lastActivityAt?: string | null;
  status?: MessagingChannelStatus;
  statusMessage?: string;
  verified?: boolean;
  lastVerifiedAt?: string;
  lastEventAt?: string;
  createdAt?: string;
  updatedAt?: string;
  createdDt?: string;
  updatedDt?: string;
}

export interface CreateMessagingChannelInput {
  name: string;
  description?: string;
  provider: MessagingProvider | (string & {});
  enabled?: boolean;
  mode?: MessagingChannelMode;
  config?: Record<string, unknown>;
  secrets?: Record<string, string>;
  verifyToken?: string;
}

export interface UpdateMessagingChannelInput {
  name?: string;
  description?: string;
  provider?: MessagingProvider | (string & {});
  enabled?: boolean;
  mode?: MessagingChannelMode;
  config?: Record<string, unknown>;
  secrets?: Record<string, string>;
  clearSecrets?: string[];
  verifyToken?: string;
}

export type MessagingEventDirection = "inbound" | "outbound";

export type MessagingEventKind =
  | "message"
  | "status"
  | "referral"
  | "opt_out"
  | "echo"
  | (string & {});

export type MessagingEventStatus =
  | "received"
  | "queued"
  | "sent"
  | "delivered"
  | "read"
  | "failed"
  | (string & {});

export interface MessagingEvent {
  id?: RecordID | string;
  domainId?: RecordID | string;
  domainID?: RecordID | string;
  channelId?: string;
  channelID?: string;
  channelName?: string;
  provider: MessagingProvider | (string & {});
  direction: MessagingEventDirection;
  kind?: MessagingEventKind;
  externalId?: string;
  externalContactId?: string;
  contactName?: string;
  contactPhone?: string;
  contactAddress?: string;
  sender?: string;
  recipient?: string;
  body?: string;
  text?: string;
  mediaUrl?: string;
  mediaMime?: string;
  templateName?: string;
  status: MessagingEventStatus;
  error?: string;
  metadata?: Record<string, unknown>;
  simulated?: boolean;
  timestamp?: string;
  createdAt?: string;
  createdDt?: string;
}

export interface MessagingEventsFilter {
  channelId?: string | RecordID;
  provider?: MessagingProvider | (string & {});
  direction?: MessagingEventDirection;
  status?: MessagingEventStatus;
  search?: string;
  since?: Date | string;
  limit?: number;
  offset?: number;
}

export interface SimulateInboundInput {
  externalContactId?: string;
  senderName?: string;
  senderPhone?: string;
  senderAddress?: string;
  contactName?: string;
  contactPhone?: string;
  kind?: MessagingEventKind;
  body: string;
  mediaUrl?: string;
  mediaMime?: string;
  metadata?: Record<string, unknown>;
}

export type MessagingTemplateCategory =
  | "MARKETING"
  | "UTILITY"
  | "AUTHENTICATION"
  | (string & {});

export type MessagingTemplateStatus =
  | "APPROVED"
  | "PENDING"
  | "REJECTED"
  | (string & {});

export interface MessagingTemplateButton {
  type: string;
  text: string;
  url?: string;
  phoneNumber?: string;
}

export interface MessagingTemplate {
  id?: RecordID | string;
  domainId?: RecordID | string;
  domainID?: RecordID | string;
  channelId?: string;
  channelID?: string;
  provider?: MessagingProvider | (string & {});
  name: string;
  language?: string;
  category?: MessagingTemplateCategory;
  status?: MessagingTemplateStatus;
  headerType?: string;
  headerText?: string;
  header?: string;
  body: string;
  footer?: string;
  variables?: string[];
  buttons?: MessagingTemplateButton[];
  externalId?: string;
  synced?: boolean;
  syncedAt?: string | null;
  createdDt?: string;
  updatedAt?: string;
  updatedDt?: string;
}

export interface CreateMessagingTemplateInput {
  channelId?: string | RecordID;
  provider?: MessagingProvider | (string & {});
  name: string;
  language?: string;
  category?: MessagingTemplateCategory;
  status?: MessagingTemplateStatus;
  headerType?: string;
  headerText?: string;
  body: string;
  footer?: string;
  variables?: string[];
  buttons?: MessagingTemplateButton[];
}

export interface MessagingSendInput {
  channelId: string | RecordID;
  to: string;
  recipientName?: string;
  body?: string;
  mediaUrl?: string;
  mediaMime?: string;
  templateName?: string;
  templateLanguage?: string;
  variables?: Record<string, string> | string[];
  metadata?: Record<string, unknown>;
  simulated?: boolean;
}

export interface MessagingSendResult {
  success?: boolean;
  status: string;
  message?: string;
  event?: MessagingEvent;
  eventId?: string;
  externalId?: string;
  channelId?: string;
  provider?: MessagingProvider | (string & {});
  simulated?: boolean;
  error?: string;
}

export interface MessagingVerifyResult {
  success: boolean;
  verified?: boolean;
  status?: string;
  message?: string;
  error?: string;
  channel?: MessagingChannel;
}

export interface MessagingOverview {
  channelsTotal?: number;
  channelsEnabled?: number;
  channelsFailing?: number;
  connectedChannels?: number;
  totalChannels?: number;
  inbound24h: number;
  outbound24h: number;
  failed24h: number;
  templatesCount?: number;
  simulated24h?: number;
}
