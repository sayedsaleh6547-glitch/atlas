import crypto from 'node:crypto';
import {
  ComputerApprovalStore,
  ComputerPolicyError,
  assessCommand,
  assertPublicHttpUrl,
  resolveComputerPath,
  type ComputerApprovalRecord,
} from './policy.ts';
import type {
  ComputerApprovalDecisionInfo,
  ComputerArtifact,
  ComputerCommandExecution,
  ComputerCommandRequest,
  ComputerFileEntry,
  ComputerPageReadResult,
  ComputerProvider,
  ComputerProviderStatus,
  ComputerReadResult,
  ComputerRuntime,
  ComputerSessionCreateOptions,
  ComputerSessionInfo,
  ComputerWriteResult,
} from './types.ts';

const MAX_FILE_BYTES = 256_000;
const MAX_ARTIFACT_BYTES = 4_000_000;
const DEFAULT_ARTIFACT_PREVIEW_BYTES = 1_500_000;
const DEFAULT_SESSION_TIMEOUT_MS = 600_000;

export class ComputerUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ComputerUnavailableError';
  }
}

export class ComputerNotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ComputerNotFoundError';
  }
}

export interface ComputerActionOutcome {
  ok: boolean;
  action: string;
  sessionId: string;
  at: string;
  url?: string;
  title?: string;
  text?: string;
  textLength?: number;
  truncated?: boolean;
  httpStatus?: number | null;
  browser?: string;
  command?: ComputerCommandExecution;
  artifact?: ComputerArtifact;
  requiresApproval?: boolean;
  approval?: ComputerApprovalDecisionInfo;
  reason?: string;
  error?: string;
}

interface ComputerSessionRecord {
  id: string;
  ownerUid: string;
  createdAt: number;
  lastUsedAt: number;
  expiresAt: number;
  runtime: ComputerRuntime;
  artifacts: Map<string, ComputerArtifact & { bytes?: Buffer }>;
  desktopControlApprovedAt?: number;
}

export interface ComputerManagerOptions {
  provider: ComputerProvider;
  approvals?: ComputerApprovalStore;
  now?: () => number;
  maxSessionsPerOwner?: number;
  maxSessionsTotal?: number;
  idleTimeoutMs?: number;
  sessionTimeoutMs?: number;
  defaultCommandTimeoutMs?: number;
  maxFileBytes?: number;
  maxArtifactsPerSession?: number;
}

export interface ComputerStatusReport extends ComputerProviderStatus {
  activeSessions: number;
  maxSessionsPerOwner: number;
  maxSessionsTotal: number;
  idleTimeoutMs: number;
  sessionTimeoutMs: number;
  defaultCommandTimeoutMs: number;
  maxFileBytes: number;
}

export class ComputerManager {
  private readonly provider: ComputerProvider;
  private readonly approvals: ComputerApprovalStore;
  private readonly now: () => number;
  private readonly maxSessionsPerOwner: number;
  private readonly maxSessionsTotal: number;
  private readonly idleTimeoutMs: number;
  private readonly sessionTimeoutMs: number;
  private readonly defaultCommandTimeoutMs: number;
  private readonly maxFileBytes: number;
  private readonly maxArtifactsPerSession: number;
  private readonly sessions = new Map<string, ComputerSessionRecord>();

  constructor(options: ComputerManagerOptions) {
    this.provider = options.provider;
    this.approvals = options.approvals ?? new ComputerApprovalStore();
    this.now = options.now ?? (() => Date.now());
    this.maxSessionsPerOwner = options.maxSessionsPerOwner ?? 1;
    this.maxSessionsTotal = options.maxSessionsTotal ?? 4;
    this.idleTimeoutMs = options.idleTimeoutMs ?? 15 * 60_000;
    this.sessionTimeoutMs = options.sessionTimeoutMs ?? DEFAULT_SESSION_TIMEOUT_MS;
    this.defaultCommandTimeoutMs = options.defaultCommandTimeoutMs ?? 30_000;
    this.maxFileBytes = options.maxFileBytes ?? MAX_FILE_BYTES;
    this.maxArtifactsPerSession = options.maxArtifactsPerSession ?? 25;
  }

  status(): ComputerStatusReport {
    return {
      ...this.provider.status(),
      activeSessions: this.sessions.size,
      maxSessionsPerOwner: this.maxSessionsPerOwner,
      maxSessionsTotal: this.maxSessionsTotal,
      idleTimeoutMs: this.idleTimeoutMs,
      sessionTimeoutMs: this.sessionTimeoutMs,
      defaultCommandTimeoutMs: this.defaultCommandTimeoutMs,
      maxFileBytes: this.maxFileBytes,
    };
  }

