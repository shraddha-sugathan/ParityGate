import pg from 'pg';
import { config } from './config.mjs';

/**
 * PostgreSQL access layer.
 *
 * Every request that touches private data runs inside withUser(), which sets
 * app.user_id / app.is_admin for the transaction. Row-level security policies on
 * the private tables read those settings, so a missing WHERE clause cannot leak
 * another account's rows: the database itself rejects them.
 */
const { Pool } = pg;

let pool = null;

export function getPool() {
  if (!pool) {
    pool = new Pool({
      connectionString: config.databaseUrl,
      max: Number(process.env.PGPOOL_MAX || 10),
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 10_000,
      application_name: 'paritygate',
    });
    pool.on('error', (error) => {
      console.error('[db] idle client error:', error.message);
    });
  }
  return pool;
}

export async function query(text, params = []) {
  return getPool().query(text, params);
}

export async function one(text, params = []) {
  const result = await getPool().query(text, params);
  return result.rows[0] || null;
}

/**
 * Run fn(client) in a transaction with the acting user's identity published to
 * RLS. The identity is transaction-local, so connection pooling cannot leak it.
 */
export async function withUser(identity, fn) {
  const userId = typeof identity === 'string' ? identity : identity?.userId || identity?.id || '';
  const role = typeof identity === 'object' && identity ? identity.role || 'USER' : 'USER';
  const isAdmin = role === 'ADMIN';
  const client = await getPool().connect();
  try {
    await client.query('begin');
    await client.query("select set_config('app.user_id', $1, true), set_config('app.is_admin', $2, true)", [
      userId,
      isAdmin ? 'on' : 'off',
    ]);
    const result = await fn(client);
    await client.query('commit');
    return result;
  } catch (error) {
    try {
      await client.query('rollback');
    } catch {
      /* connection already broken */
    }
    throw error;
  } finally {
    client.release();
  }
}

const PRIVATE_TABLES = [
  'organizations',
  'org_members',
  'projects',
  'project_access',
  'files',
  'translation_cache',
  'verification_runs',
  'evidence',
  'repairs',
  'reviews',
  'audit_events',
];

