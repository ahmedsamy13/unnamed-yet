import 'dotenv/config';
import postgres from '@prisma/orm-postgres/runtime';
import { contractFromJson } from '@prisma/orm-postgres/static';
import type { Contract } from '../prisma/contract.d.js';
import contractJson from '../prisma/contract.json' with { type: 'json' };

const createDb = () =>
  postgres({
    contract: contractFromJson<Contract>(contractJson),
    // DATABASE_URL is loaded by dotenv/config above (and config/env.ts).
    // The placeholder only lets the client *construct* without a database
    // (tests import the app DB-free; pg connects lazily on first query).
    // server.ts still fails fast via validateEnv() when it is really missing.
    url:
      process.env.DATABASE_URL ??
      'postgresql://postgres:postgres@localhost:5432/express_template',
  });

// See the singleton note below: stash the client on globalThis in dev so
// module reloads (tsx watch) reuse one client instead of leaking
// a new connection pool per reload.
declare global {
  // `var` is required here: global augmentations can only declare `var`.
  // eslint-disable-next-line vars-on-top, no-var
  var __prisma: ReturnType<typeof createDb> | undefined;
}

/**
 * prisma — the single shared Prisma 8 client for the whole app.
 * Queries go through `prisma.orm.public.User…` (see the upgrade guide's
 * query rewrite: create / where().first() / where().updateFirst() / …).
 *
 * Why a singleton stored on globalThis? In development, the file watcher
 * reloads modules on every file change; without this, each reload would
 * create a new client and leak database connections until Postgres refuses
 * new ones. In production a plain module-scope instance is enough (the
 * module loads once).
 */
const prisma: ReturnType<typeof createDb> = globalThis.__prisma ?? createDb();

if (process.env.NODE_ENV !== 'production') globalThis.__prisma = prisma;

export default prisma;
