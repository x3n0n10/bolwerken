export type Config = {
  bolClientId: string;
  bolClientSecret: string;
  readOnly: boolean;
  bolDemo: boolean;
  tz: string;
  dataDir: string;
  invoicesDir: string;
  port: number;
  chromiumPath?: string;
};

const flag = (v?: string) => ['true', '1', 'yes'].includes((v ?? '').trim().toLowerCase());

function required(env: NodeJS.ProcessEnv, name: string): string {
  const v = env[name];
  if (!v) throw new Error(`Missing required environment variable ${name}`);
  return v;
}

export function loadConfig(env: NodeJS.ProcessEnv): Config {
  const port = Number(env.PORT ?? 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid PORT');
  return {
    bolClientId: required(env, 'BOL_CLIENT_ID'),
    bolClientSecret: required(env, 'BOL_CLIENT_SECRET'),
    readOnly: flag(env.READ_ONLY),
    bolDemo: flag(env.BOL_DEMO),
    tz: env.TZ || 'Europe/Amsterdam',
    dataDir: env.DATA_DIR || '/data',
    invoicesDir: env.INVOICES_DIR || '/invoices',
    port,
    chromiumPath: env.CHROMIUM_PATH || undefined,
  };
}
