import type { Server } from 'node:http';
import { config, validateEnv } from './config/env.js';
import prisma from './config/prisma.js';
import app from './app.js';

// Fail fast on missing/invalid env vars (DATABASE_URL, JWT_SECRET, ...).
// Note: with ES modules all `import`s above already ran — harmless, because
// importing app.ts only *builds* the Express app; it does not listen or connect.
try {
  validateEnv();
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
}

let server: Server | undefined;

/**
 * start — probes PostgreSQL with a first-row read, then starts listening.
 * Prisma 8 has no `$connect()` (the pg pool connects lazily on first query),
 * so this probe keeps the old fail-fast behaviour: in production a failed
 * DB connection is fatal (the app cannot serve real requests); in
 * development we only warn, so validation work/tests can still run while
 * the local database is down.
 */
async function start(): Promise<void> {
  try {
    await prisma.orm.public.User.first();
    console.log('DB connection successful (PostgreSQL via Prisma)');
  } catch (err) {
    console.error(
      'DB connection error:',
      err instanceof Error ? err.message : err,
    );
    if (config.env === 'production') process.exit(1);
    console.warn(
      'Continuing without a DB connection (NODE_ENV != production). DB routes will fail until PostgreSQL is reachable.',
    );
  }

  server = app.listen(config.port, () => {
    console.log(`Server running in ${config.env} mode on port ${config.port}`);
  });
}

start().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});

// A rejected promise nobody caught (a bug outside catchAsync): log, close
// the HTTP server so in-flight requests can finish, close the DB pool,
// then exit non-zero.
process.on('unhandledRejection', (err: unknown) => {
  console.error(
    err instanceof Error ? err.name : 'UnknownError',
    err instanceof Error ? err.message : err,
  );
  console.log('Unhandled rejection. Shutting down...');
  const shutdown = async (): Promise<void> => {
    await prisma.close().catch(() => undefined);
    process.exit(1);
  };
  if (server)
    server.close(() => {
      shutdown().catch(() => process.exit(1));
    });
  else shutdown().catch(() => process.exit(1));
});

// A synchronous throw outside Express's reach: state may be corrupt,
// so exit immediately instead of trying to continue.
process.on('uncaughtException', (err: unknown) => {
  console.error(
    err instanceof Error ? err.name : 'UnknownError',
    err instanceof Error ? err.message : err,
  );
  console.log('Uncaught exception. Shutting down...');
  process.exit(1);
});
