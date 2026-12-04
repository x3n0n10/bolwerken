import { basicAuth, sendWithRetry } from '../http/fetch.ts';

// WooCommerce REST API v3, https://woocommerce.github.io/woocommerce-rest-api-docs/ (GET only).
// Every Woo failure, client or mapping: `status` is what our API answers with.
export class WooError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

type Opts = {
  url: string; key: string; secret: string;
  fetch?: typeof fetch; sleep?: (ms: number) => Promise<void>;
  log?: (line: string) => void; // set = debug: log every request
};

export class WooClient {
  #base: string;
  #auth: string;
  #fetch: typeof fetch;
  #sleep?: (ms: number) => Promise<void>;
  #log?: (line: string) => void;

  constructor(o: Opts) {
    this.#base = `${o.url.replace(/\/+$/, '')}/wp-json/wc/v3`;
    this.#auth = basicAuth(o.key, o.secret);
    this.#fetch = o.fetch ?? fetch;
    this.#sleep = o.sleep;
    this.#log = o.log;
  }

  async getJson<T>(path: string, query?: Record<string, string>): Promise<{ json: T; totalPages: number }> {
    const url = `${this.#base}${path}${query ? `?${new URLSearchParams(query)}` : ''}`;
    const res = await sendWithRetry(this.#fetch, url, { headers: { Authorization: this.#auth, Accept: 'application/json' } },
      { idempotent: true, sleep: this.#sleep, onUnreachable: () => new WooError(502, 'De webshop is niet bereikbaar') });
    this.#log?.(`woo GET ${url} -> ${res.status}`);
    if (res.status === 401 || res.status === 403) throw new WooError(502, 'De webshop weigert de API-sleutels');
    if (res.status === 404) throw new WooError(404, 'Bestelling niet gevonden in de webshop');
    const json = res.ok ? await res.json().catch(() => undefined) as T | undefined : undefined;
    // a non-JSON 200 (e.g. a maintenance page) counts as a failure too
    if (json === undefined) throw new WooError(502, `De webshop gaf een fout (${res.status})`);
    return { json, totalPages: Number(res.headers.get('X-WP-TotalPages')) || 1 };
  }
}
