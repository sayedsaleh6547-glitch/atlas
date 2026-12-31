import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  increment,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { CENTRAL_OWNER_EMAIL, INITIAL_AGENTS, INITIAL_KNOWLEDGE_DOCS } from './constants';
import { clip, LIMITS, makeDuplicateKey, sanitizeId } from './validation';
import type {
  AgentProfile,
  ApprovalActionType,
  ApprovalRequest,
  AuditLog,
  CloudFile,
  CustomerRecord,
  InvoiceRecord,
  KnowledgeDoc,
  Language,
  LeadRecord,
  PlanStep,
  RiskLevel,
  ScheduleJob,
  ServiceModuleKey,
  ServiceOutput,
  TaskPriority,
  TaskRecord,
  TaskStatus,
  ThemeMode,
  UserProfile,
} from '../types';

function makeDocId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return sanitizeId(`${prefix}-${Date.now().toString(36)}-${rand}`);
}

function sortByCreatedDesc<T extends { createdAt?: { toMillis?: () => number } }>(items: T[]): T[] {
  return [...items].sort((a, b) => {
    const ta = a.createdAt?.toMillis ? a.createdAt.toMillis() : 0;
    const tb = b.createdAt?.toMillis ? b.createdAt.toMillis() : 0;
    return tb - ta;
  });
}

export async function logAudit(
  ownerId: string,
  actorType: 'owner' | 'agent' | 'system',
  actorId: string,
  eventType: string,
  severity: 'info' | 'warning' | 'critical',
  summary: string,
  targetPath = ''
): Promise<void> {
  const id = makeDocId('log');
  try {
    await setDoc(doc(db, 'auditLogs', id), {
      ownerId,
      actorType,
      actorId: clip(actorId, LIMITS.SHORT_ID) || 'system',
      eventType: clip(eventType, 100) || 'event',
      severity,
      summary: clip(summary, 1000) || 'Action recorded',
      targetPath: clip(targetPath, 200),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `auditLogs/${id}`);
  }
}

export async function ensureUserProfile(user: User): Promise<UserProfile> {
  const ref = doc(db, 'users', user.uid);
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      return snap.data() as UserProfile;
    }
    const profile: UserProfile = {
      uid: user.uid,
      email: clip(user.email || 'owner@example.com', LIMITS.EMAIL),
      displayName: clip(user.displayName || user.email?.split('@')[0] || 'Owner', LIMITS.NAME),
      centralOwnerEmail: CENTRAL_OWNER_EMAIL,
      language: 'ar',
      theme: 'light',
      seededAgents: false,
      seededKnowledge: false,
      telegramConfigured: false,
      aiRequestsCount: 0,
    };
    await setDoc(ref, {
      ...profile,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return profile;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `users/${user.uid}`);
  }
}

export async function updateUserPrefs(
  uid: string,
  updates: Partial<{
    language: Language;
    theme: ThemeMode;
    seededAgents: boolean;
    seededKnowledge: boolean;
    telegramConfigured: boolean;
    centralOwnerEmail: string;
    displayName: string;
  }>
): Promise<void> {
  const ref = doc(db, 'users', uid);
  try {
    await updateDoc(ref, {
      ...updates,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `users/${uid}`);
  }
}

export async function bumpAiRequestCount(uid: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'users', uid), {
      aiRequestsCount: increment(1),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `users/${uid}`);
  }
}

// Generic scoped loader bounded with limit(...)
async function listOwned<T>(collectionName: string, uid: string, maxRows = 60): Promise<T[]> {
  try {
    const q = query(
      collection(db, collectionName),
      where('ownerId', '==', uid),
      limit(maxRows)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<T, 'id'>) }) as T);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, collectionName);
  }
}

export const fetchAgents = async (uid: string) =>
  listOwned<AgentProfile>('agents', uid, 50);

export const fetchTasks = async (uid: string) =>
  sortByCreatedDesc(await listOwned<TaskRecord>('tasks', uid, 60));

export const fetchApprovals = async (uid: string) =>
  sortByCreatedDesc(await listOwned<ApprovalRequest>('approvals', uid, 60));

export const fetchLeads = async (uid: string) =>
  sortByCreatedDesc(await listOwned<LeadRecord>('leads', uid, 80));

export const fetchCustomers = async (uid: string) =>
  sortByCreatedDesc(await listOwned<CustomerRecord>('customers', uid, 80));

