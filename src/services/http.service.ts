import { unescapeRecordIDPart } from "../types/recordID.models.js";
import { jwtDecode } from "jwt-decode";
import { CLIENT_HEADER_NAME, CLIENT_HEADER_VALUE } from "../version.js";
// Where the signed-in identity's bearer token is kept. `applicationID` is the
// bare id or the "domains:" form.
export function tokenStorageKey(applicationID: string): string {
    const rawAppID = unescapeRecordIDPart((applicationID ?? "").replace("domains:", ""));
    return rawAppID ? `x-machhub-auth-tkn-${rawAppID}` : `x-machhub-auth-tkn`;
}

// Where an app user's session ({collection, record, expires}) is kept, beside
// the token.
export function appUserStorageKey(applicationID: string): string {
    return `${tokenStorageKey(applicationID)}-app-user`;
}

/**
 * Who a token stands for, so a fresh token of the same person is told from
 * another person's. "" when there is no token; a token that is not a readable
 * JWT stands only for itself.
 */
export function identityOf(token: string | null): string {
    if (!token) return "";
    try {
        const { id, sub, username, col, dom } = jwtDecode<Record<string, unknown>>(token);
        if (id || sub || username) return JSON.stringify([id, sub, username, col, dom]);
    } catch {
        // Not a JWT.
    }
    return token;
}

/**
 * An id or name as one segment of a request path. ":" and the other characters
 * a path may hold stay as they are, because some routes read the id undecoded.
 * withQuery refuses "." and "..", which no encoding covers.
 */
export function pathSegment(value: string): string {
    return encodeURIComponent(value).replace(/%(3A|40|24|26|2B|2C|3B|3D)/g, (c) => decodeURIComponent(c));
}

// The page's localStorage, or null outside a browser. Newer Node.js versions have
// a localStorage too, but there it is one store for the whole process, so on a
// server it would mix up the people being served.
function pageStorage(): Storage | null {
    const isNode = typeof process !== 'undefined' && !!process.versions?.node;
    if (isNode && typeof window === 'undefined') return null;
    if (typeof localStorage === 'undefined' || typeof localStorage.getItem !== 'function') return null;
    return localStorage;
}

/**
 * Where one SDK instance keeps its signed-in identity: localStorage in a
 * browser, its own memory elsewhere. The memory is never shared between
 * instances, so a server can hold one SDK per signed-in person.
 */
export class TokenStore {
    private memory: Map<string, string> = new Map();
    private listeners = new Set<() => void>();

    /** Calls `listener` after this instance signs in or out. Returns a function that stops it. */
    public onChange(listener: () => void): () => void {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    }

    public get(key: string): string | null {
        const page = pageStorage();
        return page ? page.getItem(key) : this.memory.get(key) ?? null;
    }

    public set(key: string, value: string): void {
        const page = pageStorage();
        if (page) page.setItem(key, value);
        else this.memory.set(key, value);
        for (const listener of this.listeners) listener();
    }

    public remove(key: string): void {
        const page = pageStorage();
        if (page) page.removeItem(key);
        else this.memory.delete(key);
        for (const listener of this.listeners) listener();
    }
}

export class HTTPException extends Error {
    public status: number
    public statusText: string
    public body: string

    constructor(status: number, statusText: string, body: string) {
        super();
        this.status = status;
        this.statusText = statusText;
        this.body = body;
    }

    public get message(): string {
        return `(EXCEPTION) ${this.statusText} - ${this.body}`
    }
}

export class HTTPService {
    private url: URL;
    private applicationID: string;
    private developerKey?: string;
    private runtimeID?: string;
    private keyOnly: boolean;
    /** The signed-in identity of this service. Auth and CollectionAuth write it. */
    public readonly tokens: TokenStore;

    /**
     * @param keyOnly Send the key alone, never a signed-in token. For a server
     * that answers many people at once.
     * @param tokens Pass the store of an earlier service to keep its sign-in.
     */
    constructor(url: string, prefix: string, applicationID: string, developerKey?: string, runtimeID?: string, keyOnly = false, tokens: TokenStore = new TokenStore()) {
        if (prefix == null) prefix = "";
        this.url = new URL(prefix, url);
        this.applicationID = "domains:" + applicationID
        this.developerKey = developerKey
        this.runtimeID = runtimeID
        this.keyOnly = keyOnly
        this.tokens = tokens
    }