const SCHEMA = `
create table if not exists users (
  id text primary key,
  email text not null unique,
  password_hash text not null,
  role text not null default 'USER' check (role in ('USER','REVIEWER','ADMIN')),
  status text not null default 'ACTIVE' check (status in ('ACTIVE','DISABLED')),
  email_verified boolean not null default false,
  storage_quota_bytes bigint not null,
  failed_login_count integer not null default 0,
  locked_until timestamptz,
  last_login_at timestamptz,
  password_changed_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table users add column if not exists ai_consent_at timestamptz;
alter table users add column if not exists email_verified_at timestamptz;
alter table users add column if not exists last_verification_sent_at timestamptz;
alter table users add column if not exists verification_resend_count integer not null default 0;
alter table users add column if not exists last_password_reset_sent_at timestamptz;

create table if not exists sessions (
  id text primary key,
  user_id text not null references users(id) on delete cascade,
  token_hash text not null unique,
  csrf_token text not null,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  ip text,
  user_agent text
);
create index if not exists sessions_user_idx on sessions(user_id);

create table if not exists auth_tokens (
  id text primary key,
  user_id text not null references users(id) on delete cascade,
  purpose text not null check (purpose in ('verify_email','reset_password')),
  token_hash text not null unique,
  expires_at timestamptz not null,
  used_at timestamptz,
  invalidated_at timestamptz,
  requested_ip text,
  created_at timestamptz not null default now()
);
alter table auth_tokens add column if not exists invalidated_at timestamptz;
alter table auth_tokens add column if not exists requested_ip text;
create index if not exists auth_tokens_user_purpose_idx on auth_tokens(user_id, purpose, created_at desc);
create index if not exists auth_tokens_expires_idx on auth_tokens(expires_at);
create unique index if not exists auth_tokens_active_unique_idx
  on auth_tokens(user_id, purpose)
  where used_at is null and invalidated_at is null;

create table if not exists email_delivery_logs (
  id text primary key,
  user_id text references users(id) on delete set null,
  purpose text not null check (purpose in ('verify_email','reset_password','system')),
  provider text not null,
  status text not null check (status in ('SENT','FAILED')),
  attempts integer not null default 1,
  error_code text,
  created_at timestamptz not null default now()
);
create index if not exists email_delivery_logs_created_idx on email_delivery_logs(created_at desc);
create index if not exists email_delivery_logs_user_idx on email_delivery_logs(user_id, created_at desc);

create table if not exists organizations (
  id text primary key,
  name text not null,
  created_by text not null references users(id),
  created_at timestamptz not null default now()
);

create table if not exists org_members (
  org_id text not null references organizations(id) on delete cascade,
  user_id text not null references users(id) on delete cascade,
  role text not null default 'MEMBER' check (role in ('MEMBER','ADMIN')),
  created_at timestamptz not null default now(),
  primary key (org_id, user_id)
);
create index if not exists org_members_user_idx on org_members(user_id);

create table if not exists projects (
  id text primary key,
  org_id text references organizations(id) on delete set null,
  owner_id text not null references users(id) on delete cascade,
  name text not null,
  description text not null default '',
  created_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index if not exists projects_owner_idx on projects(owner_id);
create index if not exists projects_org_idx on projects(org_id) where org_id is not null;

create table if not exists project_access (
  project_id text not null references projects(id) on delete cascade,
  user_id text not null references users(id) on delete cascade,
  role text not null default 'VIEWER' check (role in ('VIEWER','REVIEWER')),
  granted_by text not null references users(id),
  created_at timestamptz not null default now(),
  primary key (project_id, user_id)
);

create table if not exists files (
  id text primary key,
  project_id text not null references projects(id) on delete cascade,
  owner_id text not null references users(id) on delete cascade,
  kind text not null check (kind in ('COBOL','PYTHON','COPYBOOK','DATA')),
  original_filename text not null,
  storage_key text not null unique,
  size bigint not null,
  sha256 text not null,
  version integer not null default 1,
  parent_file_id text references files(id) on delete set null,
  created_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index if not exists files_project_idx on files(project_id);
create index if not exists files_project_kind_idx on files(project_id, kind) where deleted_at is null;
create index if not exists files_owner_idx on files(owner_id);
create unique index if not exists files_dedupe_idx on files(project_id, owner_id, sha256, kind) where deleted_at is null;

create table if not exists file_objects (
  storage_key text primary key,
  bytes bytea not null,
  created_at timestamptz not null default now()
);

create table if not exists translation_cache (
  id text primary key,
  owner_id text not null references users(id) on delete cascade,
  project_id text not null references projects(id) on delete cascade,
  source_file_id text not null references files(id) on delete cascade,
  source_sha256 text not null,
  copybook_sha256 text not null,
  target text not null,
  model text not null,
  prompt_version text not null,
  temperature numeric(4,2) not null,
  generated_file_id text not null references files(id) on delete cascade,
  created_at timestamptz not null default now()
);
create unique index if not exists translation_cache_key_idx
  on translation_cache(owner_id, project_id, source_sha256, copybook_sha256, target, model, prompt_version, temperature);

create table if not exists verification_runs (
  id text primary key,
  owner_id text not null references users(id) on delete cascade,
  project_id text not null references projects(id) on delete cascade,
  source_file_id text not null references files(id),
  generated_file_id text not null references files(id),
  source_sha256 text not null,
  generated_sha256 text not null,
  input_data text not null default '',
  input_sha256 text not null,
  status text not null,
  parity boolean not null,
  requested_by text not null references users(id),
  created_at timestamptz not null default now()
);
create index if not exists runs_project_idx on verification_runs(project_id);
create index if not exists runs_project_created_idx on verification_runs(project_id, created_at desc);

create table if not exists evidence (
  id text primary key,
  run_id text not null,
  owner_id text not null references users(id) on delete cascade,
  project_id text not null references projects(id) on delete cascade,
  source_file_id text not null,
  generated_file_id text not null,
  source_sha256 text not null,
  generated_sha256 text not null,
  input_sha256 text not null,
  parity boolean not null,
  status text not null,
  payload jsonb not null,
  created_at timestamptz not null default now(),
  invalidated_at timestamptz
);
create index if not exists evidence_project_idx on evidence(project_id, created_at desc);
create index if not exists evidence_project_parity_idx on evidence(project_id, parity, created_at desc);
create index if not exists evidence_generated_idx on evidence(generated_file_id);

create table if not exists repairs (
  id text primary key,
  run_id text,
  project_id text not null references projects(id) on delete cascade,
  owner_id text not null references users(id) on delete cascade,
  evidence_id text,
  attempt integer not null,
  model text,
  created_file_id text,
  created_at timestamptz not null default now()
);

create table if not exists reviews (
  id text primary key,
  evidence_id text not null references evidence(id) on delete cascade,
  project_id text not null references projects(id) on delete cascade,
  reviewer_id text not null references users(id) on delete cascade,
  reviewer_role text not null,
  decision text not null check (decision in ('APPROVED','REJECTED')),
  comments text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists reviews_evidence_idx on reviews(evidence_id);

create table if not exists audit_events (
  id text primary key,
  actor_id text,
  actor_role text,
  org_id text,
  project_id text,
  action text not null,
  resource_type text,
  resource_id text,
  outcome text not null,
  metadata jsonb not null default '{}'::jsonb,
  ip text,
  created_at timestamptz not null default now()
);
create index if not exists audit_actor_idx on audit_events(actor_id, created_at desc);
create index if not exists audit_project_idx on audit_events(project_id, created_at desc);

create table if not exists download_tokens (
  id text primary key,
  file_id text not null references files(id) on delete cascade,
  user_id text not null references users(id) on delete cascade,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists system_settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);

create table if not exists ai_usage_logs (
  id text primary key,
  user_id text not null references users(id) on delete cascade,
  project_id text references projects(id) on delete set null,
  operation text not null check (operation in ('translate','repair')),
  model text not null,
  prompt_tokens integer,
  candidate_tokens integer,
  total_tokens integer,
  status text not null check (status in ('SUCCESS','FAILED')),
  duration_ms integer,
  created_at timestamptz not null default now()
);
create index if not exists ai_usage_user_idx on ai_usage_logs(user_id, created_at desc);

create table if not exists rate_limits (
  key text primary key,
  count integer not null,
  reset_at timestamptz not null
);

create table if not exists schema_migrations (
  version text primary key,
  description text not null,
  applied_at timestamptz not null default now()
);
insert into schema_migrations (version, description) values
  ('001_initial_schema', 'Core multi-user tables, RLS and audit immutability'),
  ('002_email_verification_and_audit', 'Email verification timestamps, active token uniqueness, and delivery logs'),
  ('003_orgs_metrics_rate_limits', 'Organization RLS policies, AI usage logs, distributed rate limits, and query indexes')
on conflict (version) do nothing;
`;