export const fetchInvoices = async (uid: string) =>
  sortByCreatedDesc(await listOwned<InvoiceRecord>('invoices', uid, 80));

export const fetchKnowledge = async (uid: string) =>
  sortByCreatedDesc(await listOwned<KnowledgeDoc>('knowledge', uid, 60));

export const fetchFiles = async (uid: string) =>
  sortByCreatedDesc(await listOwned<CloudFile>('files', uid, 60));

export const fetchSchedules = async (uid: string) =>
  sortByCreatedDesc(await listOwned<ScheduleJob>('schedules', uid, 40));

export const fetchAuditLogs = async (uid: string) =>
  sortByCreatedDesc(await listOwned<AuditLog>('auditLogs', uid, 80));

export const fetchServiceOutputs = async (uid: string) =>
  sortByCreatedDesc(await listOwned<ServiceOutput>('serviceOutputs', uid, 50));

// Seed the 20 specialized agents once (explicit owner action or first setup button)
export async function seedTwentyAgents(uid: string): Promise<void> {
  const existing = await fetchAgents(uid);
  const existingCodes = new Set(existing.map((a) => a.code));
  const missing = INITIAL_AGENTS.filter((a) => !existingCodes.has(a.code));
  if (missing.length === 0) {
    await updateUserPrefs(uid, { seededAgents: true });
    return;
  }

  try {
    // Batch up to 10 docs per batch to stay comfortably within Firestore limits
    for (let i = 0; i < missing.length; i += 10) {
      const slice = missing.slice(i, i + 10);
      const batch = writeBatch(db);
      for (const a of slice) {
        const id = sanitizeId(`${uid.slice(0, 8)}-${a.code}`);
        batch.set(doc(db, 'agents', id), {
          ownerId: uid,
          code: a.code,
          nameAr: clip(a.nameAr, LIMITS.NAME),
          nameEn: clip(a.nameEn, LIMITS.NAME),
          roleAr: clip(a.roleAr, LIMITS.ROLE),
          roleEn: clip(a.roleEn, LIMITS.ROLE),
          category: a.category,
          permissions: a.permissions.slice(0, LIMITS.MAX_PERMISSIONS),
          requiresApprovalFor: a.requiresApprovalFor.slice(0, LIMITS.MAX_PERMISSIONS),
          systemPrompt: clip(a.systemPrompt, LIMITS.SYSTEM_PROMPT),
          status: 'ready',
          tasksCompleted: 0,
          tasksFailed: 0,
          isCustom: false,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    }
    await updateUserPrefs(uid, { seededAgents: true });
    await logAudit(uid, 'owner', uid, 'seed_agents', 'info', `Initialized ${missing.length} specialized ATLAS agents`, 'agents');
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'agents');
  }
}

export async function createCustomAgent(
  uid: string,
  input: Omit<AgentProfile, 'id' | 'ownerId' | 'createdAt' | 'updatedAt' | 'tasksCompleted' | 'tasksFailed'>
): Promise<string> {
  const code = sanitizeId(input.code).slice(0, LIMITS.CODE);
  const id = makeDocId('agent');
  try {
    await setDoc(doc(db, 'agents', id), {
      ownerId: uid,
      code,
      nameAr: clip(input.nameAr, LIMITS.NAME),
      nameEn: clip(input.nameEn, LIMITS.NAME),
      roleAr: clip(input.roleAr, LIMITS.ROLE),
      roleEn: clip(input.roleEn, LIMITS.ROLE),
      category: input.category,
      permissions: input.permissions.slice(0, LIMITS.MAX_PERMISSIONS),
      requiresApprovalFor: input.requiresApprovalFor.slice(0, LIMITS.MAX_PERMISSIONS),
      systemPrompt: clip(input.systemPrompt, LIMITS.SYSTEM_PROMPT),
      status: input.status,
      tasksCompleted: 0,
      tasksFailed: 0,
      isCustom: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await logAudit(uid, 'owner', uid, 'agent_created', 'info', `Created custom agent: ${input.nameAr}`, `agents/${id}`);
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `agents/${id}`);
  }
}

export async function updateAgentStatus(uid: string, agentId: string, status: 'ready' | 'busy' | 'paused'): Promise<void> {
  try {
    await updateDoc(doc(db, 'agents', agentId), {
      status,
      updatedAt: serverTimestamp(),
    });
    await logAudit(uid, 'owner', uid, 'agent_status', 'info', `Changed agent status to ${status}`, `agents/${agentId}`);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `agents/${agentId}`);
  }
}

export async function bumpAgentStats(agentId: string, success: boolean): Promise<void> {
  try {
    await updateDoc(doc(db, 'agents', agentId), {
      [success ? 'tasksCompleted' : 'tasksFailed']: increment(1),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `agents/${agentId}`);
  }
}

// Seed initial memory/skills once
export async function seedInitialKnowledge(uid: string): Promise<void> {
  try {
    const batch = writeBatch(db);
    for (const k of INITIAL_KNOWLEDGE_DOCS) {
      const id = sanitizeId(`${uid.slice(0, 8)}-${k.id}`);
      batch.set(doc(db, 'knowledge', id), {
        ownerId: uid,
        title: clip(k.title, LIMITS.TITLE),
        docType: k.docType,
        version: clip(k.version, LIMITS.VERSION),
        category: clip(k.category, LIMITS.CATEGORY),
        content: clip(k.content, LIMITS.CONTENT),
        tags: k.tags.slice(0, LIMITS.MAX_TAGS),
        securityReviewed: k.securityReviewed,
        approvedByOwner: k.approvedByOwner,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
    await updateUserPrefs(uid, { seededKnowledge: true });
    await logAudit(uid, 'system', 'atlas-core', 'seed_knowledge', 'info', 'Seeded initial governance memory & workflows', 'knowledge');
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'knowledge');
  }
}

// Tasks
export async function createTask(
  uid: string,
  payload: {
    title: string;
    prompt: string;
    language: Language;
    assignedAgentId: string;
    delegatedAgents: string[];
    planSteps: PlanStep[];
    status: TaskStatus;
    priority: TaskPriority;
    approvalRequired: boolean;
    checkpoint?: string;
    resultSummary?: string;
  }
): Promise<string> {
  const id = makeDocId('task');
  try {
    await setDoc(doc(db, 'tasks', id), {
      ownerId: uid,
      title: clip(payload.title, LIMITS.TITLE),
      prompt: clip(payload.prompt, LIMITS.PROMPT),
      language: payload.language,
      assignedAgentId: clip(payload.assignedAgentId, LIMITS.SHORT_ID),
      delegatedAgents: payload.delegatedAgents.slice(0, LIMITS.MAX_DELEGATED),
      planSteps: payload.planSteps.slice(0, LIMITS.MAX_STEPS),
      status: payload.status,
      priority: payload.priority,
      retryCount: 0,
      maxRetries: 3,
      checkpoint: clip(payload.checkpoint || 'Planned by ATLAS Core', LIMITS.CHECKPOINT),
      resultSummary: clip(payload.resultSummary || '', LIMITS.RESULT_SUMMARY),
      errorMessage: '',
      approvalRequired: payload.approvalRequired,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await logAudit(uid, 'agent', 'atlas-core', 'task_created', payload.approvalRequired ? 'warning' : 'info', `Created task: ${payload.title}`, `tasks/${id}`);
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `tasks/${id}`);
  }
}

export async function updateTaskRecord(
  taskId: string,
  updates: Partial<{
    status: TaskStatus;
    planSteps: PlanStep[];
    checkpoint: string;
    resultSummary: string;
    errorMessage: string;
    retryCount: number;
  }>
): Promise<void> {
  const sanitized: Record<string, unknown> = { updatedAt: serverTimestamp() };
  if (updates.status !== undefined) sanitized.status = updates.status;
  if (updates.planSteps !== undefined) sanitized.planSteps = updates.planSteps.slice(0, LIMITS.MAX_STEPS);
  if (updates.checkpoint !== undefined) sanitized.checkpoint = clip(updates.checkpoint, LIMITS.CHECKPOINT);
  if (updates.resultSummary !== undefined) sanitized.resultSummary = clip(updates.resultSummary, LIMITS.RESULT_SUMMARY);
  if (updates.errorMessage !== undefined) sanitized.errorMessage = clip(updates.errorMessage, LIMITS.ERROR_MESSAGE);
  if (updates.retryCount !== undefined) sanitized.retryCount = Math.max(0, Math.min(10, updates.retryCount));

  try {
    await updateDoc(doc(db, 'tasks', taskId), sanitized);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `tasks/${taskId}`);
  }
}

export async function deleteTaskRecord(uid: string, taskId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'tasks', taskId));
    await logAudit(uid, 'owner', uid, 'task_deleted', 'warning', `Deleted task ${taskId}`, `tasks/${taskId}`);
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `tasks/${taskId}`);
  }
}

// Approvals
export async function createApprovalRequest(
  uid: string,
  input: {
    title: string;
    actionType: ApprovalActionType;
    riskLevel: RiskLevel;
    requestedByAgentId: string;
    relatedTaskId: string;
    payloadSummary: string;
  }
): Promise<string> {
  const id = makeDocId('apr');
  try {
    await setDoc(doc(db, 'approvals', id), {
      ownerId: uid,
      title: clip(input.title, LIMITS.TITLE),
      actionType: input.actionType,
      riskLevel: input.riskLevel,
      requestedByAgentId: clip(input.requestedByAgentId, LIMITS.SHORT_ID),
      relatedTaskId: clip(input.relatedTaskId, LIMITS.SHORT_ID),
      payloadSummary: clip(input.payloadSummary, LIMITS.PAYLOAD_SUMMARY),
      decision: 'pending',
      decisionNote: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await logAudit(uid, 'agent', input.requestedByAgentId || 'atlas-core', 'approval_requested', input.riskLevel === 'critical' ? 'critical' : 'warning', `Approval requested: ${input.title}`, `approvals/${id}`);
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `approvals/${id}`);
  }
}

export async function decideApproval(
  uid: string,
  approvalId: string,
  decision: 'approved' | 'rejected',
  decisionNote: string
): Promise<void> {
  try {
    await updateDoc(doc(db, 'approvals', approvalId), {
      decision,
      decisionNote: clip(decisionNote, LIMITS.DECISION_NOTE),
      updatedAt: serverTimestamp(),
    });
    await logAudit(
      uid,
      'owner',
      uid,
      `approval_${decision}`,
      decision === 'approved' ? 'info' : 'warning',
      `Owner ${decision} request ${approvalId}: ${decisionNote || 'no note'}`,
      `approvals/${approvalId}`
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `approvals/${approvalId}`);
  }
}

// Leads
export async function createLeadRecord(
  uid: string,
  input: Omit<LeadRecord, 'id' | 'ownerId' | 'duplicateKey' | 'createdAt' | 'updatedAt'>
): Promise<string> {
  const id = makeDocId('lead');
  const duplicateKey = makeDuplicateKey(input.businessName, input.country);
  try {
    await setDoc(doc(db, 'leads', id), {
      ownerId: uid,
      businessName: clip(input.businessName, LIMITS.TITLE),
      sector: clip(input.sector, LIMITS.SECTOR),
      region: input.region,
      country: clip(input.country, LIMITS.COUNTRY),
      city: clip(input.city, LIMITS.CITY),
      contactInfo: clip(input.contactInfo, LIMITS.CONTACT),
      sourceUrl: clip(input.sourceUrl, LIMITS.URL),
      evidenceNotes: clip(input.evidenceNotes, LIMITS.EVIDENCE),
      status: input.status,
      score: Math.max(0, Math.min(100, Number(input.score) || 0)),
      proposalDraft: clip(input.proposalDraft, LIMITS.PROPOSAL),
      draftMessage: clip(input.draftMessage, LIMITS.DRAFT_MESSAGE),
      duplicateKey,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await logAudit(uid, 'owner', uid, 'lead_created', 'info', `Added lead: ${input.businessName}`, `leads/${id}`);
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `leads/${id}`);
  }
}

export async function updateLeadRecord(
  leadId: string,
  updates: Partial<Omit<LeadRecord, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>>
): Promise<void> {
  const sanitized: Record<string, unknown> = { updatedAt: serverTimestamp() };
  if (updates.status !== undefined) sanitized.status = updates.status;
  if (updates.score !== undefined) sanitized.score = Math.max(0, Math.min(100, Number(updates.score) || 0));
  if (updates.proposalDraft !== undefined) sanitized.proposalDraft = clip(updates.proposalDraft, LIMITS.PROPOSAL);
  if (updates.draftMessage !== undefined) sanitized.draftMessage = clip(updates.draftMessage, LIMITS.DRAFT_MESSAGE);
  if (updates.evidenceNotes !== undefined) sanitized.evidenceNotes = clip(updates.evidenceNotes, LIMITS.EVIDENCE);

  try {
    await updateDoc(doc(db, 'leads', leadId), sanitized);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `leads/${leadId}`);
  }
}

export async function deleteLeadRecord(uid: string, leadId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'leads', leadId));
    await logAudit(uid, 'owner', uid, 'lead_deleted', 'warning', `Deleted lead ${leadId}`, `leads/${leadId}`);
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `leads/${leadId}`);
  }
}