  listApprovals(ownerUid: string): ComputerApprovalRecord[] {
    return this.approvals.listForOwner(ownerUid);
  }

  decideApproval(
    ownerUid: string,
    approvalId: string,
    decision: 'approved' | 'rejected',
    note = ''
  ): ComputerApprovalRecord {
    const record = this.approvals.decide(approvalId, ownerUid, decision, note);
    if (record.kind === 'desktop_control' && record.status === 'approved') {
      const session = this.sessions.get(record.sessionId);
      if (session && session.ownerUid === ownerUid) {
        session.desktopControlApprovedAt = this.now();
        session.lastUsedAt = this.now();
      }
    }
    return record;
  }

  async createSession(
    ownerUid: string,
    options: ComputerSessionCreateOptions = {}
  ): Promise<ComputerSessionInfo> {
    if (!this.provider.available) {
      throw new ComputerUnavailableError(this.provider.reason);
    }
    this.sweep();
    const owned = [...this.sessions.values()].filter((session) => session.ownerUid === ownerUid);
    if (owned.length >= this.maxSessionsPerOwner) {
      throw new Error(
        `Cloud computer limit reached (${this.maxSessionsPerOwner} per owner). Close the existing session first.`
      );
    }
    if (this.sessions.size >= this.maxSessionsTotal) {
      throw new Error(`Server-wide cloud computer limit reached (${this.maxSessionsTotal}).`);
    }

    const timeoutMs = clampNumber(options.timeoutMs, 60_000, 3_600_000, this.sessionTimeoutMs);
    const runtime = await this.provider.createRuntime(ownerUid, { ...options, timeoutMs });
    const createdAt = this.now();
    const session: ComputerSessionRecord = {
      id: `csess-${crypto.randomBytes(8).toString('hex')}`,
      ownerUid,
      createdAt,
      lastUsedAt: createdAt,
      expiresAt: createdAt + timeoutMs,
      runtime,
      artifacts: new Map(),
    };
    this.sessions.set(session.id, session);
    await this.safeExtendTimeout(session);
    return this.toInfo(session);
  }

  listSessions(ownerUid: string): ComputerSessionInfo[] {
    this.sweep();
    return [...this.sessions.values()]
      .filter((session) => session.ownerUid === ownerUid)
      .map((session) => this.toInfo(session));
  }

  getSessionInfo(ownerUid: string, sessionId: string): ComputerSessionInfo {
    return this.toInfo(this.requireSession(ownerUid, sessionId));
  }

  async closeSession(
    ownerUid: string,
    sessionId: string
  ): Promise<{ closed: boolean; sessionId: string }> {
    const session = this.requireSession(ownerUid, sessionId);
    this.sessions.delete(sessionId);
    let closed = false;
    try {
      closed = await session.runtime.kill();
    } catch {
      closed = false;
    }
    return { closed, sessionId };
  }

  async exec(
    ownerUid: string,
    sessionId: string,
    request: ComputerCommandRequest
  ): Promise<ComputerCommandExecution> {
    const session = this.requireSession(ownerUid, sessionId);
    const command = String(request.command || '');
    const assessment = assessCommand(command);
    const cwd = request.cwd ? resolveComputerPath(request.cwd) : undefined;

    if (assessment.requiresApproval) {
      let approvalInfo: ComputerApprovalDecisionInfo;
      if (request.approvalId) {
        const record = this.approvals.consume(request.approvalId, ownerUid, sessionId, command);
        if (record.kind !== 'shell_command') {
          throw new ComputerPolicyError('Approval kind does not match a shell command.');
        }
        approvalInfo = toApprovalInfo(record, false);
      } else {
        const record = this.approvals.request({ ownerUid, sessionId, command, assessment });
        return {
          ok: false,
          command,
          stdout: '',
          stderr: '',
          exitCode: -1,
          durationMs: 0,
          timedOut: false,
          truncated: false,
          cancelled: false,
          error: `Owner approval required before running this ${record.risk} risk command.`,
          approval: toApprovalInfo(record, true),
        };
      }
      const runtimeResult = await this.executeRuntimeCommand(session, command, cwd, request);
      return { ...runtimeResult, approval: approvalInfo };
    }

    return this.executeRuntimeCommand(session, command, cwd, request);
  }

