import 'dotenv/config';
import { definePrismaConfig } from 'prisma/config';
import {
  defineConfig,
  postgres18,
  postgresDriver,
  prisma7Schema,
} from '@prisma/orm-postgres/config';

// Prisma 8 configuration. The contract is read from the existing
// prisma/schema.prisma (prisma7Schema also reads Prisma 6 schemas unchanged;
// the generator/datasource blocks there are ignored by Prisma 8, kept for
// reference). `contract emit` writes src/prisma/contract.json + contract.d.ts.
export default definePrismaConfig({
  orm: defineConfig({
    contract: prisma7Schema('prisma/schema.prisma', {
      requiredCapabilities: [...postgres18, ...postgresDriver],
    }),
    output: 'src/prisma',
    db: {
      connection: process.env.DATABASE_URL,
    },
  }),
});