// Customers
export async function createCustomerRecord(
  uid: string,
  input: Omit<CustomerRecord, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
): Promise<string> {
  const id = makeDocId('cust');
  try {
    await setDoc(doc(db, 'customers', id), {
      ownerId: uid,
      businessName: clip(input.businessName, LIMITS.TITLE),
      contactName: clip(input.contactName, LIMITS.NAME),
      sector: clip(input.sector, LIMITS.SECTOR),
      country: clip(input.country, LIMITS.COUNTRY),
      phone: clip(input.phone, LIMITS.PHONE),
      email: clip(input.email, LIMITS.EMAIL),
      status: input.status,
      notes: clip(input.notes, LIMITS.NOTES),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await logAudit(uid, 'owner', uid, 'customer_created', 'info', `Added customer: ${input.businessName}`, `customers/${id}`);
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `customers/${id}`);
  }
}

export async function deleteCustomerRecord(uid: string, customerId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'customers', customerId));
    await logAudit(uid, 'owner', uid, 'customer_deleted', 'warning', `Deleted customer ${customerId}`, `customers/${customerId}`);
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `customers/${customerId}`);
  }
}

// Invoices / Ledger
export async function createInvoiceRecord(
  uid: string,
  input: Omit<InvoiceRecord, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
): Promise<string> {
  const id = makeDocId('inv');
  try {
    await setDoc(doc(db, 'invoices', id), {
      ownerId: uid,
      customerId: clip(input.customerId, LIMITS.SHORT_ID),
      customerName: clip(input.customerName, LIMITS.TITLE),
      title: clip(input.title, LIMITS.TITLE),
      recordType: input.recordType,
      amount: Math.max(0, Number(input.amount) || 0),
      currency: input.currency,
      status: input.status,
      dueDate: clip(input.dueDate, LIMITS.DUE_DATE),
      notes: clip(input.notes, LIMITS.INVOICE_NOTES),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await logAudit(uid, 'owner', uid, 'invoice_created', 'info', `Logged ${input.recordType}: ${input.title} (${input.amount} ${input.currency})`, `invoices/${id}`);
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `invoices/${id}`);
  }
}

export async function updateInvoiceStatus(invoiceId: string, status: InvoiceRecord['status']): Promise<void> {
  try {
    await updateDoc(doc(db, 'invoices', invoiceId), {
      status,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `invoices/${invoiceId}`);
  }
}

export async function deleteInvoiceRecord(uid: string, invoiceId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'invoices', invoiceId));
    await logAudit(uid, 'owner', uid, 'invoice_deleted', 'warning', `Deleted financial record ${invoiceId}`, `invoices/${invoiceId}`);
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `invoices/${invoiceId}`);
  }
}