const POLICIES = `
-- Audit records are append-only: the database rejects edits and deletes.
create or replace function parity_audit_immutable() returns trigger as $$
begin
  raise exception 'audit_events is append-only';
end;
$$ language plpgsql;

drop trigger if exists audit_events_immutable on audit_events;
create trigger audit_events_immutable
  before update or delete on audit_events
  for each row execute function parity_audit_immutable();

-- Identity helpers read the transaction-local settings published by withUser().
create or replace function parity_current_user() returns text
language sql stable as $$ select coalesce(current_setting('app.user_id', true), '') $$;

create or replace function parity_is_admin() returns boolean
language sql stable as $$ select current_setting('app.is_admin', true) = 'on' $$;

-- SECURITY DEFINER is owned by the migration role (a superuser), so it bypasses
-- row-level security inside its own body. That removes policy recursion, while the
-- caller only ever receives a boolean about a project or organization it may reach.
create or replace function parity_is_org_member(oid text) returns boolean
language sql stable security definer set search_path = public as $$
  select oid is not null and exists (
    select 1 from org_members m
    where m.org_id = oid and m.user_id = parity_current_user()
  );
$$;

create or replace function parity_is_org_admin(oid text) returns boolean
language sql stable security definer set search_path = public as $$
  select oid is not null and exists (
    select 1 from org_members m
    where m.org_id = oid and m.user_id = parity_current_user() and m.role = 'ADMIN'
  );
$$;

create or replace function parity_can_access_project(pid text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from projects p
    where p.id = pid
      and p.deleted_at is null
      and (
        p.owner_id = parity_current_user()
        or parity_is_admin()
        or exists (select 1 from project_access a where a.project_id = p.id and a.user_id = parity_current_user())
        or (p.org_id is not null and exists (select 1 from org_members m where m.org_id = p.org_id and m.user_id = parity_current_user()))
      )
  );
$$;
grant execute on function parity_is_org_member(text) to public;
grant execute on function parity_is_org_admin(text) to public;
grant execute on function parity_can_access_project(text) to public;
grant execute on function parity_current_user() to public;
grant execute on function parity_is_admin() to public;

${PRIVATE_TABLES.map(
  (table) => `
