import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import {
  createId,
  type BridgeHeartbeat,
  type DispatchRecord,
  type MailboxDispatchCreateInput,
  type MailboxDispatchUpdateInput,
  type SchoolQueryKind,
} from '@shixiang/shared';
import { BRIDGE_HOME, appendLog } from './config.ts';
import {
  fetchSchoolSync,
  getSchoolMfa,
  getSchoolStatus,
  loginSchool,
  logoutSchool,
  querySchoolInfo,
  submitSchoolMfa,
} from './dzhz.ts';

export interface DirectTunnelHandle {
  readonly publicUrl: string;
  readonly token: string;
  isAlive(): boolean;
  setHeartbeat(hb: BridgeHeartbeat): void;
  claimNextDispatch(): DispatchRecord | null;
  patchDispatch(id: string, patch: MailboxDispatchUpdateInput): void;
  checkHealthAndRecover(reason?: string): Promise<void>;
  close(): void;
}

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PATCH, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
};

const HEALTH_CHECK_INTERVAL_MS = 45_000;
const HEALTH_CHECK_TIMEOUT_MS = 8_000;
const STARTUP_GRACE_MS = 25_000;
const MAX_CONSECUTIVE_HEALTH_FAILS = 3;

function resolveCloudflaredBinary(): string | null {
  const localBin = path.join(
    BRIDGE_HOME,
    'bin',
    process.platform === 'win32' ? 'cloudflared.exe' : 'cloudflared'
  );
  if (fs.existsSync(localBin)) return localBin;
  return null;
}

function killChildProcessTree(child: ChildProcess | null): void {
  if (!child) return;
  const pid = child.pid;
  if (process.platform === 'win32' && pid) {
    try {
      const killer = spawn('taskkill', ['/PID', String(pid), '/T', '/F'], {
        shell: false,
        windowsHide: true,
        stdio: 'ignore',
      });
      killer.on('error', () => {
        try {
          child.kill();
        } catch {
          // ignore
        }
      });
      return;
    } catch {
      // fallback below
    }
  }
  try {
    child.kill();
  } catch {
    // ignore
  }
}

function readJsonBody(req: http.IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > 20 * 1024 * 1024) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve(text ? JSON.parse(text) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function writeJson(res: http.ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    ...CORS_HEADERS,
  });
  res.end(payload);
}

function buildTunnelEnv(): NodeJS.ProcessEnv {
  const tunnelEnv: NodeJS.ProcessEnv = { ...process.env };
  if (process.env.BRIDGE_USE_PROXY !== '1') {
    for (const key of [
      'HTTP_PROXY',
      'HTTPS_PROXY',
      'ALL_PROXY',
      'http_proxy',
      'https_proxy',
      'all_proxy',
    ]) {
      delete tunnelEnv[key];
    }
    tunnelEnv.NO_PROXY = '*';
    tunnelEnv.no_proxy = '*';
  }
  return tunnelEnv;
}

/**
 * Starts a persistent local HTTP mailbox + self-healing Cloudflare Quick Tunnel.
 * Automatically monitors cloudflared process exits and public /health reachability,
 * rebuilding the tunnel and notifying the caller whenever the URL changes.
 */
