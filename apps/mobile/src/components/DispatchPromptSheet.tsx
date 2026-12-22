import { useEffect, useState } from 'react';
import { Loader2, ShieldAlert, ShieldCheck, Sparkles, Zap } from 'lucide-react';
import type { DispatchPermission, Item } from '@shixiang/shared';
import { extractItemHighlights, formatItemTimeDisplay } from '../lib/format';
import { SheetDialog } from './SheetDialog';

interface DispatchPromptSheetProps {
  item: Item | null;
  defaultPermission: DispatchPermission;
  onClose: () => void;
  onSubmit: (params: {
    kind: 'item_task';
    title: string;
    prompt: string;
    permission: DispatchPermission;
    itemId: string;
    sessionId?: string;
  }) => Promise<unknown>;
}

const PROMPT_TEMPLATES = [
  {
    label: '查进展与截止',
    build: (item: Item) =>
      `请帮我核查「${item.title}」的最新状态或截止时间${
        item.location ? `（地点/平台：${item.location}）` : ''
      }，如有变动请通过结构化 JSON 回写到手机。`,
  },
  {
    label: '起草材料初稿',
    build: (item: Item) =>
      `请针对「${item.title}」${
        item.notes ? `（要求：${item.notes}）` : ''
      }在工作区帮我起草一份清晰的大纲或材料初稿，并把生成的文件路径返回到手机。`,
  },
  {
    label: '检查电脑相关文件',
    build: (item: Item) =>
      `请帮我在电脑桌面和常用目录里查找与「${item.title}」相关的已有文件或资料，整理清单并汇报给我。`,
  },
];

export function DispatchPromptSheet({
  item,
  defaultPermission,
  onClose,
  onSubmit,
}: DispatchPromptSheetProps) {
  const [instruction, setInstruction] = useState('');
  const [permission, setPermission] = useState<DispatchPermission>(defaultPermission);
  const [reuseSession, setReuseSession] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!item) return;
    setInstruction(PROMPT_TEMPLATES[0]!.build(item));
    setPermission(defaultPermission);
    setReuseSession(Boolean(item.dshSessionId));
    setError(null);
  }, [item, defaultPermission]);

  if (!item) return null;

  const timeInfo = formatItemTimeDisplay(item);
  const highlights = extractItemHighlights(item);

  const handleSend = async () => {
    if (!instruction.trim()) return;
    setSending(true);
    setError(null);
    try {
      await onSubmit({
        kind: 'item_task',
        title: item.title,
        prompt: instruction.trim(),
        permission,
        itemId: item.id,
        sessionId: reuseSession ? item.dshSessionId : undefined,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSending(false);
    }
  };

  return (
    <SheetDialog open={Boolean(item)} onClose={onClose} title="交给电脑版 DSH">
      <div className="m3-sheet-stack">
        {/* Compact Item Context Pill Card */}
        <div className="m3-artifact-card">
          <span className="m3-artifact-title">{item.title}</span>
          <span className="m3-artifact-path">
            {timeInfo.hasTime ? timeInfo.exactText : '随时待办'}
            {highlights.location ? ` · ${highlights.location}` : ''}
          </span>
        </div>

        {/* One-Tap Scenario Presets */}
        <div className="m3-quick-presets">
          {PROMPT_TEMPLATES.map((tpl) => (
            <button
              key={tpl.label}
              type="button"
              className="m3-tonal-chip"
              onClick={() => setInstruction(tpl.build(item))}
            >
              <Sparkles size={12} />
              {tpl.label}
            </button>
          ))}
        </div>

        <div className="m3-capture-canvas">
          <textarea
            id="dispatch-prompt"
            className="m3-capture-textarea"
            style={{ minHeight: 110 }}
            value={instruction}
            onChange={(e) => setInstruction(e.target.value)}
          />
          <div className="m3-capture-bar">
            <button
              type="button"
              className="m3-engine-pill"
              onClick={() =>
                setPermission((p) => (p === 'restricted' ? 'full' : 'restricted'))
              }
            >
              {permission === 'full' ? <ShieldAlert size={13} /> : <ShieldCheck size={13} />}
              <span>{permission === 'full' ? '全权限执行' : '受限安全区'}</span>
            </button>

            {item.dshSessionId && (
              <label className="m3-inline-check">
                <input
                  type="checkbox"
                  checked={reuseSession}
                  onChange={(e) => setReuseSession(e.target.checked)}
                />
                <span>续接上次会话</span>
              </label>
            )}
          </div>
        </div>

        {error && <div className="m3-inline-feedback err">{error}</div>}

        <button
          type="button"
          className="m3-btn-filled"
          disabled={sending || !instruction.trim()}
          onClick={() => void handleSend()}
        >
          {sending ? <Loader2 size={16} className="spin" /> : <Zap size={16} />}
          {sending ? '正在发送…' : '立即派单给电脑'}
        </button>
      </div>
    </SheetDialog>
  );
}
