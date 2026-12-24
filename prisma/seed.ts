import bcrypt from 'bcryptjs';
import prisma from '../src/config/prisma.js';

/**
 * main — seeds the database with one admin user.
 * Idempotent: Prisma 8 upsert on the email unique key (update-by-email or
 * create), so running the seed twice does not create duplicates or crash —
 * safe for `npm run db:seed`.
 * Run after migrating:  npm run db:migrate && npm run db:seed
 */
async function main(): Promise<void> {
  // Change this password immediately if you seed a non-local database!
  const adminPassword = process.env.SEED_ADMIN_PASSWORD || 'Admin123!';
  await prisma.orm.public.User.upsert({
    create: {
      name: 'Template Admin',
      email: 'admin@example.com',
      role: 'admin',
      passwordHash: await bcrypt.hash(adminPassword, 12),
    },
    update: {},
    conflictOn: ['email'],
  });
  console.log(
    'Seeded admin user: admin@example.com (password from SEED_ADMIN_PASSWORD or "Admin123!")',
  );
}

// Run main(), report-and-exit(1) on failure, and always close the DB pool —
// always closing it so the process never hangs on an open Prisma connection.
main()
  .catch((err: unknown) => {
    console.error(err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.close();
  });
