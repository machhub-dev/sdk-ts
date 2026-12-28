import mqtt from 'mqtt';
import type { TagMessageMeta, TagQuality } from '../types/tag.models.js';

// How long end() waits for values already published to reach the broker.
const DRAIN_MS = 5000;

interface SubscribedTopic {
    topic: string;
    handler: (message: unknown, topic?: string, meta?: TagMessageMeta) => void;
}

export class MQTTService {
    /** The broker and key this service connects with. */
    public readonly url: string;
    public readonly developerKey?: string;
    private _client?: mqtt.MqttClient;
    private ended = false;
    private publishing = 0;
    private drained?: () => void;
    private subscribedTopics: SubscribedTopic[] = [];
    private connectionListeners = new Set<(connected: boolean) => void>();
    private _connected = false;

    /** One per SDK instance. It connects on first use, not here. */
    constructor(url: string = "ws://localhost:180", developerKey?: string) {
        this.url = url;
        this.developerKey = developerKey;
    }

    public get client(): mqtt.MqttClient {
        if (!this._client) {
            if (this.ended) throw new Error("The live-data connection is closed. Call `Initialize` to open it again.");
            this.client = mqtt.connect(this.url, {
                protocolVersion: 5 as const,
                ...(this.developerKey && {
                    username: "mch_developer_key",
                    password: this.developerKey,
                })
            });
        }
        return this._client!;
    }

    public set client(client: mqtt.MqttClient) {
        this._client = client;
        this.attachMessageListener(client);
    }

    /** Ends the connection for good, once what was published has been sent. */
    public end(): void {
        this.ended = true;
        this.subscribedTopics = [];
        const client = this._client;
        this._client = undefined;
        this.setConnected(false);
        if (!client) return;
        // Not connected: there is no goodbye to wait for.
        const finish = () => { client.end(!client.connected); };
        if (this.publishing === 0) return finish();
        const timer = setTimeout(finish, DRAIN_MS);
        this.drained = () => {
            clearTimeout(timer);
            finish();
        };
    }

    // Asking for the connection's state opens it, or it would never be up.
    private open(): void {
        if (this.ended) return;
        try {
            void this.client;
        } catch (error) {
            console.error("MQTT connection failed:", error);
        }
    }

    // addTopicHandler Adds a topic and handler to the subscribed list
    public addTopicHandler(topic: string, handler: (message: unknown, topic?: string, meta?: TagMessageMeta) => void): void {
        try {
            // Check if already subscribed to this topic
            const existingSubscription = this.subscribedTopics.find(sub => sub.topic === topic);

            if (existingSubscription) {
                // If already subscribed, unsubscribe first to get retained message again
                this.removeTopicHandler(topic);
            }

            this.subscribedTopics.push({ topic, handler });
            if (topic == "") return;
            // console.log("New Subscription Handler:", topic);
            this.client.subscribe(topic, { qos: 2 }, (err?: unknown) => {
                if (err) {
                    console.error(`Failed to subscribe to topic ${topic}:`, err);
                }
            });
        } catch (e) {
            console.error(`Failed to subscribe to topic ${topic}:`, e);
        }
    }

    // removeTopicHandler removes a specific topic handler and unsubscribes from the topic
    public removeTopicHandler(topic: string): void {
        try {
            // Remove all handlers for this topic
            this.subscribedTopics = this.subscribedTopics.filter(sub => sub.topic !== topic);

            // Unsubscribe from the MQTT topic
            if (topic && topic !== "" && this._client) {
                this._client.unsubscribe(topic, (err?: unknown) => {
                    if (err) {
                        console.error(`Failed to unsubscribe from topic ${topic}:`, err);
                    }
                });
            }
        } catch (e) {
            console.error(`Failed to unsubscribe from topic ${topic}:`, e);
        }
    }

    // clearTopics clears all the topics subscribed to
    public clearTopics(): void {
        this.subscribedTopics = [];
    }

