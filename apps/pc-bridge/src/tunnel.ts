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
} from '@shixiang/shared';
import { BRIDGE_HOME, appendLog } from './config.ts';

export interface DirectTunnelHandle {
  publicUrl: string;
  token: string;
  setHeartbeat(hb: BridgeHeartbeat): void;
  claimNextDispatch(): DispatchRecord | null;
  patchDispatch(id: string, patch: MailboxDispatchUpdateInput): void;
  close(): void;
}

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PATCH, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
};

function resolveCloudflaredBinary(): string | null {
  const localBin = path.join(
    BRIDGE_HOME,
    'bin',
    process.platform === 'win32' ? 'cloudflared.exe' : 'cloudflared'
  );
  if (fs.existsSync(localBin)) return localBin;
  return null;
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

/**
 * Starts a local embedded HTTP mailbox + free Cloudflare Quick Tunnel (zero account,
 * zero rate-limit, zero cooldown) so the mobile client can chat & dispatch directly.
 */
export async function tryStartFreeDirectTunnel(
  token: string,
  onCancelDispatch?: (id: string) => void
): Promise<DirectTunnelHandle | null> {
  const bin = resolveCloudflaredBinary();
  if (!bin) {
    appendLog('未检测到本地 cloudflared，将继续仅使用 Gist 云端通道');
    return null;
  }

  const dispatches = new Map<string, DispatchRecord>();
  let heartbeat: BridgeHeartbeat | null = null;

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
        // Even if the dispatch originated from Gist fallback, forward cancel to the running bridge
        onCancelDispatch?.(id);
        writeJson(res, 200, { ok: true, cancelledId: id });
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

  const child: ChildProcess = spawn(
    bin,
    [
      'tunnel',
      '--url',
      `http://127.0.0.1:${port}`,
      '--no-autoupdate',
      '--protocol',
      'http2',
      '--edge-ip-version',
      '4',
    ],
    {
      shell: false,
      windowsHide: true,
      env: tunnelEnv,
      stdio: ['ignore', 'pipe', 'pipe'],
    }
  );

  const publicUrl = await new Promise<string | null>((resolve) => {
    let settled = false;
    let foundUrl: string | null = null;
    const done = (url: string | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(url);
    };

    const inspect = (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      // Only match actual multi-word quick-tunnel hostnames, never api.trycloudflare.com
      const match = text.match(/https:\/\/[a-z0-9]+-[a-z0-9-]+\.trycloudflare\.com/i);
      if (match?.[0] && match[0].toLowerCase() !== 'https://api.trycloudflare.com') {
        foundUrl = match[0];
      }
      if (foundUrl && /Registered tunnel connection/i.test(text)) {
        done(foundUrl);
      }
    };

    child.stdout?.on('data', inspect);
    child.stderr?.on('data', inspect);
    child.once('error', () => done(null));
    child.once('exit', () => done(null));

    const timer = setTimeout(() => done(foundUrl), 25_000);
  });

  if (!publicUrl) {
    appendLog('启动免费直连隧道超时，将回退至 Gist 云端通道');
    try {
      child.kill();
    } catch {
      // ignore
    }
    server.close();
    return null;
  }

  appendLog(`免费无冷却直连隧道已就绪: ${publicUrl} -> http://127.0.0.1:${port}`);

  return {
    publicUrl,
    token,
    setHeartbeat(hb) {
      heartbeat = { ...hb, directTunnelUrl: publicUrl, directTunnelToken: token };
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
    close() {
      try {
        child.kill();
      } catch {
        // ignore
      }
      server.close();
    },
  };
}
