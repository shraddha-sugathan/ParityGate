import { apiFetch, readJson } from './http';

export type VerificationResult = {
  success?: boolean;
  ok?: boolean;
  verification: {
    parity: boolean;
    status: string;
    message: string;
    cobol_output?: string;
    python_output?: string;
    differences?: string[];
    line_differences?: Array<{ line: number; cobol: string | null; python: string | null }>;
    total_differences?: number;
    likely_cause?: string;
    cobol_sha256?: string;
    python_sha256?: string;
    cobol_bytes?: number;
    python_bytes?: number;
    cobol_records?: number;
    python_records?: number;
    line_ending_mismatch?: boolean;
    trailing_newline_mismatch?: boolean;
    byte_differences?: Array<{ offset: number; cobol: number | null; python: number | null }>;
    line_difference_count?: number;
  };
  execution: {
    cobol: { success: boolean; stdout?: string; stderr?: string; execution_time?: number; error?: string; sandbox?: string; compile_errors?: string };
    python: { success: boolean; stdout?: string; stderr?: string; execution_time?: number; error?: string; sandbox?: string };
    runtimes?: { gnucobol?: string; python?: string } | null;
  };
  evidence: { evidence_id: string; evidence_file: string; run_id?: string; project_id?: string; generated_sha256?: string };
};

export type Project = {
  id: string;
  name: string;
  description: string;
  owner_id: string;
  org_id?: string | null;
  created_at: string;
  private: boolean;
  file_count?: number;
  used_bytes?: number;
  evidence_count?: number;
  role?: string;
};

export type ProjectFile = {
  id: string;
  project_id?: string;
  kind: 'COBOL' | 'PYTHON' | 'COPYBOOK' | 'DATA';
  original_filename: string;
  saved_filename: string;
  size: number;
  sha256: string;
  version: number;
  created_at: string;
  private: boolean;
  content?: string;
};

export type CobolFieldLayout = {
  level: number;
  name: string;
  pic: string;
  usage: string;
  offset: number;
  length: number;
  occurs: number;
  kind: 'packed' | 'decimal' | 'flag' | 'integer' | 'text';
  signed: boolean;
  decimalScale: number;
};

export type CobolAnalysisResponse = {
  ok: boolean;
  cobolFile: string | null;
  copybooks: string[];
  analysis: {
    recordWidth: number;
    fieldCount: number;
    fields: CobolFieldLayout[];
    supportedConstructs: string[];
    unsupportedDiagnostics: Array<{ code: string; severity: string; message: string }>;
  };
};

export type BackendAuditEvent = {
  id: string;
  action: string;
  resource_type?: string;
  resource_id?: string;
  project_id?: string;
  outcome: string;
  metadata?: Record<string, unknown>;
  created_at: string;
};

export type Organization = {
  id: string;
  name: string;
  created_by: string;
  created_at: string;
  member_role: 'ADMIN' | 'MEMBER';
  member_count?: number;
  project_count?: number;
};

/**
 * Active project identifier held in memory only for the signed-in session.
 * Cleared automatically on sign-out or session expiration so accounts never leak state.
 */
let activeProjectId: string | null = null;
let projectPromise: Promise<string> | null = null;

export function clearWorkspace() {
  activeProjectId = null;
  projectPromise = null;
}

export function getActiveProjectId(): string | null {
  return activeProjectId;
}

export function setActiveProject(projectId: string | null) {
  activeProjectId = projectId;
  projectPromise = projectId ? Promise.resolve(projectId) : null;
}

export async function listProjects(): Promise<Project[]> {
  const data = await readJson<{ projects: Project[] }>(await apiFetch('/api/projects'));
  return data.projects || [];
}

export async function createProject(name: string, description = '', orgId?: string): Promise<Project> {
  const data = await readJson<{ project: Project }>(
    await apiFetch('/api/projects', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name, description, ...(orgId ? { org_id: orgId } : {}) }),
    }),
  );
  setActiveProject(data.project.id);
  return data.project;
}

export async function deleteProject(projectId: string): Promise<void> {
  await readJson(await apiFetch(`/api/projects/${projectId}`, { method: 'DELETE' }));
  if (activeProjectId === projectId) {
    clearWorkspace();
  }
}

async function resolveProject(): Promise<string> {
  if (activeProjectId) return activeProjectId;
  const projects = await listProjects();
  if (projects.length) {
    activeProjectId = projects[0].id;
    return activeProjectId;
  }
  try {
    const created = await createProject('My workspace', 'Private modernization workspace');
    activeProjectId = created.id;
    return created.id;
  } catch {
    const again = await listProjects();
    if (again.length) {
      activeProjectId = again[0].id;
      return activeProjectId;
    }
    throw new Error('The workspace could not be created.');
  }
}

export function ensureProject(): Promise<string> {
  if (activeProjectId) return Promise.resolve(activeProjectId);
  if (!projectPromise) projectPromise = resolveProject();
  return projectPromise;
}