    // Publishes a message to a specific topic
    public publish(topic: string, message: unknown, retain: boolean = true): boolean {
        try {

            const payload = typeof message === 'object' && message !== null
                ? JSON.stringify(message)
                : String(message);
            // console.log("Publishing to", topic, "with payload:", payload);

            const client = this.client;
            this.publishing++;
            client.publish(topic, payload, {
                qos: 2,
                retain,
                properties: {
                    contentType: "json",
                },
            }, (err?: Error) => {
                if (--this.publishing === 0) this.drained?.();
                if (err) {
                    console.error(`Failed to publish message to ${topic}:`, err);
                }
            });
        } catch (e) {
            console.error(`Failed to publish to topic ${topic}:`, e);
            throw e;
        }
        return true;
    }

    /** Whether the broker connection is up now. */
    public get connected(): boolean {
        this.open();
        return this._connected;
    }

    /**
     * Calls `listener` with the connection state now and on every change.
     * Returns a function that removes it.
     */
    public onConnectionChange(listener: (connected: boolean) => void): () => void {
        this.open();
        this.connectionListeners.add(listener);
        listener(this._connected);
        return () => {
            this.connectionListeners.delete(listener);
        };
    }

    private setConnected(connected: boolean): void {
        if (connected === this._connected) return;
        this._connected = connected;
        for (const listener of this.connectionListeners) {
            try {
                listener(connected);
            } catch (error) {
                console.error("MQTT connection listener failed:", error);
            }
        }
    }

    private attachMessageListener(client: mqtt.MqttClient): void {
        client.on('connect', () => this.setConnected(true));
        client.on('close', () => this.setConnected(false));
        client.on('offline', () => this.setConnected(false));

        client.on('error', (error: Error) => {
            console.error("MQTT connection error:", error);
        });

        client.on('message', (topic: string, message: Buffer, packet?: mqtt.IPublishPacket) => {
            for (const subscribedTopic of this.subscribedTopics) {
                if (this.matchesTopic(subscribedTopic.topic, topic)) {
                    // A throw here would stop every later message, or end a Node process.
                    try {
                        const result: unknown = subscribedTopic.handler(this.parseMessage(message, topic), topic, messageMeta(packet));
                        if (result instanceof Promise) result.catch((error) => console.error(`The callback for ${topic} failed:`, error));
                    } catch (error) {
                        console.error(`The callback for ${topic} failed:`, error);
                    }
                    break;
                }
            }
        });
    }

    // Matches MQTT topic patterns with wildcards (+ for single level, # for multi-level)
    private matchesTopic(pattern: string, topic: string): boolean {
        // Handle exact match first for performance
        if (pattern === topic) {
            return true;
        }

        const patternParts = pattern.split('/');
        const topicParts = topic.split('/');

        let i = 0;
        let j = 0;

        while (i < patternParts.length && j < topicParts.length) {
            const patternPart = patternParts[i];

            if (patternPart === '#') {
                // Multi-level wildcard matches everything from this point
                return true;
            } else if (patternPart === '+') {
                // Single-level wildcard matches any single level
                i++;
                j++;
            } else if (patternPart === topicParts[j]) {
                // Exact match
                i++;
                j++;
            } else {
                // No match
                return false;
            }
        }

        // Check if we've consumed both pattern and topic completely
        return i === patternParts.length && j === topicParts.length;
    }

    private parseMessage(message: Buffer, topic: string): unknown {
        try {
            return JSON.parse(message.toString());
        } catch {
            // Plain string payloads (e.g. UNS string tags) are not JSON; return them as-is.
            return message.toString();
        }
    }
}

const QUALITIES: readonly string[] = ["good", "uncertain", "bad"];

function firstProp(value: string | string[] | undefined): string | undefined {
    return Array.isArray(value) ? value[0] : value;
}

/** Reads the quality MACHHUB sends as MQTT 5 user properties (see TagMessageMeta). */
export function messageMeta(packet?: mqtt.IPublishPacket): TagMessageMeta {
    const meta: TagMessageMeta = { retained: packet?.retain === true };
    const props = packet?.properties?.userProperties as Record<string, string | string[]> | undefined;
    if (!props) return meta;
    const q = firstProp(props["mh-q"]);
    if (q && QUALITIES.includes(q)) meta.quality = q as TagQuality;
    const ts = firstProp(props["mh-src-ts"]);
    if (ts) meta.sourceTime = ts;
    const status = Number(firstProp(props["mh-status"]));
    if (Number.isFinite(status) && status !== 0) meta.status = status;
    return meta;
}
