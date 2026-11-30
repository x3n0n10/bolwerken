import { setTimeout as delay } from 'node:timers/promises';

// bol Retailer API v10, https://api.bol.com/retailer/public/Retailer-API/ (token URL and Basic auth verified there; demo base URL taken from the brief, docs page not reachable).
export class BolError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}
// bol refused the request itself (4xx), as opposed to an outage or network error.
export const isBolClientError = (e: unknown): e is BolError => e instanceof BolError && e.status >= 400 && e.status < 500;
export class ReadOnlyError extends BolError {
  constructor() { super(403, 'Alleen-lezen modus: schrijven naar bol is uitgeschakeld'); }
}
export class BolNotFoundError extends BolError {
  constructor() { super(404, 'Niet gevonden bij bol'); }
}

type Opts = {
  clientId: string; clientSecret: string; demo: boolean; readOnly: boolean;
  log?: (line: string) => void; // set = debug: log every request
  fetch?: typeof fetch; sleep?: (ms: number) => Promise<void>;
};
type Token = { value: string; expires: number };

export class BolClient {
  #o: Opts;
  #fetch: typeof fetch;
  #sleep: (ms: number) => Promise<void>;
  #token: Token | null = null;
  #inflight: Promise<Token> | null = null;

  constructor(o: Opts) {
    this.#o = o;
    this.#fetch = o.fetch ?? fetch;
    this.#sleep = o.sleep ?? ((ms) => delay(ms));
  }

  // Only idempotent calls are resent after a network error: a write may have landed.
  async #send(url: string, init: RequestInit, idempotent: boolean): Promise<Response> {
    const max = idempotent ? 3 : 1;
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.#fetch(url, { ...init, signal: AbortSignal.timeout(30_000) });
      } catch {
        if (attempt >= max) throw new BolError(0, 'bol is niet bereikbaar');
        await this.#sleep(attempt * 1000);
      }
    }
  }

  async #fetchToken(): Promise<Token> {
    const basic = Buffer.from(`${this.#o.clientId}:${this.#o.clientSecret}`).toString('base64');
    const res = await this.#send('https://login.bol.com/token?grant_type=client_credentials', {
      method: 'POST',
      headers: { Authorization: `Basic ${basic}`, Accept: 'application/json' },
    }, true);
    const j = (await res.json().catch(() => null)) as { access_token?: string; expires_in?: number } | null;
    if (!res.ok || !j?.access_token) throw new BolError(res.status, 'Inloggen bij bol mislukt, controleer de API-gegevens');
    return { value: j.access_token, expires: Date.now() + ((j.expires_in ?? 300) - 30) * 1000 };
  }

  async #getToken(): Promise<string> {
    if (this.#token && Date.now() < this.#token.expires) return this.#token.value;
    this.#inflight ??= this.#fetchToken()
      .then((t) => (this.#token = t))
      .finally(() => { this.#inflight = null; });
    return (await this.#inflight).value;
  }

  async request<T>(
    method: string,
    path: string,
    init: { query?: Record<string, string>; body?: BodyInit; contentType?: string } = {},
  ): Promise<{ status: number; json: T | null }> {
    const m = method.toUpperCase();
    if (this.#o.readOnly && m !== 'GET') throw new ReadOnlyError();
    // demo mode: first path segment becomes <segment>-demo (/retailer, /shared)
    const url = `https://api.bol.com${this.#o.demo ? path.replace(/^\/([^/?]+)/, '/$1-demo') : path}`;
    const qs = init.query ? `?${new URLSearchParams(init.query)}` : '';
    const idempotent = m === 'GET' || m === 'HEAD';
    let refreshed = false;
    let throttled = 0;
    for (;;) {
      const token = await this.#getToken();
      const headers: Record<string, string> = {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.retailer.v10+json',
      };
      if (init.contentType) headers['Content-Type'] = init.contentType;
      const res = await this.#send(`${url}${qs}`, { method: m, headers, body: init.body }, idempotent);
      const text = await res.text();
      // Debug: full URL (no token) and, on errors, bol's problem body, which names rejected params.
      this.#o.log?.(`bol ${m} ${url}${qs} -> ${res.status}${res.ok ? '' : ` ${text.slice(0, 2000)}`}`);

      if (res.status === 401 && !refreshed) {
        refreshed = true;
        if (this.#token?.value === token) this.#token = null;
        continue;
      }
      if (res.status === 429 && ++throttled < 5) {
        const s = Number(res.headers.get('Retry-After'));
        await this.#sleep((s > 0 ? Math.min(s, 60) : 1) * 1000);
        continue;
      }
      let json: unknown = null;
      try { json = text ? JSON.parse(text) : null; } catch { /* non-JSON body: ignored, never echoed */ }
      if (res.ok) return { status: res.status, json: json as T | null };
      if (res.status === 404) throw new BolNotFoundError();
      const p = json as { title?: unknown; detail?: unknown } | null;
      const extra = [p?.title, p?.detail].filter((x): x is string => typeof x === 'string').join(': ');
      const msg = res.status === 429 ? 'bol vraagt om rustiger aan te doen (te veel verzoeken)'
        : res.status === 401 ? 'bol weigert de inloggegevens' : `bol gaf een fout (${res.status})`;
      throw new BolError(res.status, extra ? `${msg}: ${extra}` : msg);
    }
  }

  async requestJson<T>(method: string, path: string, init?: Parameters<BolClient['request']>[2]): Promise<T> {
    const { status, json } = await this.request<T>(method, path, init);
    if (json === null) throw new BolError(status, 'Onverwacht leeg antwoord van bol');
    return json;
  }
}