export async function tryStartFreeDirectTunnel(
  token: string,
  onCancelDispatch?: (id: string) => void,
  onUrlChanged?: (publicUrl: string | null) => void
): Promise<DirectTunnelHandle | null> {
  const bin = resolveCloudflaredBinary();
  if (!bin) {
    appendLog('未检测到本地 cloudflared，将继续仅使用 Gist 云端通道');
    return null;
  }

  const dispatches = new Map<string, DispatchRecord>();
  let heartbeat: BridgeHeartbeat | null = null;
  let closed = false;

  const server = http.createServer(async (req, res) => {
    try {
      if (req.method === 'OPTIONS') {
        res.writeHead(204, CORS_HEADERS);
        res.end();
        return;
      }

      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      const pathname = url.pathname.replace(/\/+$/, '') || '/';

      if (req.method === 'GET' && pathname === '/health') {
        writeJson(res, 200, { ok: true, mode: 'direct-tunnel', time: new Date().toISOString() });
        return;
      }

      const auth = req.headers.authorization ?? '';
      if (token && auth !== `Bearer ${token}`) {
        writeJson(res, 401, { error: 'Unauthorized' });
        return;
      }

      if (req.method === 'GET' && pathname === '/api/bridge/status') {
        writeJson(
          res,
          200,
          heartbeat
            ? { ...heartbeat, online: true, lastSeenAt: new Date().toISOString() }
            : { online: true, busy: false, lastSeenAt: new Date().toISOString() }
        );
        return;
      }

      if (req.method === 'GET' && pathname === '/api/dispatches') {
        const limit = Math.min(Math.max(Number(url.searchParams.get('limit') ?? 40), 1), 100);
        const list = [...dispatches.values()]
          .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
          .slice(0, limit);
        writeJson(res, 200, { dispatches: list });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/dispatches') {
        const body = (await readJsonBody(req)) as MailboxDispatchCreateInput;
        if (!body?.title?.trim() || !body?.prompt?.trim()) {
          writeJson(res, 400, { error: 'title and prompt are required' });
          return;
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
          progressMessage: '已直达电脑，等待 DSH 秒领单…',
          createdAt: now,
          updatedAt: now,
        };
        dispatches.set(record.id, record);
        if (dispatches.size > 100) {
          const oldest = [...dispatches.values()].sort(
            (a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt)
          )[0];
          if (oldest) dispatches.delete(oldest.id);
        }
        writeJson(res, 201, { dispatch: record });
        return;
      }

      const cancelMatch = pathname.match(/^\/api\/dispatches\/([^/]+)\/cancel$/);
      if (req.method === 'POST' && cancelMatch?.[1]) {
        const id = decodeURIComponent(cancelMatch[1]);
        const existing = dispatches.get(id);
        if (existing) {
          if (
            existing.status !== 'completed' &&
            existing.status !== 'failed' &&
            existing.status !== 'cancelled'
          ) {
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
            dispatches.set(id, updated);
            onCancelDispatch?.(id);
            writeJson(res, 200, { dispatch: updated });
            return;
          }
          writeJson(res, 200, { dispatch: existing });
          return;
        }
        onCancelDispatch?.(id);
        writeJson(res, 200, { ok: true, cancelledId: id });
        return;
      }

      // ── School (dzhz :server) read/auth proxy routes over existing direct tunnel ──
      if (req.method === 'GET' && pathname === '/api/school/status') {
        writeJson(res, 200, await getSchoolStatus());
        return;
      }

      if (req.method === 'POST' && pathname === '/api/school/login') {
        const body = (await readJsonBody(req)) as { username?: string; password?: string };
        if (!body?.username?.trim() || !body?.password) {
          writeJson(res, 400, { ok: false, message: '请提供学号与密码' });
          return;
        }
        writeJson(res, 200, await loginSchool(body.username, body.password));
        return;
      }

      if (req.method === 'POST' && pathname === '/api/school/logout') {
        writeJson(res, 200, await logoutSchool());
        return;
      }

      if (req.method === 'GET' && pathname === '/api/school/mfa') {
        writeJson(res, 200, await getSchoolMfa());
        return;
      }

      if (req.method === 'POST' && pathname === '/api/school/mfa') {
        const body = (await readJsonBody(req)) as { code?: string; cancel?: boolean };
        writeJson(res, 200, await submitSchoolMfa(body ?? {}));
        return;
      }

      if (req.method === 'GET' && pathname === '/api/school/sync') {
        writeJson(res, 200, await fetchSchoolSync());
        return;
      }

      if (req.method === 'GET' && pathname === '/api/school/query') {
        const kindParam = (url.searchParams.get('kind') ?? 'homework') as SchoolQueryKind;
        const allowed: SchoolQueryKind[] = [
          'schedule',
          'exams',
          'homework',
          'grades',
          'notices',
          'emptyrooms',
        ];
        const kind: SchoolQueryKind = allowed.includes(kindParam) ? kindParam : 'homework';
        const q = url.searchParams.get('q') ?? '';
        writeJson(res, 200, await querySchoolInfo(kind, q));
        return;
      }

      writeJson(res, 404, { error: 'Not Found' });
    } catch (err) {
      writeJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
    }
  });

  const port = await new Promise<number>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (addr && typeof addr === 'object') resolve(addr.port);
      else reject(new Error('Failed to bind local tunnel mailbox port'));
    });
  });

  let activeChild: ChildProcess | null = null;
  let currentPublicUrl = '';
  let currentMetricsAddr = '';
  let initialStartupDone = false;
  let tunnelReadyAt = 0;
  let consecutiveHealthFails = 0;
  let reconnectAttempt = 0;
  let startingPromise: Promise<string | null> | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let healthCheckInFlight = false;

  const scheduleReconnect = (reason: string) => {
    if (closed || reconnectTimer) return;
    const delayMs = Math.min(5_000 * Math.pow(2, reconnectAttempt), 60_000);
    reconnectAttempt += 1;
    appendLog(`直连隧道异常 (${reason})，将在 ${Math.round(delayMs / 1000)} 秒后自动重连…`);
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      if (!closed) {
        void startOrRestartTunnel(reason);
      }
    }, delayMs);
  };

  const spawnCloudflaredOnce = async (): Promise<string | null> => {
    if (closed) return null;

    if (activeChild) {
      const stale = activeChild;
      activeChild = null;
      killChildProcessTree(stale);
    }

    const child: ChildProcess = spawn(
      bin,
      [
        'tunnel',
        '--url',
        `http://127.0.0.1:${port}`,
        '--metrics',
        '127.0.0.1:0',
        '--no-autoupdate',
        '--protocol',
        'http2',
        '--edge-ip-version',
        '4',
        '--retries',
        '5',
      ],
      {
        shell: false,
        windowsHide: true,
        env: buildTunnelEnv(),
        stdio: ['ignore', 'pipe', 'pipe'],
      }
    );

    activeChild = child;

    const result = await new Promise<{ url: string; metricsAddr: string } | null>((resolve) => {
      let settled = false;
      let foundUrl: string | null = null;
      let foundMetrics = '';
      const done = (val: { url: string; metricsAddr: string } | null) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(val);
      };

      const inspect = (chunk: Buffer) => {
        const text = chunk.toString('utf8');
        const metricsMatch = text.match(/Starting metrics server on (127\.0\.0\.1:\d+)/i);
        if (metricsMatch?.[1]) {
          foundMetrics = metricsMatch[1];
        }
        const match = text.match(/https:\/\/[a-z0-9]+-[a-z0-9-]+\.trycloudflare\.com/i);
        if (match?.[0] && match[0].toLowerCase() !== 'https://api.trycloudflare.com') {
          foundUrl = match[0];
        }
        if (foundUrl && /Registered tunnel connection/i.test(text)) {
          done({ url: foundUrl, metricsAddr: foundMetrics });
        }
      };

      child.stdout?.on('data', inspect);
      child.stderr?.on('data', inspect);
      child.once('error', () => done(null));
      child.once('exit', () => done(null));

      const timer = setTimeout(
        () => done(foundUrl ? { url: foundUrl, metricsAddr: foundMetrics } : null),
        25_000
      );
    });

    if (!result || closed || activeChild !== child) {
      killChildProcessTree(child);
      if (activeChild === child) activeChild = null;
      return null;
    }

    currentPublicUrl = result.url;
    currentMetricsAddr = result.metricsAddr;
    tunnelReadyAt = Date.now();
    consecutiveHealthFails = 0;
    reconnectAttempt = 0;
    if (heartbeat) {
      heartbeat = { ...heartbeat, directTunnelUrl: result.url, directTunnelToken: token };
    }
    appendLog(
      `免费无冷却直连隧道已就绪: ${result.url} -> http://127.0.0.1:${port}${result.metricsAddr ? ` (metrics=${result.metricsAddr})` : ''}`
    );

    child.once('exit', (code, signal) => {
      if (closed || activeChild !== child) return;
      activeChild = null;
      currentPublicUrl = '';
      currentMetricsAddr = '';
      onUrlChanged?.(null);
      scheduleReconnect(`cloudflared 进程退出 code=${code ?? 'null'} signal=${signal ?? 'none'}`);
    });

    child.once('error', (err) => {
      if (closed || activeChild !== child) return;
      activeChild = null;
      currentPublicUrl = '';
      currentMetricsAddr = '';
      onUrlChanged?.(null);
      scheduleReconnect(`cloudflared 进程错误: ${err.message}`);
    });

    return result.url;
  };

  const startOrRestartTunnel = async (reason: string): Promise<string | null> => {
    if (closed) return null;
    if (startingPromise) return startingPromise;
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }

    startingPromise = (async () => {
      const prevUrl = currentPublicUrl;
      const nextUrl = await spawnCloudflaredOnce();
      if (nextUrl) {
        if (initialStartupDone && nextUrl !== prevUrl) {
          onUrlChanged?.(nextUrl);
        }
        return nextUrl;
      }
      currentPublicUrl = '';
      currentMetricsAddr = '';
      if (initialStartupDone && prevUrl) {
        onUrlChanged?.(null);
      }
      scheduleReconnect(`${reason}: 建立隧道超时或失败`);
      return null;
    })();

    try {
      return await startingPromise;
    } finally {
      startingPromise = null;
    }
  };

  const probeLocalCloudflaredReady = async (): Promise<'ok' | 'dead' | 'transient'> => {
    if (!currentPublicUrl || !activeChild || activeChild.exitCode !== null) {
      return 'dead';
    }
    if (!currentMetricsAddr) {
      return 'ok';
    }
    try {
      const res = await fetch(`http://${currentMetricsAddr}/ready`, {
        method: 'GET',
        cache: 'no-store',
        signal: AbortSignal.timeout(HEALTH_CHECK_TIMEOUT_MS),
      });
      if (res.ok) {
        const data = (await res.json().catch(() => null)) as { readyConnections?: number } | null;
        if (!data || typeof data.readyConnections !== 'number' || data.readyConnections > 0) {
          return 'ok';
        }
        return 'transient';
      }
      if (res.status === 503) {
        return 'transient';
      }
      return 'transient';
    } catch {
      return 'transient';
    }
  };

  const checkHealthAndRecover = async (reason = 'periodic'): Promise<void> => {
    if (closed || healthCheckInFlight || startingPromise) return;
    if (!currentPublicUrl || !activeChild || activeChild.exitCode !== null) {
      if (!reconnectTimer) {
        void startOrRestartTunnel(reason);
      }
      return;
    }
    if (reason === 'periodic' && Date.now() - tunnelReadyAt < STARTUP_GRACE_MS) {
      return;
    }

    healthCheckInFlight = true;
    try {
      const status = await probeLocalCloudflaredReady();
      if (status === 'ok') {
        consecutiveHealthFails = 0;
        return;
      }

      if (status === 'dead') {
        appendLog(`检测到 cloudflared 进程已停止 (${reason})，正在立即重建隧道…`);
        consecutiveHealthFails = 0;
        await startOrRestartTunnel(`health-dead:${reason}`);
        return;
      }

      consecutiveHealthFails += 1;
      const threshold = reason === 'system-wake' ? 1 : MAX_CONSECUTIVE_HEALTH_FAILS;
      if (consecutiveHealthFails >= threshold) {
        appendLog(
          `直连隧道边缘连接连续 ${consecutiveHealthFails} 次未就绪 (${reason})，正在重建隧道…`
        );
        consecutiveHealthFails = 0;
        await startOrRestartTunnel(`ready-0:${reason}`);
      }
    } finally {
      healthCheckInFlight = false;
    }
  };

  // Attempt initial tunnel startup (even if network is down at boot, keep handle alive for auto-retry)
  await startOrRestartTunnel('startup');
  initialStartupDone = true;

  const healthTimer = setInterval(() => {
    if (!closed) {
      void checkHealthAndRecover('periodic');
    }
  }, HEALTH_CHECK_INTERVAL_MS);

  return {
    get publicUrl() {
      return currentPublicUrl;
    },
    token,
    isAlive() {
      return Boolean(!closed && currentPublicUrl && activeChild && activeChild.exitCode === null);
    },
    setHeartbeat(hb) {
      heartbeat = currentPublicUrl
        ? { ...hb, directTunnelUrl: currentPublicUrl, directTunnelToken: token }
        : hb;
    },
    claimNextDispatch() {
      const oldest = [...dispatches.values()]
        .filter((d) => d.status === 'queued')
        .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))[0];
      if (!oldest) return null;
      const updated: DispatchRecord = {
        ...oldest,
        status: 'running',
        progressMessage: '电脑版 DSH 已秒领单，正在执行…',
        updatedAt: new Date().toISOString(),
      };
      dispatches.set(updated.id, updated);
      return updated;
    },
    patchDispatch(id, patch) {
      const existing = dispatches.get(id);
      if (!existing) return;
      if (existing.status === 'cancelled' && patch.status !== 'cancelled') return;
      const now = new Date().toISOString();
      const nextStatus = patch.status ?? existing.status;
      const isTerminal =
        nextStatus === 'completed' || nextStatus === 'failed' || nextStatus === 'cancelled';
      dispatches.set(id, {
        ...existing,
        status: nextStatus,
        progressMessage: patch.progressMessage ?? existing.progressMessage,
        sessionId: patch.sessionId ?? patch.result?.sessionId ?? existing.sessionId,
        result: patch.result ?? existing.result,
        error: patch.error ?? existing.error,
        attachments: isTerminal ? undefined : existing.attachments,
        updatedAt: now,
        completedAt: isTerminal ? now : existing.completedAt,
      });
    },
    checkHealthAndRecover,
    close() {
      closed = true;
      clearInterval(healthTimer);
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      killChildProcessTree(activeChild);
      activeChild = null;
      currentPublicUrl = '';
      server.close();
    },
  };
}
