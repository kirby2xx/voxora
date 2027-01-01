import { defineConfig } from 'prisma/config';

// Only the CLI reads this. The running server takes DATABASE_URL from its own config.
export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  datasource: { url: process.env.DATABASE_URL ?? 'postgresql://voxora:voxora@localhost:5432/voxora' },
});
