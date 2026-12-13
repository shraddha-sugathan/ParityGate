import { randomUUID } from 'node:crypto';
import { withUser } from './db.mjs';
import { HttpError, clientIp, readBody, send } from './http.mjs';
import { audit } from './audit.mjs';
import { assertId } from './storage.mjs';

export async function handleOrgsApi(req, res, url, session) {
  if (!session) throw new HttpError(401, 'Authentication required.', 'UNAUTHENTICATED');
  const ip = clientIp(req);

  if (url.pathname === '/api/orgs' && req.method === 'GET') {
    return withUser(session.user, async (client) => {
      const rows = await client.query(
        `select o.id, o.name, o.created_by, o.created_at,
                coalesce(m.role, case when o.created_by = $1 then 'ADMIN' else 'MEMBER' end) as member_role,
                (select count(*)::int from org_members m2 where m2.org_id = o.id) as member_count,
                (select count(*)::int from projects p where p.org_id = o.id and p.deleted_at is null) as project_count
           from organizations o
           left join org_members m on m.org_id = o.id and m.user_id = $1
          order by o.created_at desc`,
        [session.user.id],
      );
      return send(res, 200, { ok: true, organizations: rows.rows });
    });
  }

  if (url.pathname === '/api/orgs' && req.method === 'POST') {
    const body = await readBody(req);
    const name = typeof body.name === 'string' ? body.name.trim().slice(0, 100) : '';
    if (!name) throw new HttpError(400, 'An organization name is required.', 'BAD_NAME');
    const orgId = randomUUID();
    return withUser(session.user, async (client) => {
      const created = await client.query(
        'insert into organizations (id, name, created_by) values ($1,$2,$3) returning *',
        [orgId, name, session.user.id],
      );
      await client.query(
        'insert into org_members (org_id, user_id, role) values ($1,$2,$3)',
        [orgId, session.user.id, 'ADMIN'],
      );
      await audit(
        {
          actorId: session.user.id,
          actorRole: session.user.role,
          orgId,
          action: 'ORG_CREATED',
          resourceType: 'organization',
          resourceId: orgId,
          ip,
        },
        client,
      );
      return send(res, 201, { ok: true, organization: { ...created.rows[0], member_role: 'ADMIN' } });
    });
  }

  const orgMatch = /^\/api\/orgs\/([0-9a-f-]{36})(\/.*)?$/i.exec(url.pathname);
  if (!orgMatch) return false;
  const orgId = assertId(orgMatch[1], 'organization id');
  const rest = orgMatch[2] || '';

  if (!rest && req.method === 'GET') {
    return withUser(session.user, async (client) => {
      const orgRes = await client.query('select * from organizations where id = $1', [orgId]);
      const org = orgRes.rows[0];
      if (!org) throw new HttpError(404, 'Organization not found.', 'NOT_FOUND');
      const members = await client.query(
        `select m.user_id, m.role, m.created_at, u.email
           from org_members m join users u on u.id = m.user_id
          where m.org_id = $1
          order by m.created_at asc`,
        [orgId],
      );
      return send(res, 200, { ok: true, organization: org, members: members.rows });
    });
  }

  if (rest === '/members' && req.method === 'POST') {
    const body = await readBody(req);
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const role = body.role === 'ADMIN' ? 'ADMIN' : 'MEMBER';
    if (!email) throw new HttpError(400, 'Member email is required.', 'BAD_EMAIL');
    return withUser(session.user, async (client) => {
      const orgRes = await client.query('select * from organizations where id = $1', [orgId]);
      if (!orgRes.rows[0]) throw new HttpError(404, 'Organization not found.', 'NOT_FOUND');
      const caller = await client.query('select role from org_members where org_id = $1 and user_id = $2', [orgId, session.user.id]);
      if (session.user.role !== 'ADMIN' && caller.rows[0]?.role !== 'ADMIN') {
        throw new HttpError(403, 'Only organization administrators can add members.', 'FORBIDDEN');
      }
      const targetRes = await client.query('select id, email from users where lower(email) = lower($1)', [email]);
      const target = targetRes.rows[0];
      if (!target) throw new HttpError(404, 'No user account exists for that email address.', 'NOT_FOUND');
      await client.query(
        `insert into org_members (org_id, user_id, role) values ($1,$2,$3)
         on conflict (org_id, user_id) do update set role = excluded.role`,
        [orgId, target.id, role],
      );
      await audit(
        {
          actorId: session.user.id,
          actorRole: session.user.role,
          orgId,
          action: 'ORG_MEMBER_ADDED',
          resourceType: 'organization',
          resourceId: orgId,
          ip,
          metadata: { memberId: target.id, role },
        },
        client,
      );
      return send(res, 200, { ok: true, member: { user_id: target.id, email: target.email, role } });
    });
  }

  const memberDelMatch = /^\/members\/([0-9a-f-]{36})$/i.exec(rest);
  if (memberDelMatch && req.method === 'DELETE') {
    const targetUserId = assertId(memberDelMatch[1], 'user id');
    return withUser(session.user, async (client) => {
      const orgRes = await client.query('select * from organizations where id = $1', [orgId]);
      if (!orgRes.rows[0]) throw new HttpError(404, 'Organization not found.', 'NOT_FOUND');
      const caller = await client.query('select role from org_members where org_id = $1 and user_id = $2', [orgId, session.user.id]);
      if (session.user.role !== 'ADMIN' && caller.rows[0]?.role !== 'ADMIN') {
        throw new HttpError(403, 'Only organization administrators can remove members.', 'FORBIDDEN');
      }
      const admins = await client.query("select user_id from org_members where org_id = $1 and role = 'ADMIN'", [orgId]);
      if (admins.rows.length <= 1 && admins.rows[0]?.user_id === targetUserId) {
        throw new HttpError(400, 'An organization must retain at least one administrator.', 'LAST_ORG_ADMIN');
      }
      await client.query('delete from org_members where org_id = $1 and user_id = $2', [orgId, targetUserId]);
      await audit(
        {
          actorId: session.user.id,
          actorRole: session.user.role,
          orgId,
          action: 'ORG_MEMBER_REMOVED',
          resourceType: 'organization',
          resourceId: orgId,
          ip,
          metadata: { memberId: targetUserId },
        },
        client,
      );
      return send(res, 200, { ok: true });
    });
  }

  throw new HttpError(404, 'Unknown organization route.', 'NOT_FOUND');
}
