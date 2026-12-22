import test from 'node:test';
import assert from 'node:assert/strict';
import type { BridgeHeartbeat, DispatchRecord } from '@shixiang/shared';
import { handleMailboxRequest, type MailboxStore } from './core.ts';

function createMemoryStore(): MailboxStore {
  const map = new Map<string, DispatchRecord>();
  let hb: BridgeHeartbeat | null = null;
  return {
    async listDispatches(limit) {
      return [...map.values()]
        .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
        .slice(0, limit);
    },
    async getDispatch(id) {
      return map.get(id) ?? null;
    },
    async saveDispatch(record) {
      map.set(record.id, record);
    },
    async getHeartbeat() {
      return hb;
    },
    async saveHeartbeat(next) {
      hb = next;
    },
  };
}

test('full mailbox lifecycle: auth -> create -> heartbeat -> claim -> complete', async () => {
  const store = createMemoryStore();
  const opts = { token: 'secret-123', mode: 'test' };
  const authHeaders = {
    Authorization: 'Bearer secret-123',
    'Content-Type': 'application/json',
  };

  // Unauthorized rejected
  const unauth = await handleMailboxRequest(
    new Request('http://localhost/api/dispatches'),
    store,
    opts
  );
  assert.equal(unauth.status, 401);

  // Mobile enqueues dispatch
  const createRes = await handleMailboxRequest(
    new Request('http://localhost/api/dispatches', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        kind: 'quick_action',
        title: '查 MOOC 截止时间',
        prompt: '登录 MOOC 检查最新作业截止时间',
        permission: 'restricted',
      }),
    }),
    store,
    opts
  );
  assert.equal(createRes.status, 201);
  const { dispatch } = (await createRes.json()) as { dispatch: DispatchRecord };
  assert.equal(dispatch.status, 'queued');

  // Bridge sends heartbeat
  const hbRes = await handleMailboxRequest(
    new Request('http://localhost/api/bridge/heartbeat', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ busy: false, hostname: 'WIN-PC', dshVersion: '0.3.0-rc.1' }),
    }),
    store,
    opts
  );
  assert.equal(hbRes.status, 200);

  const statusRes = await handleMailboxRequest(
    new Request('http://localhost/api/bridge/status', { headers: authHeaders }),
    store,
    opts
  );
  const status = (await statusRes.json()) as BridgeHeartbeat;
  assert.equal(status.online, true);
  assert.equal(status.hostname, 'WIN-PC');

  // Bridge claims oldest queued dispatch
  const claimRes = await handleMailboxRequest(
    new Request('http://localhost/api/bridge/claim', { method: 'POST', headers: authHeaders }),
    store,
    opts
  );
  const claimed = (await claimRes.json()) as { dispatch: DispatchRecord | null };
  assert.equal(claimed.dispatch?.id, dispatch.id);
  assert.equal(claimed.dispatch?.status, 'claimed');

  // Bridge completes dispatch with write-back data
  const patchRes = await handleMailboxRequest(
    new Request(`http://localhost/api/dispatches/${dispatch.id}`, {
      method: 'PATCH',
      headers: authHeaders,
      body: JSON.stringify({
        status: 'completed',
        sessionId: 'session-xyz',
        result: {
          summary: '查到 1 项新截止时间',
          extractedChanges: [
            {
              action: 'create',
              kind: 'task',
              title: 'MOOC 第六章测验',
              dueAt: '2026-12-26T23:59:00+08:00',
              confidence: 'high',
            },
          ],
        },
      }),
    }),
    store,
    opts
  );
  assert.equal(patchRes.status, 200);
  const patched = (await patchRes.json()) as { dispatch: DispatchRecord };
  assert.equal(patched.dispatch.status, 'completed');
  assert.equal(patched.dispatch.sessionId, 'session-xyz');
  assert.equal(patched.dispatch.result?.extractedChanges?.length, 1);
});

test('cancel dispatch transitions to cancelled and blocks stale completion overwrites', async () => {
  const store = createMemoryStore();
  const opts = { token: 'secret-123', mode: 'test' };
  const authHeaders = {
    Authorization: 'Bearer secret-123',
    'Content-Type': 'application/json',
  };

  const createRes = await handleMailboxRequest(
    new Request('http://localhost/api/dispatches', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        kind: 'chat',
        title: '测试终止任务',
        prompt: '跑一个长任务',
        permission: 'full',
      }),
    }),
    store,
    opts
  );
  const { dispatch } = (await createRes.json()) as { dispatch: DispatchRecord };

  const cancelRes = await handleMailboxRequest(
    new Request(`http://localhost/api/dispatches/${dispatch.id}/cancel`, {
      method: 'POST',
      headers: authHeaders,
    }),
    store,
    opts
  );
  assert.equal(cancelRes.status, 200);
  const cancelled = (await cancelRes.json()) as { dispatch: DispatchRecord };
  assert.equal(cancelled.dispatch.status, 'cancelled');
  assert.ok(cancelled.dispatch.completedAt);

  // Stale worker PATCH cannot overwrite cancelled status
  const latePatchRes = await handleMailboxRequest(
    new Request(`http://localhost/api/dispatches/${dispatch.id}`, {
      method: 'PATCH',
      headers: authHeaders,
      body: JSON.stringify({ status: 'completed', result: { summary: 'late' } }),
    }),
    store,
    opts
  );
  const latePatch = (await latePatchRes.json()) as { dispatch: DispatchRecord };
  assert.equal(latePatch.dispatch.status, 'cancelled');
});
