/** The parts of window.location the SDK reads to find the server. */
export interface PageLocation {
  hostname: string;
  host: string;
  protocol: string;
}

/** What the app's /_cfg answers about how it is hosted. */
export interface HostingConfig {
  port: string;
  hostingMode?: 'port' | 'path';
  pathHosted?: string;
}

/**
 * The HTTP and MQTT (WebSocket) base URLs for an app, from where it is hosted
 * and the page it runs in; `page` is undefined outside a browser.
 *
 * Each URL carries at most one port, and only the one the page itself was
 * reached on:
 * - port hosting, dev server (port 61888) or no page: hostname:port.
 * - port hosting behind a proxy: the page's host, which leaves out the
 *   internal port.
 * - path hosting: the page's host, so a non-default port (localhost:8080,
 *   [::1]:8080) survives and a default one stays out, then the path.
 */
export function hostingUrls(cfg: HostingConfig, page?: PageLocation): { httpUrl: string; mqttUrl: string } {
  const hostname = page ? page.hostname : 'localhost';
  const secured = page ? page.protocol === 'https:' : false;

  let host = hostname;
  if (cfg.hostingMode === 'port' || !cfg.hostingMode) {
    host = page && cfg.port !== '61888' ? page.host : `${hostname}:${cfg.port}`;
  } else if (cfg.hostingMode === 'path') {
    host = (page ? page.host : hostname) + (cfg.pathHosted ?? '');
  }

  const httpHost = cfg.hostingMode === 'path' ? `${host}/` : host;
  return {
    httpUrl: `${secured ? 'https' : 'http'}://${httpHost}`,
    mqttUrl: `${secured ? 'wss' : 'ws'}://${host}/mqtt`,
  };
}