    /** Storage key of the bearer token this service attaches to requests. */
    public get tokenStorageKey(): string {
        return tokenStorageKey(this.applicationID);
    }

    /** Storage key of the app-user session kept beside the token. */
    public get appUserStorageKey(): string {
        return appUserStorageKey(this.applicationID);
    }

    /** The address of a path on this service, as a client outside the app uses it. */
    public urlOf(path: string): string {
        return `${this.url.origin}/${this.url.pathname.replace(/(^\/+|\/+$)/g, "")}/${path}`;
    }

    public get request(): RequestParameters {
        return new RequestParameters(this.url, this.applicationID, this.developerKey, this.runtimeID, undefined, this.keyOnly ? undefined : this.tokens);
    }
}

class RequestParameters {
    private base: URL;
    private applicationID: string;
    private developerKey?: string;
    private runtimeID?: string;
    private tokens?: TokenStore;
    public query?: Record<string, string>;
    public init?: RequestInit;
    public headers?: Record<string, string>;

    constructor(base: URL, applicationID: string, developerKey?: string, runtimeID?: string, query?: Record<string, string>, tokens?: TokenStore) {
        this.base = base;
        this.applicationID = applicationID;
        this.developerKey = developerKey;
        this.runtimeID = runtimeID;
        this.query = query;
        this.tokens = tokens;
        this.withDomain(); // Ensure withDomain() is called by default
        this.withAccessToken(); // Ensure withAccessToken() is called by default
        this.withDeveloperKey(); // Ensure withDeveloperKey() is called by default
        this.withRuntimeID(); // Ensure withRuntimeID() is called by default
        this.withClient(); // Identify SDK name and version
    }

    private withQuery(path: string, query?: Record<string, string>): URL {
        // new URL() would resolve these and send the request to another route.
        if (path.split("/").some((part) => /^(\.|%2e){1,2}$/i.test(part))) {
            throw new Error('An id or name cannot be "." or "..".');
        }
        const newPath = "/" + [this.base.pathname, path].map(pathPart => pathPart.replace(/(^\/|\/$)/g, "")).join("/");
        const newURL = new URL(newPath, this.base);

        for (const key in query) {
            newURL.searchParams.append(key, query[key]);
        }
        return newURL;
    }

    private parseInit(method?: string): RequestInit | undefined {
        if (method == null && this.headers == null) return;

        let tempInit = Object.assign({}, this.init);

        if (tempInit == null) {
            tempInit = {} as RequestInit;
        }

        if (method != null && tempInit != null) tempInit.method = method;

        if (this.headers != null && tempInit != null) {
            tempInit.headers = Object.assign({}, this.headers);
        }

        return tempInit;
    }

    public withBody(body: BodyInit): RequestParameters {
        if (this.init == null) {
            this.init = {} as RequestInit;
        }
        this.init.body = body;
        return this;
    }

    public includeCredentials(): RequestParameters {
        if (this.init == null) {
            this.init = {} as RequestInit;
        }
        this.init.credentials = "include";
        return this;
    }

    public includeSameOriginCredentials(): RequestParameters {
        if (this.init == null) {
            this.init = {} as RequestInit;
        }
        this.init.credentials = "same-origin";
        return this;
    }

    public keepAlive(): RequestParameters {
        if (this.init == null) {
            this.init = {} as RequestInit;
        }
        this.init.keepalive = true;
        return this;
    }

    public followRedirect(): RequestParameters {
        if (this.init == null) {
            this.init = {} as RequestInit;
        }
        this.init.redirect = "follow";
        return this;
    }

    public errorOnRedirect(): RequestParameters {
        if (this.init == null) {
            this.init = {} as RequestInit;
        }
        this.init.redirect = "error";
        return this;
    }

    public setHeader(key: string, value: string): RequestParameters {
        if (this.headers == null) {
            this.headers = {};
        }
        this.headers[key] = value;
        return this;
    }

