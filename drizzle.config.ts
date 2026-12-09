import 'dotenv/config';
import { defineConfig } from 'drizzle-kit';
import { poolConfig } from './src/config/database-options';

const url = new URL(poolConfig.connectionString!);

export default defineConfig({
  schema: './src/config/schema/index.ts',
  out: './drizzle',
  dialect: 'postgresql',
  dbCredentials: {
    host: url.hostname,
    port: Number(url.port || 5432),
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    database: decodeURIComponent(url.pathname.replace(/^\//, '')),
    ssl: poolConfig.ssl as never,
  },
});
