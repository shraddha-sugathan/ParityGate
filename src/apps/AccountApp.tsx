import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../auth/AuthContext';
import { apiFetch, readJson } from '../services/http';
import {
  addOrganizationMember,
  createOrganization,
  getOrganizationDetails,
  listOrganizations,
  removeOrganizationMember,
  type Organization,
  type OrganizationMember,
} from '../services/paritygate';
import Glyph from '../components/Glyph';
import { Chip, Eyebrow, Field, MetaRow, Panel, Stat } from '../components/ui';

type AccountResponse = {
  user: { id: string; email: string; role: string; emailVerified: boolean; createdAt?: string; aiConsent?: boolean };
  storage: { usedBytes: number; quotaBytes: number; projects: number };
  mailMode: string;
};

type Session = { id: string; created_at: string; last_seen_at: string; expires_at: string; ip?: string; user_agent?: string; current: boolean };
type AuditEvent = { id: string; action: string; outcome: string; created_at: string; project_id?: string };

const formatBytes = (bytes: number) => {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
};

export default function AccountApp() {
  const { user, logout, setUser, refreshUser } = useAuth();
  const [account, setAccount] = useState<AccountResponse | null>(null);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [events, setEvents] = useState<AuditEvent[]>([]);
  const [sandbox, setSandbox] = useState<{ database: string; sandbox: string } | null>(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [deletePassword, setDeletePassword] = useState('');
  const [orgs, setOrgs] = useState<Organization[]>([]);
  const [selectedOrgId, setSelectedOrgId] = useState('');
  const [orgMembers, setOrgMembers] = useState<OrganizationMember[]>([]);
  const [newOrgName, setNewOrgName] = useState('');
  const [memberEmail, setMemberEmail] = useState('');
  const [memberRole, setMemberRole] = useState<'MEMBER' | 'ADMIN'>('MEMBER');

  const refreshOrgMembers = useCallback(async (orgId: string) => {
    if (!orgId) {
      setOrgMembers([]);
      return;
    }
    try {
      const details = await getOrganizationDetails(orgId);
      setOrgMembers(details.members || []);
    } catch {
      setOrgMembers([]);
    }
  }, []);

  const refresh = useCallback(async () => {
    try {
      const [data, sessionList, audit, orgList] = await Promise.all([
        readJson<AccountResponse>(await apiFetch('/api/auth/account')),
        readJson<{ sessions: Session[] }>(await apiFetch('/api/auth/sessions')),
        readJson<{ events: AuditEvent[] }>(await apiFetch('/api/auth/audit')),
        listOrganizations().catch(() => [] as Organization[]),
      ]);
      setAccount(data);
      setSessions(sessionList.sessions);
      setEvents(audit.events.slice(0, 12));
      setOrgs(orgList);
      const nextOrgId = orgList.some((o) => o.id === selectedOrgId) ? selectedOrgId : (orgList[0]?.id || '');
      if (nextOrgId !== selectedOrgId) setSelectedOrgId(nextOrgId);
      if (nextOrgId) void refreshOrgMembers(nextOrgId);
      const health = await apiFetch('/api/health');
      setSandbox((await health.json().catch(() => null)) as { database: string; sandbox: string } | null);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not load account details.');
    }
  }, [selectedOrgId, refreshOrgMembers]);

  const handleCreateOrg = async () => {
    if (!newOrgName.trim()) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const created = await createOrganization(newOrgName.trim());
      setNewOrgName('');
      setSelectedOrgId(created.id);
      await refresh();
      await refreshOrgMembers(created.id);
      setMessage(`Organization "${created.name}" created.`);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not create organization.');
    } finally {
      setBusy(false);
    }
  };

  const handleAddMember = async () => {
    if (!selectedOrgId || !memberEmail.trim()) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await addOrganizationMember(selectedOrgId, memberEmail.trim(), memberRole);
      setMemberEmail('');
      await refreshOrgMembers(selectedOrgId);
      await refresh();
      setMessage('Organization member updated.');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not add organization member.');
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveMember = async (targetUserId: string) => {
    if (!selectedOrgId) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await removeOrganizationMember(selectedOrgId, targetUserId);
      await refreshOrgMembers(selectedOrgId);
      await refresh();
      setMessage('Member removed from organization.');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not remove member.');
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const toggleAiConsent = async () => {
    if (!account) return;
    setBusy(true);
    setError('');
    try {
      const data = await readJson<{ user: { aiConsent?: boolean; emailVerified: boolean; role: string; id: string; email: string } }>(
        await apiFetch('/api/auth/account', {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ aiConsent: !account.user.aiConsent }),
        }),
      );
      setAccount({ ...account, user: { ...account.user, aiConsent: Boolean(data.user.aiConsent) } });
      if (user) setUser({ ...user, aiConsent: Boolean(data.user.aiConsent) });
      setMessage(data.user.aiConsent ? 'AI processing enabled.' : 'AI processing disabled. Translation and repair are blocked.');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not update consent.');
    } finally {
      setBusy(false);
    }
  };

  const changePassword = async () => {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await readJson(
        await apiFetch('/api/auth/password/change', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ currentPassword, newPassword }),
        }),
      );
      setCurrentPassword('');
      setNewPassword('');
      setMessage('Password changed. Other sessions were signed out.');
      await refreshUser();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not change the password.');
    } finally {
      setBusy(false);
    }
  };

  const revokeSession = async (id: string) => {
    try {
      await apiFetch(`/api/auth/sessions/${id}`, { method: 'DELETE' });
      await refresh();
      setMessage('Session revoked.');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not revoke the session.');
    }
  };

  const deleteAccount = async () => {
    if (!window.confirm('Delete your account, projects, files, candidates and evidence? This cannot be undone.')) return;
    setBusy(true);
    setError('');
    try {
      await apiFetch('/api/auth/account', {
        method: 'DELETE',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ password: deletePassword }),
      });
      await logout();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not delete the account.');
      setBusy(false);
    }
  };

  const resendVerification = async () => {
    try {
      const data = await readJson<{ message?: string; alreadyVerified?: boolean }>(
        await apiFetch('/api/auth/verify-email/resend', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }),
      );
      setMessage(data.message || 'Verification email sent.');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not resend the verification email.');
    }
  };

  const usedPercent = account ? Math.min(100, Math.round((account.storage.usedBytes / account.storage.quotaBytes) * 100)) : 0;

  return (
    <div className="surface-pad">
      <header className="surface-head compact">
        <div>
          <Eyebrow red>ACCOUNT · SESSION · PRIVACY</Eyebrow>
          <h1>Your account and private data.</h1>
          <p className="surface-lede">
            Every project, file, candidate and evidence record belongs to your account. Access is checked by the server on
            every request.
          </p>
        </div>
        <div className="surface-head-side">
          <Chip tone={user?.emailVerified ? 'ok' : 'warn'}>{user?.emailVerified ? 'EMAIL VERIFIED' : 'EMAIL UNVERIFIED'}</Chip>
          <MetaRow items={[['ROLE', user?.role || '—'], ['PROJECTS', String(account?.storage.projects ?? '—')]]} />
        </div>
      </header>

      {error ? <div className="banner banner-warn" role="alert">{error}</div> : null}
      {message ? <div className="banner" role="status">{message}</div> : null}

      <div className="settings-grid">
        <div className="stack">
          <Panel title="Identity" meta="PRIVATE TO YOUR ACCOUNT">
            <MetaRow
              items={[
                ['EMAIL', user?.email || '—'],
                ['ROLE', user?.role || '—'],
                ['MEMBER SINCE', account?.user.createdAt ? new Date(account.user.createdAt).toLocaleDateString() : '—'],
                ['EMAIL VERIFIED', user?.emailVerified ? 'yes' : 'no'],
              ]}
            />
            {!user?.emailVerified && (
              <div className="settings-actions">
                <button className="btn btn-outline sm" onClick={() => void resendVerification()}>
                  Resend verification email
                </button>
              </div>
            )}
            <div className="settings-actions">
              <button className="btn btn-red sm" onClick={() => void logout()}>
                Sign out
              </button>
            </div>
          </Panel>

          <Panel
            title="Confidential code and Google Gemini"
            meta="EXPLICIT CONSENT"
            action={<Chip tone={account?.user.aiConsent ? 'ok' : 'warn'}>{account?.user.aiConsent ? 'ENABLED' : 'DISABLED'}</Chip>}
          >
            <p className="panel-note">
              When enabled, the COBOL source, copybooks and mismatch output of a project you own are sent to Google
              Gemini for translation or repair. Nothing is sent automatically. Verification runs stay on this server.
            </p>
            <button className="btn btn-outline sm" onClick={() => void toggleAiConsent()} disabled={busy}>
              {account?.user.aiConsent ? 'Disable AI processing' : 'Enable AI processing'}
            </button>
          </Panel>

          <Panel title="Storage" meta="QUOTA AND RETENTION">
            <div className="range-row">
              <div className="storage-bar" aria-hidden="true">
                <span style={{ width: `${usedPercent}%` }} />
              </div>
              <span className="range-value">{usedPercent}%</span>
            </div>
            <MetaRow
              items={[
                ['USED', formatBytes(account?.storage.usedBytes ?? 0)],
                ['QUOTA', formatBytes(account?.storage.quotaBytes ?? 0)],
                ['EVIDENCE RETENTION', '365 days (configurable)'],
              ]}
            />
            <p className="panel-note">Deleting a project removes its files, candidates, cache entries and evidence.</p>
          </Panel>

          <Panel title="Organizations & team access" meta={`${orgs.length} ORGANIZATION${orgs.length === 1 ? '' : 'S'}`}>
            <div className="project-bar">
              <label className="field" style={{ flex: 1 }}>
                <span className="field-label">NEW ORGANIZATION</span>
                <div className="button-row" style={{ marginTop: 0 }}>
                  <input
                    type="text"
                    placeholder="e.g. Core Banking Modernization"
                    value={newOrgName}
                    onChange={(e) => setNewOrgName(e.target.value)}
                    aria-label="New organization name"
                  />
                  <button
                    type="button"
                    className="btn btn-outline sm"
                    disabled={busy || !newOrgName.trim()}
                    onClick={() => void handleCreateOrg()}
                  >
                    Create org
                  </button>
                </div>
              </label>
              {orgs.length > 0 ? (
                <label className="field" style={{ flex: 1 }}>
                  <span className="field-label">ACTIVE ORGANIZATION</span>
                  <select
                    value={selectedOrgId}
                    onChange={(e) => {
                      setSelectedOrgId(e.target.value);
                      void refreshOrgMembers(e.target.value);
                    }}
                    aria-label="Select organization"
                  >
                    {orgs.map((org) => (
                      <option key={org.id} value={org.id}>
                        {org.name} ({org.member_role})
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}
            </div>

            {selectedOrgId ? (
              <div className="stack" style={{ marginTop: 12 }}>
                <div className="project-bar">
                  <Field label="Invite existing user by email" style={{ flex: 2 }}>
                    <input
                      type="email"
                      placeholder="colleague@company.com"
                      value={memberEmail}
                      onChange={(e) => setMemberEmail(e.target.value)}
                    />
                  </Field>
                  <Field label="Role" style={{ flex: 1 }}>
                    <select value={memberRole} onChange={(e) => setMemberRole(e.target.value as 'MEMBER' | 'ADMIN')}>
                      <option value="MEMBER">MEMBER</option>
                      <option value="ADMIN">ADMIN</option>
                    </select>
                  </Field>
                  <div className="field" style={{ alignSelf: 'end' }}>
                    <button
                      type="button"
                      className="btn btn-red sm"
                      disabled={busy || !memberEmail.trim()}
                      onClick={() => void handleAddMember()}
                    >
                      Add / Update
                    </button>
                  </div>
                </div>
                {orgMembers.length > 0 ? (
                  <div className="table-wrap">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>MEMBER</th>
                          <th>ROLE</th>
                          <th>ACTION</th>
                        </tr>
                      </thead>
                      <tbody>
                        {orgMembers.map((m) => (
                          <tr key={m.user_id}>
                            <td>{m.email}</td>
                            <td>
                              <Chip tone={m.role === 'ADMIN' ? 'red' : 'neutral'}>{m.role}</Chip>
                            </td>
                            <td>
                              <button
                                type="button"
                                className="btn btn-ghost sm"
                                disabled={busy}
                                onClick={() => void handleRemoveMember(m.user_id)}
                              >
                                Remove
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="panel-note">No member list loaded for this organization.</p>
                )}
              </div>
            ) : (
              <p className="panel-note">Create an organization to share modernization projects cleanly across team members via PostgreSQL Row-Level Security.</p>
            )}
          </Panel>

          <Panel title="Change password" meta="OTHER SESSIONS ARE SIGNED OUT">
            <div className="config-grid">
              <Field label="Current password">
                <input type="password" value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} autoComplete="current-password" />
              </Field>
              <Field label="New password" hint="Twelve characters or more, with a letter and a number.">
                <input type="password" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} autoComplete="new-password" />
              </Field>
            </div>
            <div className="settings-actions">
              <button className="btn btn-outline sm" disabled={busy || !currentPassword || !newPassword} onClick={() => void changePassword()}>
                Update password
              </button>
            </div>
          </Panel>
        </div>

        <aside className="stack">
          <div className="rail-card">
            <span className="rail-kicker">ACTIVE SESSIONS</span>
            <ul className="rail-list">
              {sessions.map((session) => (
                <li key={session.id}>
                  <strong>{session.current ? 'This session' : new Date(session.created_at).toLocaleString()}</strong>
                  <br />
                  <em>{session.ip || 'unknown address'}</em>
                  {!session.current && (
                    <button className="link-btn" onClick={() => void revokeSession(session.id)}>
                      Revoke
                    </button>
                  )}
                </li>
              ))}
              {!sessions.length && <li>No active sessions.</li>}
            </ul>
          </div>

          <div className="rail-card">
            <span className="rail-kicker">RECENT SECURITY EVENTS</span>
            <ul className="rail-list">
              {events.map((event) => (
                <li key={event.id}>
                  {event.action} · {event.outcome} · {new Date(event.created_at).toLocaleTimeString()}
                </li>
              ))}
              {!events.length && <li>No events recorded yet.</li>}
            </ul>
          </div>

          <div className="rail-card">
            <span className="rail-kicker">SERVER</span>
            <MetaRow
              items={[
                ['DATABASE', sandbox?.database || 'unknown'],
                ['EXECUTION SANDBOX', sandbox?.sandbox || 'unknown'],
                ['EMAIL TRANSPORT', account?.mailMode || 'unknown'],
              ]}
            />
          </div>

          <div className="rail-card rail-warn">
            <span className="rail-kicker">
              <Glyph name="warn" size={12} /> DELETE ACCOUNT
            </span>
            <p className="rail-sub">This removes your account, projects, files, candidates, evidence and cache entries.</p>
            <input
              type="password"
              className="text-input"
              placeholder="Confirm your password"
              value={deletePassword}
              onChange={(event) => setDeletePassword(event.target.value)}
            />
            <button className="btn btn-red sm" disabled={!deletePassword || busy} onClick={() => void deleteAccount()}>
              Delete my account
            </button>
          </div>
        </aside>
      </div>
    </div>
  );
}