alter table ${table} enable row level security;
alter table ${table} force row level security;
drop policy if exists ${table}_read on ${table};
drop policy if exists ${table}_insert on ${table};
drop policy if exists ${table}_update on ${table};
drop policy if exists ${table}_delete on ${table};`,
).join('\n')}

create policy organizations_read on organizations for select using (
  created_by = parity_current_user() or parity_is_admin() or parity_is_org_member(id)
);
create policy organizations_insert on organizations for insert with check (
  created_by = parity_current_user() or parity_is_admin()
);
create policy organizations_update on organizations for update using (
  parity_is_admin() or parity_is_org_admin(id)
);
create policy organizations_delete on organizations for delete using (
  parity_is_admin() or parity_is_org_admin(id)
);

create policy org_members_read on org_members for select using (
  user_id = parity_current_user() or parity_is_admin() or parity_is_org_member(org_id)
);
create policy org_members_insert on org_members for insert with check (
  parity_is_admin()
  or parity_is_org_admin(org_id)
  or (
    user_id = parity_current_user()
    and exists (select 1 from organizations o where o.id = org_members.org_id and o.created_by = parity_current_user())
  )
);
create policy org_members_update on org_members for update using (
  parity_is_admin() or parity_is_org_admin(org_id)
);
create policy org_members_delete on org_members for delete using (
  parity_is_admin() or parity_is_org_admin(org_id)
);

-- Reads use direct predicates (not the SECURITY DEFINER helper) so that
-- INSERT ... RETURNING can see the row it just wrote.
create policy projects_read on projects for select using (
  owner_id = parity_current_user()
  or parity_is_admin()
  or exists (select 1 from project_access a where a.project_id = projects.id and a.user_id = parity_current_user())
  or (org_id is not null and parity_is_org_member(org_id))
);
create policy projects_insert on projects for insert with check (
  (owner_id = parity_current_user() or parity_is_admin())
  and (org_id is null or parity_is_org_member(org_id) or parity_is_admin())
);
create policy projects_update on projects for update using (
  owner_id = parity_current_user() or parity_is_admin() or (org_id is not null and parity_is_org_admin(org_id))
);

create policy project_access_read on project_access for select using (parity_can_access_project(project_id));
create policy project_access_insert on project_access for insert with check (
  parity_is_admin()
  or exists (select 1 from projects p where p.id = project_access.project_id and p.owner_id = parity_current_user())
);
create policy project_access_delete on project_access for delete using (
  parity_is_admin()
  or exists (select 1 from projects p where p.id = project_access.project_id and p.owner_id = parity_current_user())
);

create policy files_read on files for select using (parity_can_access_project(project_id));
create policy files_insert on files for insert with check (
  owner_id = parity_current_user() or parity_is_admin()
);
create policy files_update on files for update using (
  owner_id = parity_current_user() or parity_is_admin()
);

create policy translation_cache_read on translation_cache for select using (
  owner_id = parity_current_user() or parity_is_admin()
);
create policy translation_cache_insert on translation_cache for insert with check (
  owner_id = parity_current_user() or parity_is_admin()
);
create policy translation_cache_update on translation_cache for update using (
  owner_id = parity_current_user() or parity_is_admin()
);
create policy translation_cache_delete on translation_cache for delete using (
  owner_id = parity_current_user() or parity_is_admin()
  or exists (select 1 from projects p where p.id = translation_cache.project_id and p.owner_id = parity_current_user())
);

create policy verification_runs_read on verification_runs for select using (
  parity_can_access_project(project_id)
);
create policy verification_runs_insert on verification_runs for insert with check (
  owner_id = parity_current_user() or parity_is_admin()
);
create policy verification_runs_delete on verification_runs for delete using (
  owner_id = parity_current_user() or parity_is_admin()
  or exists (select 1 from projects p where p.id = verification_runs.project_id and p.owner_id = parity_current_user())
);

create policy evidence_read on evidence for select using (parity_can_access_project(project_id));
create policy evidence_insert on evidence for insert with check (
  owner_id = parity_current_user() or parity_is_admin()
);
create policy evidence_update on evidence for update using (
  owner_id = parity_current_user() or parity_is_admin()
);
create policy evidence_delete on evidence for delete using (
  owner_id = parity_current_user() or parity_is_admin()
  or exists (select 1 from projects p where p.id = evidence.project_id and p.owner_id = parity_current_user())
);

create policy repairs_read on repairs for select using (parity_can_access_project(project_id));
create policy repairs_insert on repairs for insert with check (
  owner_id = parity_current_user() or parity_is_admin()
);
create policy repairs_delete on repairs for delete using (
  owner_id = parity_current_user() or parity_is_admin()
  or exists (select 1 from projects p where p.id = repairs.project_id and p.owner_id = parity_current_user())
);

create policy reviews_read on reviews for select using (parity_can_access_project(project_id));
create policy reviews_insert on reviews for insert with check (
  reviewer_id = parity_current_user() or parity_is_admin()
);
create policy reviews_delete on reviews for delete using (
  parity_is_admin()
  or exists (select 1 from projects p where p.id = reviews.project_id and p.owner_id = parity_current_user())
);

create policy audit_events_read on audit_events for select using (
  actor_id = parity_current_user()
  or parity_is_admin()
  or parity_can_access_project(project_id)
);
create policy audit_events_insert on audit_events for insert with check (true);
`;

