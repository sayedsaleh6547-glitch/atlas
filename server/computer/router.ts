import type { Application, Request, RequestHandler, Response } from 'express';
import { z } from 'zod';
import { runComputerAgent, type ComputerModelClient } from './agent.ts';
import { createE2BDesktopProviderFromEnv } from './e2bDesktop.ts';
import {
  ComputerManager,
  ComputerNotFoundError,
  ComputerUnavailableError,
} from './manager.ts';
import { ComputerApprovalStore, ComputerPolicyError } from './policy.ts';
import {
  ComputerTaskManager,
  ComputerTaskNotFoundError,
  type ComputerTaskRunner,
} from './tasks.ts';

export type { ComputerModelClient } from './agent.ts';

export interface ComputerRouterDeps {
  requireAuth: RequestHandler;
  rateLimit: (maxPerMinute: number) => RequestHandler;
  ai: ComputerModelClient;
  modelName: string;
}

export interface ComputerService {
  manager: ComputerManager;
  tasks: ComputerTaskManager;
}

function numberFromEnv(name: string, fallback: number): number {
  const value = Number(process.env[name] || 0);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

export function createComputerManagerFromEnv(): ComputerManager {
  return new ComputerManager({
    provider: createE2BDesktopProviderFromEnv(),
    approvals: new ComputerApprovalStore(),
    maxSessionsPerOwner: numberFromEnv('ATLAS_COMPUTER_MAX_SESSIONS_PER_OWNER', 1),
    maxSessionsTotal: numberFromEnv('ATLAS_COMPUTER_MAX_SESSIONS', 4),
    idleTimeoutMs: numberFromEnv('ATLAS_COMPUTER_IDLE_TIMEOUT_MS', 15 * 60_000),
    sessionTimeoutMs: numberFromEnv('ATLAS_COMPUTER_SESSION_TIMEOUT_MS', 10 * 60_000),
    defaultCommandTimeoutMs: numberFromEnv('ATLAS_COMPUTER_COMMAND_TIMEOUT_MS', 30_000),
  });
}

function handleComputerError(err: unknown, res: Response): void {
  if (err instanceof ComputerUnavailableError) {
    res.status(503).json({ ok: false, code: 'computer_unavailable', error: err.message });
    return;
  }
  if (err instanceof ComputerNotFoundError || err instanceof ComputerTaskNotFoundError) {
    res.status(404).json({ ok: false, code: 'not_found', error: err.message });
    return;
  }
  if (err instanceof ComputerPolicyError) {
    res.status(403).json({ ok: false, code: 'computer_policy_blocked', error: err.message });
    return;
  }
  const message = err instanceof Error ? err.message : String(err);
  res.status(500).json({ ok: false, code: 'computer_error', error: message });
}

export function registerComputerRoutes(
  app: Application,
  deps: ComputerRouterDeps,
  service?: ComputerService
): ComputerService {
  const manager = service?.manager ?? createComputerManagerFromEnv();
  const runner: ComputerTaskRunner = (input) =>
    runComputerAgent({
      ai: deps.ai,
      modelName: deps.modelName,
      ownerUid: input.ownerUid,
      manager,
      prompt: input.prompt,
      language: input.language,
      maxSteps: input.maxSteps,
      sessionId: input.sessionId,
      signal: input.signal,
      isCancelled: input.isCancelled,
      onTrace: input.onTrace,
      onOutput: input.onOutput,
      onSessionId: input.onSessionId,
      onStatusNote: input.onStatusNote,
      stepTimeoutMs: numberFromEnv('ATLAS_COMPUTER_STEP_TIMEOUT_MS', 120_000),
    });
  const tasks =
    service?.tasks ??
    new ComputerTaskManager({
      runner,
      computerManager: manager,
      maxSteps: numberFromEnv('ATLAS_COMPUTER_MAX_STEPS', 10),
      taskTimeoutMs: numberFromEnv('ATLAS_COMPUTER_TASK_TIMEOUT_MS', 10 * 60_000),
      maxConcurrentPerOwner: 1,
    });

  const sweepTimer = setInterval(() => {
    manager.sweep();
    tasks.sweep();
  }, 60_000);
  sweepTimer.unref?.();

  const route =
    (handler: (req: Request, res: Response) => Promise<void> | void) =>
    async (req: Request, res: Response): Promise<void> => {
      try {
        await handler(req, res);
      } catch (err) {
        handleComputerError(err, res);
      }
    };

  const SessionCreateSchema = z.object({
    timeoutMs: z.number().int().min(60_000).max(3_600_000).optional(),
  });

  app.get(
    '/api/computer/status',
    deps.requireAuth,
    deps.rateLimit(60),
    route((req, res) => {
      res.json({
        ok: true,
        computer: manager.status(),
        sessions: manager.listSessions(req.user!.uid),
        pendingApprovals: manager.listApprovals(req.user!.uid).filter((a) => a.status === 'pending'),
      });
    })
  );

  app.post(
    '/api/computer/sessions',
    deps.requireAuth,
    deps.rateLimit(10),
    route(async (req, res) => {
      const parsed = SessionCreateSchema.safeParse(req.body || {});
      if (!parsed.success) {
        res.status(400).json({ ok: false, error: 'Invalid cloud computer session request.' });
        return;
      }
      const session = await manager.createSession(req.user!.uid, parsed.data);
      res.status(201).json({ ok: true, session });
    })
  );

  app.get(
    '/api/computer/sessions',
    deps.requireAuth,
    deps.rateLimit(60),
    route((req, res) => {
      res.json({ ok: true, sessions: manager.listSessions(req.user!.uid) });
    })
  );

  app.delete(
    '/api/computer/sessions/:sessionId',
    deps.requireAuth,
    deps.rateLimit(30),
    route(async (req, res) => {
      const result = await manager.closeSession(req.user!.uid, req.params.sessionId);
      res.json({ ok: result.closed, ...result });
    })
  );

  app.get(
    '/api/computer/sessions/:sessionId/stream',
    deps.requireAuth,
    deps.rateLimit(30),
    route(async (req, res) => {
      const streamUrl = await manager.getStreamUrl(req.user!.uid, req.params.sessionId);
      res.json({ ok: Boolean(streamUrl), streamUrl: streamUrl || null });
    })
  );

  const ExecSchema = z.object({
    command: z.string().min(1).max(8000),
    cwd: z.string().min(1).max(1024).optional(),
    timeoutMs: z.number().int().min(1_000).max(120_000).optional(),
    approvalId: z.string().min(3).max(120).optional(),
  });

  app.post(
    '/api/computer/sessions/:sessionId/exec',
    deps.requireAuth,
    deps.rateLimit(60),
    route(async (req, res) => {
      const parsed = ExecSchema.safeParse(req.body || {});
      if (!parsed.success) {
        res.status(400).json({ ok: false, error: 'Invalid cloud computer command request.' });
        return;
      }
      const result = await manager.exec(req.user!.uid, req.params.sessionId, parsed.data);
      res.status(result.approval?.status === 'pending' ? 202 : 200).json(result);
    })
  );

  const FileWriteSchema = z.object({
    path: z.string().min(1).max(1024),
    content: z.string().max(256_000),
  });

  app.post(
    '/api/computer/sessions/:sessionId/files/write',
    deps.requireAuth,
    deps.rateLimit(60),
    route(async (req, res) => {
      const parsed = FileWriteSchema.safeParse(req.body || {});
      if (!parsed.success) {
        res.status(400).json({ ok: false, error: 'Invalid file write request.' });
        return;
      }
      const result = await manager.writeFile(
        req.user!.uid,
        req.params.sessionId,
        parsed.data.path,
        parsed.data.content
      );
      res.json({ ok: true, ...result });
    })
  );

  const FileReadSchema = z.object({
    path: z.string().min(1).max(1024),
    maxBytes: z.number().int().min(1).max(256_000).optional(),
  });

  app.post(
    '/api/computer/sessions/:sessionId/files/read',
    deps.requireAuth,
    deps.rateLimit(60),
    route(async (req, res) => {
      const parsed = FileReadSchema.safeParse(req.body || {});
      if (!parsed.success) {
        res.status(400).json({ ok: false, error: 'Invalid file read request.' });
        return;
      }
      const result = await manager.readFile(
        req.user!.uid,
        req.params.sessionId,
        parsed.data.path,
        parsed.data.maxBytes
      );
      res.json({ ok: true, ...result });
    })
  );

  const FileListSchema = z.object({ path: z.string().min(1).max(1024).optional() });

  app.post(
    '/api/computer/sessions/:sessionId/files/list',
    deps.requireAuth,
    deps.rateLimit(60),
    route(async (req, res) => {
      const parsed = FileListSchema.safeParse(req.body || {});
      if (!parsed.success) {
        res.status(400).json({ ok: false, error: 'Invalid file list request.' });
        return;
      }
      const path = parsed.data.path || '/home/user';
      const files = await manager.listFiles(req.user!.uid, req.params.sessionId, path);
      res.json({ ok: true, path, count: files.length, files });
    })
  );

  app.post(
    '/api/computer/sessions/:sessionId/desktop/screenshot',
    deps.requireAuth,
    deps.rateLimit(30),
    route(async (req, res) => {
      const result = await manager.screenshot(req.user!.uid, req.params.sessionId);
      res.status(result.ok ? 200 : 502).json(result);
    })
  );

  app.post(
    '/api/computer/sessions/:sessionId/desktop/request-control',
    deps.requireAuth,
    deps.rateLimit(20),
    route((req, res) => {
      const result = manager.requestDesktopControl(req.user!.uid, req.params.sessionId);
      res.status(202).json(result);
    })
  );

  const OpenUrlSchema = z.object({ url: z.string().min(1).max(2048) });

  app.post(
    '/api/computer/sessions/:sessionId/desktop/open-url',
    deps.requireAuth,
    deps.rateLimit(30),
    route(async (req, res) => {
      const parsed = OpenUrlSchema.safeParse(req.body || {});
      if (!parsed.success) {
        res.status(400).json({ ok: false, error: 'Invalid URL.' });
        return;
      }
      const result = await manager.openUrl(req.user!.uid, req.params.sessionId, parsed.data.url);
      res.status(result.ok ? 200 : 502).json(result);
    })
  );

  app.post(
    '/api/computer/sessions/:sessionId/desktop/read-page',
    deps.requireAuth,
    deps.rateLimit(30),
    route(async (req, res) => {
      const parsed = OpenUrlSchema.safeParse(req.body || {});
      if (!parsed.success) {
        res.status(400).json({ ok: false, error: 'Invalid URL.' });
        return;
      }
      const result = await manager.readPage(req.user!.uid, req.params.sessionId, parsed.data.url);
      res.status(result.ok ? 200 : 502).json(result);
    })
  );

  const ClickSchema = z.object({
    x: z.number().int().min(0).max(10_000),
    y: z.number().int().min(0).max(10_000),
    button: z.enum(['left', 'right', 'middle']).optional(),
  });

  app.post(
    '/api/computer/sessions/:sessionId/desktop/click',
    deps.requireAuth,
    deps.rateLimit(40),
    route(async (req, res) => {
      const parsed = ClickSchema.safeParse(req.body || {});
      if (!parsed.success) {
        res.status(400).json({ ok: false, error: 'Invalid click request.' });
        return;
      }
      const result = await manager.click(
        req.user!.uid,
        req.params.sessionId,
        parsed.data.x,
        parsed.data.y,
        parsed.data.button
      );
      res.status(result.ok ? 200 : 502).json(result);
    })
  );

  const TypeSchema = z.object({ text: z.string().min(1).max(4000) });

  app.post(
    '/api/computer/sessions/:sessionId/desktop/type',
    deps.requireAuth,
    deps.rateLimit(40),
    route(async (req, res) => {
      const parsed = TypeSchema.safeParse(req.body || {});
      if (!parsed.success) {
        res.status(400).json({ ok: false, error: 'Invalid type request.' });
        return;
      }
      const result = await manager.type(req.user!.uid, req.params.sessionId, parsed.data.text);
      res.status(result.ok ? 200 : 502).json(result);
    })
  );

  const PressSchema = z.object({ key: z.string().min(1).max(50) });

  app.post(
    '/api/computer/sessions/:sessionId/desktop/press',
    deps.requireAuth,
    deps.rateLimit(40),
    route(async (req, res) => {
      const parsed = PressSchema.safeParse(req.body || {});
      if (!parsed.success) {
        res.status(400).json({ ok: false, error: 'Invalid key request.' });
        return;
      }
      const result = await manager.press(req.user!.uid, req.params.sessionId, parsed.data.key);
      res.status(result.ok ? 200 : 502).json(result);
    })
  );

  const ScrollSchema = z.object({
    direction: z.enum(['up', 'down']),
    amount: z.number().int().min(1).max(50).optional(),
  });

  app.post(
    '/api/computer/sessions/:sessionId/desktop/scroll',
    deps.requireAuth,
    deps.rateLimit(40),
    route(async (req, res) => {
      const parsed = ScrollSchema.safeParse(req.body || {});
      if (!parsed.success) {
        res.status(400).json({ ok: false, error: 'Invalid scroll request.' });
        return;
      }
      const result = await manager.scroll(
        req.user!.uid,
        req.params.sessionId,
        parsed.data.direction,
        parsed.data.amount ?? 3
      );
      res.status(result.ok ? 200 : 502).json(result);
    })
  );

  app.get(
    '/api/computer/sessions/:sessionId/artifacts',
    deps.requireAuth,
    deps.rateLimit(60),
    route((req, res) => {
      res.json({
        ok: true,
        artifacts: manager.listArtifacts(req.user!.uid, req.params.sessionId),
      });
    })
  );

  app.get(
    '/api/computer/sessions/:sessionId/artifacts/:artifactId',
    deps.requireAuth,
    deps.rateLimit(60),
    route((req, res) => {
      const { artifact, bytes } = manager.getArtifact(
        req.user!.uid,
        req.params.sessionId,
        req.params.artifactId
      );
      res.setHeader('Content-Type', artifact.mimeType);
      res.setHeader('Content-Disposition', `inline; filename="${artifact.name}"`);
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.send(bytes);
    })
  );

  app.get(
    '/api/computer/approvals',
    deps.requireAuth,
    deps.rateLimit(60),
    route((req, res) => {
      res.json({ ok: true, approvals: manager.listApprovals(req.user!.uid) });
    })
  );

  const ApprovalDecisionSchema = z.object({
    decision: z.enum(['approved', 'rejected']),
    note: z.string().max(1000).optional(),
  });

  app.post(
    '/api/computer/approvals/:approvalId/decide',
    deps.requireAuth,
    deps.rateLimit(30),
    route((req, res) => {
      const parsed = ApprovalDecisionSchema.safeParse(req.body || {});
      if (!parsed.success) {
        res.status(400).json({ ok: false, error: 'Invalid approval decision.' });
        return;
      }
      const approval = manager.decideApproval(
        req.user!.uid,
        req.params.approvalId,
        parsed.data.decision,
        parsed.data.note || ''
      );
      res.json({ ok: true, approval });
    })
  );

  const TaskCreateSchema = z.object({
    prompt: z.string().min(3).max(4000),
    language: z.enum(['ar', 'en']).default('en'),
    sessionId: z.string().min(3).max(120).optional(),
    maxSteps: z.number().int().min(1).max(20).optional(),
  });

  app.post(
    '/api/computer/tasks',
    deps.requireAuth,
    deps.rateLimit(10),
    route(async (req, res) => {
      if (!manager.status().configured) {
        res.status(503).json({
          ok: false,
          code: 'computer_unavailable',
          error:
            'E2B_API_KEY is not configured on the server, so the Atlas cloud computer cannot start.',
        });
        return;
      }
      if (!process.env.GEMINI_API_KEY) {
        res.status(503).json({
          ok: false,
          code: 'model_unavailable',
          error: 'GEMINI_API_KEY is not configured on the server.',
        });
        return;
      }
      const parsed = TaskCreateSchema.safeParse(req.body || {});
      if (!parsed.success) {
        res.status(400).json({ ok: false, error: 'Invalid computer task request.' });
        return;
      }
      const task = tasks.create({
        ownerUid: req.user!.uid,
        prompt: parsed.data.prompt,
        language: parsed.data.language,
        sessionId: parsed.data.sessionId,
        maxSteps: parsed.data.maxSteps,
      });
      res.status(202).json({ ok: true, task });
    })
  );

  app.get(
    '/api/computer/tasks/:taskId',
    deps.requireAuth,
    deps.rateLimit(120),
    route((req, res) => {
      res.json({ ok: true, task: tasks.get(req.user!.uid, req.params.taskId) });
    })
  );

  app.get(
    '/api/computer/tasks',
    deps.requireAuth,
    deps.rateLimit(60),
    route((req, res) => {
      res.json({ ok: true, tasks: tasks.list(req.user!.uid) });
    })
  );

  app.post(
    '/api/computer/tasks/:taskId/stop',
    deps.requireAuth,
    deps.rateLimit(30),
    route((req, res) => {
      res.json({ ok: true, task: tasks.stop(req.user!.uid, req.params.taskId) });
    })
  );

  return { manager, tasks };
}