  private async executeRuntimeCommand(
    session: ComputerSessionRecord,
    command: string,
    cwd: string | undefined,
    request: ComputerCommandRequest
  ): Promise<ComputerCommandExecution> {
    this.touch(session);
    await this.safeExtendTimeout(session);
    const timeoutMs = clampNumber(
      request.timeoutMs,
      1_000,
      120_000,
      this.defaultCommandTimeoutMs
    );
    return session.runtime.runCommand(command, {
      cwd,
      timeoutMs,
      signal: request.signal,
      onStdout: request.onOutput ? (chunk) => request.onOutput?.('stdout', chunk) : undefined,
      onStderr: request.onOutput ? (chunk) => request.onOutput?.('stderr', chunk) : undefined,
    });
  }

  async writeFile(
    ownerUid: string,
    sessionId: string,
    filePath: string,
    content: string
  ): Promise<ComputerWriteResult & { resolvedPath: string }> {
    const session = this.requireSession(ownerUid, sessionId);
    const resolved = resolveComputerPath(filePath);
    const text = String(content ?? '');
    const byteLength = Buffer.byteLength(text, 'utf8');
    if (byteLength > this.maxFileBytes) {
      throw new Error(`Cloud computer file write exceeds ${this.maxFileBytes} bytes.`);
    }
    this.touch(session);
    const result = await session.runtime.writeFile(resolved, text);
    return { ...result, resolvedPath: resolved };
  }

  async readFile(
    ownerUid: string,
    sessionId: string,
    filePath: string,
    maxBytes = 60_000
  ): Promise<ComputerReadResult & { resolvedPath: string }> {
    const session = this.requireSession(ownerUid, sessionId);
    const resolved = resolveComputerPath(filePath);
    this.touch(session);
    const result = await session.runtime.readTextFile(
      resolved,
      Math.min(maxBytes, this.maxFileBytes)
    );
    return { ...result, resolvedPath: resolved };
  }

  async listFiles(
    ownerUid: string,
    sessionId: string,
    dirPath = '/home/user'
  ): Promise<ComputerFileEntry[]> {
    const session = this.requireSession(ownerUid, sessionId);
    const resolved = resolveComputerPath(dirPath);
    this.touch(session);
    return session.runtime.listFiles(resolved);
  }

  listArtifacts(ownerUid: string, sessionId: string): ComputerArtifact[] {
    return [...this.requireSession(ownerUid, sessionId).artifacts.values()]
      .map(({ bytes: _bytes, ...artifact }) => artifact)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  getArtifact(
    ownerUid: string,
    sessionId: string,
    artifactId: string
  ): { artifact: ComputerArtifact; bytes: Buffer } {
    const session = this.requireSession(ownerUid, sessionId);
    const record = session.artifacts.get(artifactId);
    if (!record || !record.bytes) {
      throw new ComputerNotFoundError(`Artifact ${artifactId} was not found.`);
    }
    const { bytes, ...artifact } = record;
    return { artifact, bytes };
  }

  async screenshot(ownerUid: string, sessionId: string): Promise<ComputerActionOutcome> {
    const session = this.requireSession(ownerUid, sessionId);
    this.touch(session);
    try {
      const shot = await session.runtime.screenshot();
      const artifact = this.addArtifact(session, {
        kind: 'screenshot',
        name: `screenshot-${Date.now()}.png`,
        mimeType: 'image/png',
        bytes: shot.bytes,
        sha256: shot.sha256,
      });
      return {
        ok: true,
        action: 'screenshot',
        sessionId,
        at: new Date(this.now()).toISOString(),
        artifact,
      };
    } catch (err) {
      return this.failure(sessionId, 'screenshot', err);
    }
  }

  requestDesktopControl(ownerUid: string, sessionId: string): ComputerActionOutcome {
    const session = this.requireSession(ownerUid, sessionId);
    const command = `desktop-control ${sessionId}`;
    const assessment = {
      risk: 'high' as const,
      requiresApproval: true,
      reasons: [
        'Allows Atlas to move the mouse and type on the cloud desktop, which can submit data to websites',
      ],
      matchedRules: ['desktop_control'],
    };
    const record = this.approvals.request({
      ownerUid,
      sessionId,
      command,
      assessment,
      kind: 'desktop_control',
    });
    return {
      ok: false,
      action: 'desktop_control',
      sessionId,
      at: new Date(this.now()).toISOString(),
      requiresApproval: true,
      approval: toApprovalInfo(record, true),
      error: 'Owner approval is required before desktop mouse/keyboard control is enabled.',
    };
  }

  async openUrl(ownerUid: string, sessionId: string, url: string): Promise<ComputerActionOutcome> {
    const session = this.requireSession(ownerUid, sessionId);
    assertPublicHttpUrl(url);
    this.requireDesktopControl(session);
    this.touch(session);
    try {
      const result = await session.runtime.openUrl(url);
      return {
        ok: true,
        action: 'open_url',
        sessionId,
        at: new Date(this.now()).toISOString(),
        url,
        browser: result.browser,
        command: result.command,
      };
    } catch (err) {
      return this.failure(sessionId, 'open_url', err);
    }
  }

  async readPage(ownerUid: string, sessionId: string, url: string): Promise<ComputerActionOutcome> {
    const session = this.requireSession(ownerUid, sessionId);
    assertPublicHttpUrl(url);
    this.touch(session);
    try {
      const result: ComputerPageReadResult = await session.runtime.readPage(url);
      return {
        ok: true,
        action: 'read_page',
        sessionId,
        at: new Date(this.now()).toISOString(),
        url: result.url,
        title: result.title,
        text: result.text,
        textLength: result.textLength,
        truncated: result.truncated,
        httpStatus: result.httpStatus,
        command: result.command,
      };
    } catch (err) {
      return this.failure(sessionId, 'read_page', err);
    }
  }

  async click(
    ownerUid: string,
    sessionId: string,
    x: number,
    y: number,
    button: 'left' | 'right' | 'middle' = 'left'
  ): Promise<ComputerActionOutcome> {
    const session = this.requireSession(ownerUid, sessionId);
    this.requireDesktopControl(session);
    if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x > 10_000 || y > 10_000) {
      throw new ComputerPolicyError('Click coordinates must be positive integers.');
    }
    if (!['left', 'right', 'middle'].includes(button)) {
      throw new ComputerPolicyError('Mouse button must be left, right or middle.');
    }
    this.touch(session);
    try {
      await session.runtime.click(x, y, button);
      return {
        ok: true,
        action: 'click',
        sessionId,
        at: new Date(this.now()).toISOString(),
      };
    } catch (err) {
      return this.failure(sessionId, 'click', err);
    }
  }