export async function getProjectContext(explicitId?: string): Promise<{ project: Project; permissions: Record<string, boolean> }> {
  const projectId = explicitId || (await ensureProject());
  const data = await readJson<{ project: Project & { permissions: Record<string, boolean> } }>(
    await apiFetch(`/api/projects/${projectId}`),
  );
  return { project: data.project, permissions: data.project.permissions || {} };
}

export async function getStorageUsage(explicitId?: string): Promise<{ usedBytes: number; quotaBytes: number; files: number }> {
  const projectId = explicitId || (await ensureProject());
  const data = await readJson<{ storage: { usedBytes: number; quotaBytes: number; files: number } }>(
    await apiFetch(`/api/projects/${projectId}/usage`),
  );
  return data.storage;
}

export async function uploadCobol(file: File, explicitId?: string) {
  const projectId = explicitId || (await ensureProject());
  const formData = new FormData();
  formData.append('file', file);
  const data = await readJson<{
    ok: boolean;
    reused: boolean;
    id: string;
    original_filename: string;
    saved_filename: string;
    size: number;
    kind: ProjectFile['kind'];
    sha256: string;
    version: number;
  }>(await apiFetch(`/api/projects/${projectId}/files`, { method: 'POST', body: formData }));
  return { ...data, success: true };
}

export async function verifyPrograms(savedFilename: string, generatedFilename: string, inputData: string, explicitId?: string) {
  const projectId = explicitId || (await ensureProject());
  return readJson<VerificationResult>(
    await apiFetch(`/api/projects/${projectId}/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ saved_filename: savedFilename, generated_filename: generatedFilename, input_data: inputData }),
    }),
  );
}

export type BatchVerifyCase = { name: string; input_data: string };
export type BatchVerifyResult = {
  ok: boolean;
  total: number;
  passed: number;
  failed: number;
  allPassed: boolean;
  results: Array<{
    name: string;
    evidence_id: string;
    run_id: string;
    verification: VerificationResult['verification'];
    execution: VerificationResult['execution'];
  }>;
};

export async function verifyBatch(
  savedFilename: string,
  generatedFilename: string,
  cases: BatchVerifyCase[],
  explicitId?: string,
): Promise<BatchVerifyResult> {
  const projectId = explicitId || (await ensureProject());
  return readJson<BatchVerifyResult>(
    await apiFetch(`/api/projects/${projectId}/verify-batch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ saved_filename: savedFilename, generated_filename: generatedFilename, cases }),
    }),
  );
}

export async function analyzeProject(explicitId?: string): Promise<CobolAnalysisResponse> {
  const projectId = explicitId || (await ensureProject());
  return readJson<CobolAnalysisResponse>(await apiFetch(`/api/projects/${projectId}/analyze`));
}

export type EvidenceRecord = {
  evidence_id: string;
  run_id?: string;
  parent_evidence_id?: string;
  repair_attempt?: number;
  timestamp: string;
  project_id?: string;
  source_file: string;
  generated_file: string;
  generated_sha256?: string;
  source_sha256?: string;
  input_sha256?: string;
  candidate_version?: number;
  invalidated_at?: string | null;
  input_data: string;
  verification: VerificationResult['verification'];
  execution: VerificationResult['execution'];
  repair_history?: Array<{ attempt: number; evidence_id?: string; generated_file?: string; parity: boolean; status: string; timestamp: string; error?: string }>;
  latest_verification?: VerificationResult['verification'];
  latest_generated_file?: string;
  review?: { decision: string; reviewer: string; comments?: string; reviewed_at: string } | null;
  reviews?: Array<{ decision: string; reviewer: string; comments?: string; reviewed_at: string }>;
};

export async function getEvidence(explicitId?: string) {
  const projectId = explicitId || (await ensureProject());
  return readJson<{ success?: boolean; ok?: boolean; total: number; evidence: EvidenceRecord[] }>(
    await apiFetch(`/api/projects/${projectId}/evidence`),
  );
}

export async function getAllProjectEvidence(): Promise<EvidenceRecord[]> {
  const projects = await listProjects();
  const batches = await Promise.all(
    projects.map((p) =>
      readJson<{ evidence: EvidenceRecord[] }>(apiFetch(`/api/projects/${p.id}/evidence?limit=50`) as unknown as Response).catch(async () => {
        const res = await apiFetch(`/api/projects/${p.id}/evidence?limit=50`);
        return readJson<{ evidence: EvidenceRecord[] }>(res);
      }),
    ),
  );
  return batches.flatMap((b) => b.evidence || []).sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
}

