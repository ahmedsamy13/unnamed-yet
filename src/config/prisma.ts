import { PrismaClient } from '@prisma/client';

// See the singleton note below: stash the client on globalThis in dev so
// module reloads (tsx watch / nodemon) reuse one client instead of leaking
// a new connection pool per reload.
declare global {
  // `var` is required here: global augmentations can only declare `var`.
  // eslint-disable-next-line vars-on-top, no-var
  var __prisma: PrismaClient | undefined;
}

/**
 * prisma — the single shared PrismaClient instance for the whole app.
 *
 * Why a singleton stored on globalThis? In development, the file watcher
 * reloads modules on every file change; without this, each reload would
 * create a new client and leak database connections until Postgres refuses
 * new ones. In production a plain module-scope instance is enough (the
 * module loads once).
 */
const prisma: PrismaClient =
  globalThis.__prisma ??
  new PrismaClient({
    // Log only warnings/errors (dev: also surface them while debugging queries' side effects)
    log: process.env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
  });

if (process.env.NODE_ENV !== 'production') globalThis.__prisma = prisma;

export default prisma;