// Knowledge & Skills
export async function createKnowledgeDoc(
  uid: string,
  input: Omit<KnowledgeDoc, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
): Promise<string> {
  const id = makeDocId('kb');
  try {
    await setDoc(doc(db, 'knowledge', id), {
      ownerId: uid,
      title: clip(input.title, LIMITS.TITLE),
      docType: input.docType,
      version: clip(input.version || '1.0.0', LIMITS.VERSION),
      category: clip(input.category, LIMITS.CATEGORY),
      content: clip(input.content, LIMITS.CONTENT),
      tags: input.tags.slice(0, LIMITS.MAX_TAGS).map((t) => clip(t, 40)).filter(Boolean),
      securityReviewed: input.securityReviewed,
      approvedByOwner: input.approvedByOwner,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await logAudit(uid, 'owner', uid, 'knowledge_created', 'info', `Saved ${input.docType}: ${input.title}`, `knowledge/${id}`);
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `knowledge/${id}`);
  }
}

export async function deleteKnowledgeDoc(uid: string, docId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'knowledge', docId));
    await logAudit(uid, 'owner', uid, 'knowledge_deleted', 'warning', `Deleted knowledge item ${docId}`, `knowledge/${docId}`);
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `knowledge/${docId}`);
  }
}

// Cloud Files
export async function createCloudFile(
  uid: string,
  input: Omit<CloudFile, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
): Promise<string> {
  const id = makeDocId('file');
  try {
    await setDoc(doc(db, 'files', id), {
      ownerId: uid,
      fileName: clip(input.fileName, LIMITS.FILE_NAME),
      category: input.category,
      storageProvider: input.storageProvider,
      mimeType: clip(input.mimeType, LIMITS.MIME),
      sizeBytes: Math.max(0, Math.min(500000000, Number(input.sizeBytes) || 0)),
      contentText: clip(input.contentText, LIMITS.FILE_CONTENT),
      externalUrl: clip(input.externalUrl, LIMITS.URL),
      version: clip(input.version || '1.0', LIMITS.VERSION),
      checksum: clip(input.checksum, LIMITS.CHECKSUM),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await logAudit(uid, 'owner', uid, 'file_saved', 'info', `Stored cloud file: ${input.fileName}`, `files/${id}`);
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `files/${id}`);
  }
}

export async function deleteCloudFile(uid: string, fileId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'files', fileId));
    await logAudit(uid, 'owner', uid, 'file_deleted', 'warning', `Deleted cloud file ${fileId}`, `files/${fileId}`);
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `files/${fileId}`);
  }
}

