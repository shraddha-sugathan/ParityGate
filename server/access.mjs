import { HttpError } from './http.mjs';

/**
 * Authorization is always resolved from the database, never from request data.
 * A caller cannot upgrade its own role: roles live on the user row and project
 * grants live in project_access.
 */
export async function loadProject(client, projectId, user) {
  const result = await client.query(
    'select * from projects where id = $1 and deleted_at is null',
    [projectId],
  );
  const project = result.rows[0];
  // RLS already hides other users' projects. Return the same 404 either way so
  // the API does not reveal whether an identifier exists.
  if (!project) throw new HttpError(404, 'Project not found.', 'NOT_FOUND');
  return project;
}

export async function projectPermissions(client, project, user) {
  if (user.role === 'ADMIN') {
    return { owner: false, admin: true, read: true, write: true, review: true, manage: true, grant: null, orgRole: null };
  }
  if (project.owner_id === user.id) {
    return { owner: true, admin: false, read: true, write: true, review: true, manage: true, grant: null, orgRole: null };
  }
  let orgRole = null;
  if (project.org_id) {
    const orgRes = await client.query('select role from org_members where org_id = $1 and user_id = $2', [
      project.org_id,
      user.id,
    ]);
    orgRole = orgRes.rows[0]?.role || null;
  }
  const result = await client.query('select role from project_access where project_id = $1 and user_id = $2', [
    project.id,
    user.id,
  ]);
  const grant = result.rows[0]?.role || null;
  const orgAdmin = orgRole === 'ADMIN';
  const orgMember = orgRole === 'MEMBER' || orgAdmin;
  const reviewer =
    orgAdmin ||
    (grant === 'REVIEWER' && ['REVIEWER', 'ADMIN'].includes(user.role));
  return {
    owner: false,
    admin: false,
    read: Boolean(grant || orgMember),
    write: orgAdmin,
    review: reviewer,
    manage: orgAdmin,
    grant,
    orgRole,
  };
}

export async function requireProject(client, projectId, user, need = 'read') {
  if (typeof projectId !== 'string' || !/^[0-9a-f-]{36}$/i.test(projectId)) {
    throw new HttpError(400, 'Invalid project identifier.', 'BAD_ID');
  }
  const project = await loadProject(client, projectId, user);
  const permissions = await projectPermissions(client, project, user);
  if (!permissions[need]) {
    throw new HttpError(
      permissions.read ? 403 : 404,
      permissions.read
        ? 'Your account does not have permission for this action in this project.'
        : 'Project not found.',
      permissions.read ? 'FORBIDDEN' : 'NOT_FOUND',
    );
  }
  return { project, permissions };
}

export async function loadFile(client, projectId, fileId) {
  if (typeof fileId !== 'string' || !/^[0-9a-f-]{36}$/i.test(fileId)) {
    throw new HttpError(400, 'Invalid file identifier.', 'BAD_ID');
  }
  const result = await client.query(
    'select * from files where id = $1 and project_id = $2 and deleted_at is null',
    [fileId, projectId],
  );
  if (!result.rows[0]) throw new HttpError(404, 'File not found.', 'NOT_FOUND');
  return result.rows[0];
}
