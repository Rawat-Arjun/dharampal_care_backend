import 'dotenv/config';

export type NodeEnv = 'development' | 'production' | 'test';

export interface EnvConfig {
  port: number;
  nodeEnv: NodeEnv;
}

const VALID_NODE_ENVS: readonly NodeEnv[] = ['development', 'production', 'test'];

function parseEnv(source: NodeJS.ProcessEnv = process.env): EnvConfig {
  const rawPort = source.PORT ?? '3000';
  const port = Number(rawPort);

  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid PORT "${rawPort}". Expected an integer between 1 and 65535.`);
  }

  const rawNodeEnv = source.NODE_ENV ?? 'development';
  if (!VALID_NODE_ENVS.includes(rawNodeEnv as NodeEnv)) {
    throw new Error(
      `Invalid NODE_ENV "${rawNodeEnv}". Expected one of: ${VALID_NODE_ENVS.join(', ')}.`,
    );
  }

  return {
    port,
    nodeEnv: rawNodeEnv as NodeEnv,
  };
}

export const env = parseEnv();
