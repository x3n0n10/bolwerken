export type Config = {
  bol: { clientId: string; clientSecret: string } | null;
  vinted: boolean;
  woo: { url: string; key: string; secret: string } | null;
  readOnly: boolean;
  bolDemo: boolean;
  platformDebug: boolean;
  tz: string;
  dataDir: string;
  invoicesDir: string;
  port: number;
  chromiumPath?: string;
  chromiumNoSandbox: boolean;
};

// A typo must not silently disable READ_ONLY.
function flag(env: NodeJS.ProcessEnv, name: string): boolean {
  const v = (env[name] ?? '').trim().toLowerCase();
  if (['true', '1', 'yes'].includes(v)) return true;
  if (['', 'false', '0', 'no'].includes(v)) return false;
  throw new Error(`Invalid ${name}: use true/1/yes or false/0/no`);
}

export function loadConfig(env: NodeJS.ProcessEnv): Config {
  const port = Number(env.PORT ?? 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid PORT');
  const tz = env.TZ || 'Europe/Amsterdam';
  try { new Intl.DateTimeFormat('en', { timeZone: tz }); } catch { throw new Error(`Invalid TZ: ${tz} is not an IANA time zone (e.g. Europe/Amsterdam)`); }
  const { BOL_CLIENT_ID: clientId, BOL_CLIENT_SECRET: clientSecret } = env;
  if (!clientId !== !clientSecret) throw new Error('Set both BOL_CLIENT_ID and BOL_CLIENT_SECRET');
  const bol = clientId && clientSecret ? { clientId, clientSecret } : null;
  const { WOO_URL: url, WOO_CONSUMER_KEY: key, WOO_CONSUMER_SECRET: secret } = env;
  const wooSet = [url, key, secret].filter(Boolean).length;
  if (wooSet !== 0 && wooSet !== 3) throw new Error('Set all of WOO_URL, WOO_CONSUMER_KEY and WOO_CONSUMER_SECRET');
  const woo = wooSet === 3 ? { url: url!, key: key!, secret: secret! } : null;
  // the API keys travel in a Basic auth header: plain http only for the local dev server
  const u = woo ? URL.parse(woo.url) : null;
  if (woo && !(u?.protocol === 'https:' || (u?.protocol === 'http:' && u.hostname === 'localhost')))
    throw new Error('WOO_URL must start with https:// (http:// only for localhost)');
  const vinted = flag(env, 'VINTED_ENABLED');
  if (!bol && !woo && !vinted) throw new Error('Configure at least one platform (BOL_CLIENT_ID/BOL_CLIENT_SECRET or WOO_URL/WOO_CONSUMER_KEY/WOO_CONSUMER_SECRET)');
  return {
    bol,
    woo,
    vinted,
    readOnly: flag(env, 'READ_ONLY'),
    bolDemo: flag(env, 'BOL_DEMO'),
    platformDebug: flag(env, 'PLATFORM_DEBUG') || flag(env, 'BOL_DEBUG'), // BOL_DEBUG: the old name
    tz,
    dataDir: env.DATA_DIR || '/data',
    invoicesDir: env.INVOICES_DIR || '/invoices',
    port,
    chromiumPath: env.CHROMIUM_PATH || undefined,
    chromiumNoSandbox: flag(env, 'CHROMIUM_NO_SANDBOX'),
  };
}
