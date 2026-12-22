import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { BridgeHeartbeat, DispatchRecord } from '@shixiang/shared';
import { handleMailboxRequest, type MailboxStore } from './core.ts';

interface PersistedData {
  dispatches: Record<string, DispatchRecord>;
  heartbeat: BridgeHeartbeat | null;
}

export function createFileMailboxStore(filePath: string): MailboxStore {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });

  let state: PersistedData = { dispatches: {}, heartbeat: null };
  if (fs.existsSync(filePath)) {
    try {
      state = JSON.parse(fs.readFileSync(filePath, 'utf8')) as PersistedData;
    } catch {
      state = { dispatches: {}, heartbeat: null };
    }
  }

  const persist = () => {
    const sorted = Object.values(state.dispatches)
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
      .slice(0, 150);
    state.dispatches = Object.fromEntries(sorted.map((d) => [d.id, d]));
    fs.writeFileSync(filePath, JSON.stringify(state, null, 2), 'utf8');
  };

  return {
    async listDispatches(limit: number) {
      return Object.values(state.dispatches)
        .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
        .slice(0, limit);
    },
    async getDispatch(id: string) {
      return state.dispatches[id] ?? null;
    },
    async saveDispatch(record: DispatchRecord) {
      state.dispatches[record.id] = record;
      persist();
    },
    async getHeartbeat() {
      return state.heartbeat;
    },
    async saveHeartbeat(hb: BridgeHeartbeat) {
      state.heartbeat = hb;
      persist();
    },
  };
}

export function startNodeMailboxServer(options?: {
  port?: number;
  host?: string;
  token?: string;
  dataFile?: string;
}): http.Server {
  const port = options?.port ?? Number(process.env.PORT ?? 8787);
  const host = options?.host ?? process.env.HOST ?? '0.0.0.0';
  const token = options?.token ?? process.env.MAILBOX_TOKEN ?? 'shixiang-local-dev-token';
  const dataFile =
    options?.dataFile ??
    process.env.MAILBOX_DATA_FILE ??
    path.resolve(process.cwd(), 'data', 'mailbox.json');

  const store = createFileMailboxStore(dataFile);

  const server = http.createServer(async (req, res) => {
    try {
      const origin = `http://${req.headers.host ?? `127.0.0.1:${port}`}`;
      const url = new URL(req.url ?? '/', origin);
      const chunks: Buffer[] = [];
      for await (const chunk of req) {
        chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
      }
      const rawBody = Buffer.concat(chunks);
      const webReq = new Request(url.toString(), {
        method: req.method,
        headers: req.headers as Record<string, string>,
        body: req.method === 'GET' || req.method === 'HEAD' ? undefined : rawBody,
      });

      const webRes = await handleMailboxRequest(webReq, store, { token, mode: 'node-standalone' });
      res.statusCode = webRes.status;
      webRes.headers.forEach((v, k) => res.setHeader(k, v));
      const buf = Buffer.from(await webRes.arrayBuffer());
      res.end(buf);
    } catch (err) {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }));
    }
  });

  server.listen(port, host, () => {
    console.log(`[shixiang-mailbox] listening on http://${host}:${port}`);
    console.log(`[shixiang-mailbox] token: ${token}`);
    console.log(`[shixiang-mailbox] data file: ${dataFile}`);
  });

  return server;
}

const isMain =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]!).toLowerCase() ===
    path.resolve(fileURLToPath(import.meta.url)).toLowerCase();

if (isMain) {
  startNodeMailboxServer();
}