export async function submitReview(
  evidenceId: string,
  decision: 'APPROVED' | 'REJECTED',
  _reviewer: string,
  comments: string,
) {
  return readJson<{
    success?: boolean;
    ok?: boolean;
    evidence_id: string;
    review: { decision: string; reviewer: string; comments: string; reviewed_at: string };
  }>(
    await apiFetch(`/api/projects/evidence/${evidenceId}/review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ evidence_id: evidenceId, decision, comments }),
    }),
  );
}

export async function repairPrograms(
  savedFilename: string,
  generatedFilename: string,
  inputData: string,
  evidence: unknown,
  model: string,
  run: { run_id: string; parent_evidence_id: string; repair_attempt: number },
  explicitId?: string,
) {
  const projectId = explicitId || (await ensureProject());
  return readJson<VerificationResult & { generated_filename: string; generated_file_id: string; python_code: string }>(
    await apiFetch(`/api/projects/${projectId}/repair`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        saved_filename: savedFilename,
        generated_filename: generatedFilename,
        input_data: inputData,
        evidence,
        model,
        ...run,
      }),
    }),
  );
}

export async function listProjectFiles(explicitId?: string) {
  const projectId = explicitId || (await ensureProject());
  return readJson<{ success?: boolean; ok?: boolean; files: ProjectFile[] }>(await apiFetch(`/api/projects/${projectId}/files`));
}

export async function deleteProjectFile(fileId: string, explicitId?: string) {
  const projectId = explicitId || (await ensureProject());
  return readJson<{ ok: boolean; deleted: string }>(
    await apiFetch(`/api/projects/${projectId}/files/${fileId}`, { method: 'DELETE' }),
  );
}

export async function getDownloadUrl(fileId: string, explicitId?: string) {
  const projectId = explicitId || (await ensureProject());
  return readJson<{ ok: boolean; url: string; filename: string; expiresInMs: number }>(
    await apiFetch(`/api/projects/${projectId}/files/${fileId}/download-url`, { method: 'POST' }),
  );
}

export async function downloadProjectFile(fileId: string, filename: string, explicitId?: string) {
  const { url } = await getDownloadUrl(fileId, explicitId);
  const response = await apiFetch(url);
  if (!response.ok) throw new Error('The download link expired. Try again.');
  const blob = await response.blob();
  const link = document.createElement('a');
  const objectUrl = URL.createObjectURL(blob);
  link.href = objectUrl;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(objectUrl);
}

export async function getCachedTranslation(
  savedFilename: string,
  copybook: string,
  model: string,
  target: string,
  temperature: number,
  explicitId?: string,
) {
  const projectId = explicitId || (await ensureProject());
  return readJson<{
    success?: boolean;
    cached: boolean;
    generated_filename?: string;
    generated_file_id?: string;
    original_filename?: string;
    python_code?: string;
  }>(
    await apiFetch(`/api/projects/${projectId}/translation-cache`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'get', saved_filename: savedFilename, copybook, model, target, temperature }),
    }),
  );
}

export async function cacheTranslation(
  savedFilename: string,
  generatedFilename: string,
  copybook: string,
  model: string,
  target: string,
  temperature: number,
  explicitId?: string,
) {
  const projectId = explicitId || (await ensureProject());
  return readJson<{ ok: boolean; cached: boolean }>(
    await apiFetch(`/api/projects/${projectId}/translation-cache`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'set',
        saved_filename: savedFilename,
        generated_filename: generatedFilename,
        copybook,
        model,
        target,
        temperature,
      }),
    }),
  );
}

export async function savePythonCandidate(generatedFilename: string, pythonCode: string, explicitId?: string) {
  const projectId = explicitId || (await ensureProject());
  return readJson<{ ok: boolean; generated_filename: string; saved: boolean; evidenceInvalidated: boolean }>(
    await apiFetch(`/api/projects/${projectId}/files/${generatedFilename}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ generated_filename: generatedFilename, python_code: pythonCode }),
    }),
  );
}

export async function getUserAudit(): Promise<BackendAuditEvent[]> {
  const data = await readJson<{ events: BackendAuditEvent[] }>(await apiFetch('/api/auth/audit'));
  return data.events || [];
}

export async function listOrganizations(): Promise<Organization[]> {
  const data = await readJson<{ organizations: Organization[] }>(await apiFetch('/api/orgs'));
  return data.organizations || [];
}

export async function createOrganization(name: string): Promise<Organization> {
  const data = await readJson<{ organization: Organization }>(
    await apiFetch('/api/orgs', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name }),
    }),
  );
  return data.organization;
}

export type OrganizationMember = {
  user_id: string;
  email: string;
  role: 'ADMIN' | 'MEMBER';
  created_at?: string;
};

export async function getOrganizationDetails(orgId: string): Promise<{ organization: Organization; members: OrganizationMember[] }> {
  return readJson<{ organization: Organization; members: OrganizationMember[] }>(
    await apiFetch(`/api/orgs/${orgId}`),
  );
}

export async function addOrganizationMember(
  orgId: string,
  email: string,
  role: 'MEMBER' | 'ADMIN' = 'MEMBER',
): Promise<OrganizationMember> {
  const data = await readJson<{ member: OrganizationMember }>(
    await apiFetch(`/api/orgs/${orgId}/members`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, role }),
    }),
  );
  return data.member;
}

export async function removeOrganizationMember(orgId: string, userId: string): Promise<void> {
  await readJson(
    await apiFetch(`/api/orgs/${orgId}/members/${userId}`, {
      method: 'DELETE',
    }),
  );
}

export async function getSandboxStatus() {
  const response = await apiFetch('/api/health');
  const data = await response.json().catch(() => ({}));
  return data as {
    ok: boolean;
    database: string;
    sandbox: string;
    email?: { configured: boolean; provider: string; status: string };
  };
}