/**
 * Create the non-superuser application role and grant it table privileges.
 * Row-level security is only enforced for roles that are neither superusers nor
 * the table owner, so the application must connect as this role.
 */
export async function provisionAppRole({ adminUrl, role, password }) {
  if (!/^[A-Za-z_][A-Za-z0-9_]{0,60}$/.test(role)) throw new Error('Unsafe application database role name.');
  if (typeof password !== 'string' || password.length < 8) throw new Error('The application role needs a password of at least 8 characters.');
  const client = new pg.Client({ connectionString: adminUrl });
  await client.connect();
  try {
    const existing = await client.query(
      'select rolsuper, rolcreatedb, rolcreaterole, (rolname = current_user) as is_current from pg_roles where rolname = $1',
      [role],
    );
    if (!existing.rows[0]) {
      try {
        await client.query(`create role "${role}" login password ${client.escapeLiteral(password)} nosuperuser nocreatedb nocreaterole`);
      } catch (err) {
        if (err?.code !== '42710' && err?.code !== '23505') throw err;
      }
    } else if (!existing.rows[0].is_current && (existing.rows[0].rolsuper || existing.rows[0].rolcreatedb || existing.rows[0].rolcreaterole)) {
      await client.query(`alter role "${role}" nosuperuser nocreatedb nocreaterole`);
    }
    await client.query(`grant usage on schema public to "${role}"`);
    await client.query(`grant select, insert, update, delete on all tables in schema public to "${role}"`);
    await client.query(`grant usage, select on all sequences in schema public to "${role}"`);
    await client.query(`alter default privileges in schema public grant select, insert, update, delete on tables to "${role}"`);
  } finally {
    await client.end();
  }
}

export async function initDb({ attempts = 5 } = {}) {
  const connectionString = config.migrationDatabaseUrl || config.databaseUrl;
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const client = new pg.Client({ connectionString });
    try {
      await client.connect();
      await client.query(SCHEMA);
      await client.query(POLICIES);
      return;
    } catch (error) {
      lastError = error;
      if (attempt === attempts) break;
      await new Promise((resolve) => setTimeout(resolve, 400 * attempt));
    } finally {
      await client.end().catch(() => {});
    }
  }
  throw lastError;
}

export async function closeDb() {
  if (pool) {
    const current = pool;
    pool = null;
    await current.end().catch(() => {});
  }
}

export const isUniqueViolation = (error) => error?.code === '23505';
