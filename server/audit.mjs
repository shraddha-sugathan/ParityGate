import { randomUUID } from 'node:crypto';
import { query } from './db.mjs';

/**
 * Append-only audit trail. Credentials, tokens and file bodies are never recorded.
 */
export async function audit(entry, client = null) {
  const runner = client ? client.query.bind(client) : query;
  try {
    await runner(
      `insert into audit_events
        (id, actor_id, actor_role, org_id, project_id, action, resource_type, resource_id, outcome, metadata, ip)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [
        randomUUID(),
        entry.actorId || null,
        entry.actorRole || null,
        entry.orgId || null,
        entry.projectId || null,
        entry.action,
        entry.resourceType || null,
        entry.resourceId || null,
        entry.outcome || 'SUCCESS',
        JSON.stringify(entry.metadata || {}),
        entry.ip || null,
      ],
    );
  } catch (error) {
    // Auditing must never break the request it describes, but a failure is visible in logs.
    console.error('[audit] failed:', error.message);
  }
}
