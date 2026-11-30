export type Config = {
  bolClientId: string;
  bolClientSecret: string;
  readOnly: boolean;
  bolDemo: boolean;
  bolDebug: boolean;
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

function required(env: NodeJS.ProcessEnv, name: string): string {
  const v = env[name];
  if (!v) throw new Error(`Missing required environment variable ${name}`);
  return v;
}

export function loadConfig(env: NodeJS.ProcessEnv): Config {
  const port = Number(env.PORT ?? 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid PORT');
  const tz = env.TZ || 'Europe/Amsterdam';
  try { new Intl.DateTimeFormat('en', { timeZone: tz }); } catch { throw new Error(`Invalid TZ: ${tz} is not an IANA time zone (e.g. Europe/Amsterdam)`); }
  return {
    bolClientId: required(env, 'BOL_CLIENT_ID'),
    bolClientSecret: required(env, 'BOL_CLIENT_SECRET'),
    readOnly: flag(env, 'READ_ONLY'),
    bolDemo: flag(env, 'BOL_DEMO'),
    bolDebug: flag(env, 'BOL_DEBUG'),
    tz,
    dataDir: env.DATA_DIR || '/data',
    invoicesDir: env.INVOICES_DIR || '/invoices',
    port,
    chromiumPath: env.CHROMIUM_PATH || undefined,
    chromiumNoSandbox: flag(env, 'CHROMIUM_NO_SANDBOX'),
  };
}