  async type(ownerUid: string, sessionId: string, text: string): Promise<ComputerActionOutcome> {
    const session = this.requireSession(ownerUid, sessionId);
    this.requireDesktopControl(session);
    const value = String(text ?? '');
    if (!value) throw new ComputerPolicyError('Typed text is empty.');
    if (value.length > 4_000) throw new ComputerPolicyError('Typed text exceeds 4000 characters.');
    if (value.includes('\0')) throw new ComputerPolicyError('Typed text contains a NUL byte.');
    this.touch(session);
    try {
      await session.runtime.type(value);
      return {
        ok: true,
        action: 'type',
        sessionId,
        at: new Date(this.now()).toISOString(),
      };
    } catch (err) {
      return this.failure(sessionId, 'type', err);
    }
  }

  async press(ownerUid: string, sessionId: string, key: string): Promise<ComputerActionOutcome> {
    const session = this.requireSession(ownerUid, sessionId);
    this.requireDesktopControl(session);
    const value = String(key ?? '').trim();
    if (!/^[a-zA-Z0-9+_-]{1,50}$/.test(value)) {
      throw new ComputerPolicyError('Key must be a short key name such as enter, tab or ctrl+c.');
    }
    this.touch(session);
    try {
      await session.runtime.press(value);
      return {
        ok: true,
        action: 'press',
        sessionId,
        at: new Date(this.now()).toISOString(),
      };
    } catch (err) {
      return this.failure(sessionId, 'press', err);
    }
  }

  async scroll(
    ownerUid: string,
    sessionId: string,
    direction: 'up' | 'down',
    amount: number
  ): Promise<ComputerActionOutcome> {
    const session = this.requireSession(ownerUid, sessionId);
    this.requireDesktopControl(session);
    if (direction !== 'up' && direction !== 'down') {
      throw new ComputerPolicyError('Scroll direction must be up or down.');
    }
    if (!Number.isInteger(amount) || amount < 1 || amount > 50) {
      throw new ComputerPolicyError('Scroll amount must be an integer between 1 and 50.');
    }
    this.touch(session);
    try {
      await session.runtime.scroll(direction, amount);
      return {
        ok: true,
        action: 'scroll',
        sessionId,
        at: new Date(this.now()).toISOString(),
      };
    } catch (err) {
      return this.failure(sessionId, 'scroll', err);
    }
  }

  async getStreamUrl(ownerUid: string, sessionId: string): Promise<string | undefined> {
    const session = this.requireSession(ownerUid, sessionId);
    this.touch(session);
    return session.runtime.getStreamUrl();
  }