    public setBearerToken(token: string): RequestParameters {
        this.setHeader("Authorization", `Bearer ${token}`);
        return this;
    }

    public withAccessToken(): RequestParameters {
        const tkn = this.tokens?.get(tokenStorageKey(this.applicationID));
        if (tkn) this.setHeader("Authorization", `Bearer ${tkn}`);
        return this;
    }

    public withRuntimeID(): RequestParameters {
        if (!this.runtimeID || !this.runtimeID.trim()) return this;
        this.setHeader("X-Machhub-Runtime-Id", this.runtimeID);
        return this;
    }

    public withDomain(): RequestParameters {
        this.setHeader("Domain", this.applicationID);
        return this;
    }

    public withDeveloperKey(): RequestParameters {
        if (!this.developerKey) return this;
        this.setHeader("X-Machhub-Api-Key", this.developerKey);
        return this;
    }

    public withClient(): RequestParameters {
        this.setHeader(CLIENT_HEADER_NAME, CLIENT_HEADER_VALUE);
        return this;
    }


    public withContentType(mime: string): RequestParameters {
        this.setHeader("Content-Type", mime);
        return this;
    }

    public withJSON(body: Record<string, unknown>): RequestParameters {
        const bd = JSON.stringify(body);
        return this.withBody(bd).withContentType("application/json");
    }

    public async get<ReturnType>(path: string, query?: Record<string, string>): Promise<ReturnType> {
        const response = await fetch(this.withQuery(path, query), this.parseInit());

        if (!response.ok) {
            throw new HTTPException(
                response.status,
                response.statusText,
                await response.text(),
            );
        }
        return response.json() as ReturnType;
    }

    public async post<ReturnType>(path: string, query?: Record<string, string>, body?: FormData | Record<string, string>): Promise<ReturnType> {
        const init: RequestInit = this.parseInit("POST") || {};

        if (body) {
            if (body instanceof FormData) {
                init.body = body;
                // Remove Content-Type header if it exists, let browser set it for FormData
                if (init.headers && typeof init.headers === 'object') {
                    const headers = init.headers as Record<string, string>;
                    delete headers['Content-Type'];
                    delete headers['content-type'];
                }
            } else {
                init.body = JSON.stringify(body);
                init.headers = {
                    ...init.headers,
                    'Content-Type': 'application/json'
                };
            }
        }

        const response = await fetch(this.withQuery(path, query), init);

        if (!response.ok) {
            throw new HTTPException(
                response.status,
                response.statusText,
                await response.text(),
            );
        }
        return response.json() as ReturnType;
    }


    public async postAsBlob(path: string, query?: Record<string, string>): Promise<Blob> {
        const init: RequestInit = this.parseInit("POST") || {};

        const response = await fetch(this.withQuery(path, query), init);

        if (!response.ok) {
            throw new HTTPException(
                response.status,
                response.statusText,
                await response.text(),
            );
        }
        return response.blob();
    }


    public async put<ReturnType>(path: string, query?: Record<string, string>): Promise<ReturnType> {
        const response = await fetch(this.withQuery(path, query), this.parseInit("PUT"));

        if (!response.ok) {
            throw new HTTPException(
                response.status,
                response.statusText,
                await response.text(),
            );
        }
        return response.json() as ReturnType;
    }

    public async delete<ReturnType>(path: string, query?: Record<string, string>): Promise<ReturnType> {
        const response = await fetch(this.withQuery(path, query), this.parseInit("DELETE"));

        if (!response.ok) {
            throw new HTTPException(
                response.status,
                response.statusText,
                await response.text(),
            );
        }
        return response.json() as ReturnType;
    }

    public async patch<ReturnType>(path: string, query?: Record<string, string>): Promise<ReturnType> {
        const response = await fetch(this.withQuery(path, query), this.parseInit("PATCH"));

        if (!response.ok) {
            throw new HTTPException(
                response.status,
                response.statusText,
                await response.text(),
            );
        }

        const contentType = response.headers.get('content-type');
        if (contentType && contentType.includes('application/json')) {
            return response.json() as ReturnType;
        } else {
            return response.blob() as unknown as ReturnType;
        }
    }
}