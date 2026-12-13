#!/usr/bin/env node
/**
 * Create the Parity database, apply the schema, and provision the non-superuser
 * application role that row-level security depends on. Safe to run repeatedly.
 *
 *   MIGRATION_DATABASE_URL=postgres://owner@127.0.0.1:5432/postgres \
 *   DATABASE_URL=postgres://parity_app:password@127.0.0.1:5432/paritygate \
 *   PARITY_APP_DB_PASSWORD=password \
 *   npm run db:init
 */
import pg from 'pg';

const adminUrl = process.env.MIGRATION_DATABASE_URL || process.env.DATABASE_URL;
const appUrl = process.env.DATABASE_URL;

if (!adminUrl || !/^postgres(ql)?:\/\//i.test(adminUrl)) {
  console.error('MIGRATION_DATABASE_URL (or DATABASE_URL) must be a postgres:// connection string.');
  process.exit(1);
}

const target = new URL(adminUrl);
const database = target.pathname.replace(/^\//, '') || 'postgres';
const adminRoot = new URL(adminUrl);
adminRoot.pathname = '/postgres';

const { Client } = pg;

async function ensureDatabase() {
  const client = new Client({ connectionString: adminUrl });
  try {
    await client.connect();
    await client.end();
    return;
  } catch (error) {
    if (error.code !== '3D000') throw error;
  }
  const admin = new Client({ connectionString: adminRoot.toString() });
  await admin.connect();
  try {
    if (!/^[A-Za-z0-9_]+$/.test(database)) throw new Error('Unsafe database name in the connection string.');
    await admin.query(`create database "${database}"`);
    console.log(`Created database ${database}.`);
  } finally {
    await admin.end();
  }
}

await ensureDatabase();

const { initDb, provisionAppRole, closeDb } = await import('../server/db.mjs');

// Provision the application role from the app connection string when it is supplied.
if (appUrl && /^postgres(ql)?:\/\//i.test(appUrl)) {
  const app = new URL(appUrl);
  const role = decodeURIComponent(app.username);
  const password = process.env.PARITY_APP_DB_PASSWORD || decodeURIComponent(app.password);
  if (role) {
    await initDb({ attempts: 1 });
    if (password) {
      await provisionAppRole({ adminUrl, role, password });
      console.log(`Application role "${role}" is provisioned with least privilege.`);
    } else {
      console.warn(`No password for role "${role}"; skipping role provisioning.`);
    }
  }
}

await initDb();
await closeDb();
console.log(`Parity schema is up to date on database "${database}".`);