  sweep(): string[] {
    const removed: string[] = [];
    const cutoff = this.now() - this.idleTimeoutMs;
    for (const [id, session] of this.sessions) {
      const expired = session.expiresAt <= this.now();
      const idle = session.lastUsedAt <= cutoff;
      if (expired || idle) {
        this.sessions.delete(id);
        removed.push(id);
        void session.runtime.kill().catch(() => undefined);
      }
    }
    return removed;
  }

  private requireDesktopControl(session: ComputerSessionRecord): void {
    if (!session.desktopControlApprovedAt) {
      throw new ComputerPolicyError(
        'Desktop control requires owner approval. Request it with computer_request_desktop_control and wait for the owner decision.'
      );
    }
  }

  private requireSession(ownerUid: string, sessionId: string): ComputerSessionRecord {
    this.sweep();
    const session = this.sessions.get(sessionId);
    if (!session || session.ownerUid !== ownerUid) {
      throw new ComputerNotFoundError(
        `Cloud computer session ${sessionId} was not found for this owner. It may have expired.`
      );
    }
    return session;
  }

  private touch(session: ComputerSessionRecord): void {
    session.lastUsedAt = this.now();
  }

  private async safeExtendTimeout(session: ComputerSessionRecord): Promise<void> {
    try {
      const remainingMs = Math.max(60_000, session.expiresAt - this.now());
      await session.runtime.extendTimeout(remainingMs);
    } catch {
      // Timeout extension is best-effort; the session keeps its original TTL.
    }
  }

  private failure(sessionId: string, action: string, err: unknown): ComputerActionOutcome {
    return {
      ok: false,
      action,
      sessionId,
      at: new Date(this.now()).toISOString(),
      error: err instanceof Error ? err.message : String(err),
    };
  }

  private addArtifact(
    session: ComputerSessionRecord,
    input: { kind: ComputerArtifact['kind']; name: string; mimeType: string; bytes: Buffer; sha256: string }
  ): ComputerArtifact {
    if (input.bytes.byteLength > MAX_ARTIFACT_BYTES) {
      throw new Error(`Artifact exceeds ${MAX_ARTIFACT_BYTES} bytes.`);
    }
    while (session.artifacts.size >= this.maxArtifactsPerSession) {
      const oldest = session.artifacts.keys().next().value as string | undefined;
      if (!oldest) break;
      session.artifacts.delete(oldest);
    }
    const id = `cart-${crypto.randomBytes(8).toString('hex')}`;
    const artifact: ComputerArtifact & { bytes?: Buffer } = {
      id,
      sessionId: session.id,
      kind: input.kind,
      name: input.name,
      mimeType: input.mimeType,
      sizeBytes: input.bytes.byteLength,
      createdAt: new Date(this.now()).toISOString(),
      sha256: input.sha256,
      dataUrl:
        input.bytes.byteLength <= DEFAULT_ARTIFACT_PREVIEW_BYTES
          ? `data:${input.mimeType};base64,${input.bytes.toString('base64')}`
          : undefined,
      bytes: input.bytes,
    };
    session.artifacts.set(id, artifact);
    return {
      id: artifact.id,
      sessionId: artifact.sessionId,
      kind: artifact.kind,
      name: artifact.name,
      mimeType: artifact.mimeType,
      sizeBytes: artifact.sizeBytes,
      createdAt: artifact.createdAt,
      sha256: artifact.sha256,
      dataUrl: artifact.dataUrl,
    };
  }

  private toInfo(session: ComputerSessionRecord): ComputerSessionInfo {
    return {
      id: session.id,
      provider: session.runtime.providerId,
      sandboxId: session.runtime.sandboxId,
      template: session.runtime.template,
      createdAt: new Date(session.createdAt).toISOString(),
      lastUsedAt: new Date(session.lastUsedAt).toISOString(),
      expiresAt: new Date(session.expiresAt).toISOString(),
      artifactCount: session.artifacts.size,
      resolution: session.runtime.resolution,
      desktopControlApprovedAt: session.desktopControlApprovedAt
        ? new Date(session.desktopControlApprovedAt).toISOString()
        : undefined,
    };
  }
}

function toApprovalInfo(
  record: ComputerApprovalRecord,
  canRetry: boolean
): ComputerApprovalDecisionInfo {
  return {
    status: record.status,
    approvalId: record.id,
    kind: record.kind,
    risk: record.risk,
    reasons: record.reasons,
    commandHash: record.commandHash,
    canRetryWithApprovalId: canRetry,
  };
}

function clampNumber(
  value: number | undefined,
  min: number,
  max: number,
  fallback: number
): number {
  if (!value || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(value)));
}
