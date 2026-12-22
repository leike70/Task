import type { BridgeHeartbeat, DispatchRecord } from '@shixiang/shared';
import { handleMailboxRequest, type MailboxStore } from './core.ts';

interface KVNamespace {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
}

interface Env {
  MAILBOX_KV: KVNamespace;
  MAILBOX_TOKEN?: string;
}

const INDEX_KEY = 'dispatch:index';
const HEARTBEAT_KEY = 'bridge:heartbeat';
const DISPATCH_TTL_SECONDS = 7 * 24 * 60 * 60; // 7 days auto-cleanup for free KV tier

function createKvStore(kv: KVNamespace): MailboxStore {
  return {
    async listDispatches(limit: number): Promise<DispatchRecord[]> {
      const rawIndex = await kv.get(INDEX_KEY);
      const ids: string[] = rawIndex ? JSON.parse(rawIndex) : [];
      const slice = ids.slice(0, limit);
      const records = await Promise.all(
        slice.map(async (id) => {
          const raw = await kv.get(`dispatch:${id}`);
          return raw ? (JSON.parse(raw) as DispatchRecord) : null;
        })
      );
      return records.filter((r): r is DispatchRecord => r !== null);
    },

    async getDispatch(id: string): Promise<DispatchRecord | null> {
      const raw = await kv.get(`dispatch:${id}`);
      return raw ? (JSON.parse(raw) as DispatchRecord) : null;
    },

    async saveDispatch(record: DispatchRecord): Promise<void> {
      await kv.put(`dispatch:${record.id}`, JSON.stringify(record), {
        expirationTtl: DISPATCH_TTL_SECONDS,
      });
      const rawIndex = await kv.get(INDEX_KEY);
      const ids: string[] = rawIndex ? JSON.parse(rawIndex) : [];
      const next = [record.id, ...ids.filter((x) => x !== record.id)].slice(0, 120);
      await kv.put(INDEX_KEY, JSON.stringify(next));
    },

    async getHeartbeat(): Promise<BridgeHeartbeat | null> {
      const raw = await kv.get(HEARTBEAT_KEY);
      return raw ? (JSON.parse(raw) as BridgeHeartbeat) : null;
    },

    async saveHeartbeat(hb: BridgeHeartbeat): Promise<void> {
      await kv.put(HEARTBEAT_KEY, JSON.stringify(hb), { expirationTtl: 300 });
    },
  };
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const store = createKvStore(env.MAILBOX_KV);
    return handleMailboxRequest(request, store, {
      token: env.MAILBOX_TOKEN ?? '',
      mode: 'cloudflare-worker',
    });
  },
};
