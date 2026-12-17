import { unescapeRecordIDPart } from "../types/recordID.models.js";
import { CLIENT_HEADER_NAME, CLIENT_HEADER_VALUE } from "../version.js";
// User tokens kept in memory where localStorage does not exist (Node.js).
// Auth writes here, withAccessToken reads here.
export const memoryTokens: Map<string, string> = new Map();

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

// Token and session storage: localStorage in a browser, memoryTokens elsewhere.
export const tokenStorage = {
    get(key: string): string | null {
        if (typeof localStorage !== 'undefined' && typeof localStorage.getItem === 'function') return localStorage.getItem(key);
        return memoryTokens.get(key) ?? null;
    },
    set(key: string, value: string): void {
        if (typeof localStorage !== 'undefined' && typeof localStorage.setItem === 'function') { localStorage.setItem(key, value); return; }
        memoryTokens.set(key, value);
    },
    remove(key: string): void {
        if (typeof localStorage !== 'undefined' && typeof localStorage.removeItem === 'function') { localStorage.removeItem(key); return; }
        memoryTokens.delete(key);
    },
};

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

    /**
     * @param keyOnly Send the key alone, never the signed-in token this process
     * holds. For a server that answers many people at once.
     */
    constructor(url: string, prefix: string, applicationID: string, developerKey?: string, runtimeID?: string, keyOnly = false) {
        if (prefix == null) prefix = "";
        this.url = new URL(prefix, url);
        this.applicationID = "domains:" + applicationID
        this.developerKey = developerKey
        this.runtimeID = runtimeID
        this.keyOnly = keyOnly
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
        return new RequestParameters(this.url, this.applicationID, this.developerKey, this.runtimeID, undefined, this.keyOnly);
    }
}

class RequestParameters {
    private base: URL;
    private applicationID: string;
    private developerKey?: string;
    private runtimeID?: string;
    public query?: Record<string, string>;
    public init?: RequestInit;
    public headers?: Record<string, string>;

    constructor(base: URL, applicationID: string, developerKey?: string, runtimeID?: string, query?: Record<string, string>, keyOnly = false) {
        this.base = base;
        this.applicationID = applicationID;
        this.developerKey = developerKey;
        this.runtimeID = runtimeID;
        this.query = query;
        this.withDomain(); // Ensure withDomain() is called by default
        if (!keyOnly) this.withAccessToken(); // Ensure withAccessToken() is called by default
        this.withDeveloperKey(); // Ensure withDeveloperKey() is called by default
        this.withRuntimeID(); // Ensure withRuntimeID() is called by default
        this.withClient(); // Identify SDK name and version
    }

    private withQuery(path: string, query?: Record<string, string>): URL {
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
        const storageKey = tokenStorageKey(this.applicationID);
        const hasStorage = typeof localStorage !== 'undefined' && typeof localStorage.getItem === 'function';
        const tkn = hasStorage ? localStorage.getItem(storageKey) : memoryTokens.get(storageKey);
        if (tkn) this.setHeader("Authorization", `Bearer ${tkn}`);
        return this;
    }

    public withRuntimeID(): RequestParameters {
        this.setHeader("X-Machhub-Runtime-Id", this.runtimeID ?? "");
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