// Schedules
export async function createScheduleJob(
  uid: string,
  input: Omit<ScheduleJob, 'id' | 'ownerId' | 'lastRunStatus' | 'runCount' | 'createdAt' | 'updatedAt'>
): Promise<string> {
  const id = makeDocId('sch');
  try {
    await setDoc(doc(db, 'schedules', id), {
      ownerId: uid,
      title: clip(input.title, LIMITS.TITLE),
      description: clip(input.description, 1000),
      agentId: clip(input.agentId, LIMITS.SHORT_ID),
      prompt: clip(input.prompt, 3000),
      cadence: input.cadence,
      nextRunLabel: clip(input.nextRunLabel, 120),
      enabled: input.enabled,
      lastRunStatus: 'never',
      runCount: 0,
      requiresApproval: input.requiresApproval,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await logAudit(uid, 'owner', uid, 'schedule_created', 'info', `Scheduled workflow: ${input.title}`, `schedules/${id}`);
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `schedules/${id}`);
  }
}

export async function updateScheduleJob(
  scheduleId: string,
  updates: Partial<{
    enabled: boolean;
    lastRunStatus: ScheduleJob['lastRunStatus'];
    runCount: number;
  }>
): Promise<void> {
  try {
    await updateDoc(doc(db, 'schedules', scheduleId), {
      ...updates,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `schedules/${scheduleId}`);
  }
}

export async function deleteScheduleJob(uid: string, scheduleId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'schedules', scheduleId));
    await logAudit(uid, 'owner', uid, 'schedule_deleted', 'warning', `Deleted schedule ${scheduleId}`, `schedules/${scheduleId}`);
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `schedules/${scheduleId}`);
  }
}

