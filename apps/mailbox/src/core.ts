import {
  createId,
  type BridgeHeartbeat,
  type DispatchRecord,
  type MailboxDispatchCreateInput,
  type MailboxDispatchUpdateInput,
} from '@shixiang/shared';

export interface MailboxStore {
  listDispatches(limit: number): Promise<DispatchRecord[]>;
  getDispatch(id: string): Promise<DispatchRecord | null>;
  saveDispatch(record: DispatchRecord): Promise<void>;
  getHeartbeat(): Promise<BridgeHeartbeat | null>;
  saveHeartbeat(hb: BridgeHeartbeat): Promise<void>;
}

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PATCH, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...CORS_HEADERS,
    },
  });
}

function isAuthorized(req: Request, expectedToken: string): boolean {
  if (!expectedToken) return true;
  const auth = req.headers.get('Authorization') ?? '';
  return auth === `Bearer ${expectedToken}`;
}

export async function handleMailboxRequest(
  req: Request,
  store: MailboxStore,
  options: { token: string; mode: string }
): Promise<Response> {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  const url = new URL(req.url);
  const pathname = url.pathname.replace(/\/+$/, '') || '/';

  if (req.method === 'GET' && pathname === '/health') {
    return jsonResponse({ ok: true, mode: options.mode, time: new Date().toISOString() });
  }

  if (!isAuthorized(req, options.token)) {
    return jsonResponse({ error: 'Unauthorized: invalid or missing Bearer token' }, 401);
  }

  // Mobile creates a dispatch
  if (req.method === 'POST' && pathname === '/api/dispatches') {
    const body = (await req.json()) as MailboxDispatchCreateInput;
    if (!body?.title?.trim() || !body?.prompt?.trim()) {
      return jsonResponse({ error: 'title and prompt are required' }, 400);
    }
    const now = new Date().toISOString();
    const record: DispatchRecord = {
      id: body.id || createId('dsp'),
      kind: body.kind ?? 'item_task',
      title: body.title.trim(),
      prompt: body.prompt.trim(),
      itemId: body.itemId,
      quickActionId: body.quickActionId,
      intakeId: body.intakeId,
      permission: body.permission === 'full' ? 'full' : 'restricted',
      sessionId: body.sessionId,
      attachments: body.attachments?.slice(0, 6),
      existingItemsSummary: body.existingItemsSummary,
      status: 'queued',
      progressMessage: '已入队，等待电脑版 DSH 桥接领单…',
      createdAt: now,
      updatedAt: now,
    };
    await store.saveDispatch(record);
    return jsonResponse({ dispatch: record }, 201);
  }

  // Mobile lists recent dispatches
  if (req.method === 'GET' && pathname === '/api/dispatches') {
    const limit = Math.min(Math.max(Number(url.searchParams.get('limit') ?? 40), 1), 100);
    const dispatches = await store.listDispatches(limit);
    return jsonResponse({ dispatches });
  }

  // PC bridge atomically claims the oldest queued dispatch
  if (req.method === 'POST' && pathname === '/api/bridge/claim') {
    const all = await store.listDispatches(100);
    const oldestQueued = [...all]
      .filter((d) => d.status === 'queued')
      .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))[0];

    if (!oldestQueued) {
      return jsonResponse({ dispatch: null });
    }

    const updated: DispatchRecord = {
      ...oldestQueued,
      status: 'claimed',
      progressMessage: '电脑版 DSH 桥接已领单，正在拉起执行…',
      updatedAt: new Date().toISOString(),
    };
    await store.saveDispatch(updated);
    return jsonResponse({ dispatch: updated });
  }

  // PC bridge sends heartbeat
  if (req.method === 'POST' && pathname === '/api/bridge/heartbeat') {
    const body = (await req.json()) as Partial<BridgeHeartbeat>;
    const hb: BridgeHeartbeat = {
      online: true,
      busy: Boolean(body.busy),
      currentDispatchId: body.currentDispatchId,
      currentDispatchTitle: body.currentDispatchTitle,
      hostname: body.hostname,
      dshVersion: body.dshVersion,
      lastSeenAt: new Date().toISOString(),
    };
    await store.saveHeartbeat(hb);
    return jsonResponse({ ok: true, heartbeat: hb });
  }

  // Mobile checks bridge online status
  if (req.method === 'GET' && pathname === '/api/bridge/status') {
    const hb = await store.getHeartbeat();
    if (!hb) {
      return jsonResponse({
        online: false,
        busy: false,
        lastSeenAt: null,
      });
    }
    const ageMs = Date.now() - Date.parse(hb.lastSeenAt);
    const online = !Number.isNaN(ageMs) && ageMs < 45_000;
    return jsonResponse({
      ...hb,
      online,
      busy: online ? hb.busy : false,
    });
  }

  // Cancel a queued or running dispatch
  const cancelMatch = pathname.match(/^\/api\/dispatches\/([^/]+)\/cancel$/);
  if (req.method === 'POST' && cancelMatch?.[1]) {
    const id = decodeURIComponent(cancelMatch[1]);
    const existing = await store.getDispatch(id);
    if (!existing) {
      return jsonResponse({ error: 'Dispatch not found' }, 404);
    }
    if (
      existing.status === 'completed' ||
      existing.status === 'failed' ||
      existing.status === 'cancelled'
    ) {
      return jsonResponse({ dispatch: existing });
    }
    const now = new Date().toISOString();
    const updated: DispatchRecord = {
      ...existing,
      status: 'cancelled',
      progressMessage: '已由手机端手动终止',
      error: '任务已手动终止',
      attachments: undefined,
      updatedAt: now,
      completedAt: now,
    };
    await store.saveDispatch(updated);
    return jsonResponse({ dispatch: updated });
  }

  // Get or update single dispatch by ID
  const dispatchMatch = pathname.match(/^\/api\/dispatches\/([^/]+)$/);
  if (dispatchMatch?.[1]) {
    const id = decodeURIComponent(dispatchMatch[1]);
    const existing = await store.getDispatch(id);
    if (!existing) {
      return jsonResponse({ error: 'Dispatch not found' }, 404);
    }
    if (req.method === 'GET') {
      return jsonResponse({ dispatch: existing });
    }
    if (req.method === 'PATCH') {
      const patch = (await req.json()) as MailboxDispatchUpdateInput;
      if (existing.status === 'cancelled' && patch.status !== 'cancelled') {
        return jsonResponse({ dispatch: existing });
      }
      const now = new Date().toISOString();
      const nextStatus = patch.status ?? existing.status;
      const isTerminal =
        nextStatus === 'completed' || nextStatus === 'failed' || nextStatus === 'cancelled';
      const updated: DispatchRecord = {
        ...existing,
        status: nextStatus,
        progressMessage: patch.progressMessage ?? existing.progressMessage,
        sessionId: patch.sessionId ?? patch.result?.sessionId ?? existing.sessionId,
        result: patch.result ?? existing.result,
        error: patch.error ?? existing.error,
        // Drop heavy inbound mobile attachments once terminal to keep storage lean
        attachments: isTerminal ? undefined : existing.attachments,
        updatedAt: now,
        completedAt: isTerminal ? now : existing.completedAt,
      };
      await store.saveDispatch(updated);
      return jsonResponse({ dispatch: updated });
    }
  }

  return jsonResponse({ error: 'Not Found' }, 404);
}
