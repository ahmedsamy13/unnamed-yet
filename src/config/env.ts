import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AppConfig } from '../types/index.js';

// In ES modules there is no __dirname (that was CommonJS). Rebuild it from
// import.meta.url — the URL of *this* file — so we can locate the project root.
// NOTE: after compiling, this file lives in dist/config/, so '..' plus one
// more '..' would land in dist/ — therefore resolve the project root by
// walking up to whichever ancestor contains package.json (works in both
// tsx-from-src/ and node-from-dist/ layouts).
const here = path.dirname(fileURLToPath(import.meta.url));
let root = here;
for (let i = 0; i < 4; i += 1) {
  if (root.endsWith('config')) root = path.dirname(root);
  else break;
}
// `root` is now the folder containing config/ (src/ in dev, dist/ in prod).
const projectRoot = path.dirname(root);

// Single place that loads env. Defaults to .env in the project root
// (the original Natours project used a custom ./config.env file).
dotenv.config({ path: path.join(projectRoot, '.env') });

/**
 * config — every environment variable this app reads, parsed ONCE with sane
 * defaults, so the rest of the code never touches process.env directly.
 * Values are read after dotenv loads .env above.
 */
const config: AppConfig = {
  env: process.env.NODE_ENV || 'development',
  port: Number(process.env.PORT) || 3000,
  databaseUrl: process.env.DATABASE_URL,
  jwtSecret: process.env.JWT_SECRET,
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '30d',
};

/**
 * validateEnv — fails fast at startup if required variables are missing/invalid.
 *
 * Called by server.ts only (NOT on import), so tests can load app.ts without a
 * database. Better to crash immediately with a clear message than to start
 * and fail on the first request.
 */
const validateEnv = (): void => {
  const missing: string[] = [];
  if (!config.databaseUrl) missing.push('DATABASE_URL');
  if (!config.jwtSecret) missing.push('JWT_SECRET');
  if (config.jwtSecret && config.jwtSecret.length < 32)
    missing.push('JWT_SECRET (must be at least 32 characters)');

  if (missing.length) {
    throw new Error(
      `Missing/invalid environment variables: ${missing.join(
        ', ',
      )}. Copy .env.example to .env and fill it in.`,
    );
  }
  if (
    !(['development', 'production', 'test'] as string[]).includes(config.env)
  ) {
    throw new Error(
      `Invalid NODE_ENV "${config.env}" (expected development|production|test)`,
    );
  }
};

export { config, validateEnv };