// Service Module Outputs
export async function createServiceOutput(
  uid: string,
  input: {
    moduleKey: ServiceModuleKey;
    title: string;
    inputPrompt: string;
    outputText: string;
    agentId: string;
  }
): Promise<string> {
  const id = makeDocId('srv');
  try {
    await setDoc(doc(db, 'serviceOutputs', id), {
      ownerId: uid,
      moduleKey: input.moduleKey,
      title: clip(input.title, LIMITS.TITLE),
      inputPrompt: clip(input.inputPrompt, LIMITS.PROMPT),
      outputText: clip(input.outputText, LIMITS.CONTENT),
      agentId: clip(input.agentId, LIMITS.SHORT_ID),
      status: 'draft',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await logAudit(uid, 'agent', input.agentId || 'atlas-service', 'service_output', 'info', `Generated draft for ${input.moduleKey}: ${input.title}`, `serviceOutputs/${id}`);
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `serviceOutputs/${id}`);
  }
}

export async function deleteServiceOutput(uid: string, outputId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'serviceOutputs', outputId));
    await logAudit(uid, 'owner', uid, 'service_output_deleted', 'warning', `Deleted service draft ${outputId}`, `serviceOutputs/${outputId}`);
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `serviceOutputs/${outputId}`);
  }
}
