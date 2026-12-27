import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowUpRight,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  FileText,
  GitBranch,
  Image as ImageIcon,
  Laptop,
  Link2,
  MapPin,
  Pencil,
  RotateCcw,
  Sparkles,
  Square,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import { isItemOverdue, type DispatchRecord, type Intake, type Item } from '@shixiang/shared';
import {
  extractItemHighlights,
  formatItemTimeDisplay,
  fromDatetimeLocalValue,
  toDatetimeLocalValue,
} from '../lib/format';
import { SheetDialog } from './SheetDialog';

interface ItemDetailSheetProps {
  item: Item | null;
  linkedItem?: Item | null;
  sourceIntake?: Intake;
  relatedDispatches: DispatchRecord[];
  onClose: () => void;
  onOpenLinkedItem?: (id: string) => void;
  onSplitDual?: (
    id: string,
    override?: {
      title?: string;
      location?: string;
      summary?: string;
      notes?: string;
      startAt?: string | null;
      dueAt?: string | null;
      tags?: string[];
    }
  ) => void;
  onToggleDone: (id: string) => void;
  onUpdate: (id: string, patch: Partial<Item>) => void;
  onDelete: (id: string) => void;
  onOpenDispatchForItem: (item: Item) => void;
  onCancelDispatch: (dispatchId: string) => void;
  onNotify: (msg: string) => void;
}

function buildQuickDateIso(offsetDays: number, hour: number, minute: number): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  d.setHours(hour, minute, 0, 0);
  return d.toISOString();
}

export function ItemDetailSheet({
  item,
  linkedItem,
  sourceIntake,
  relatedDispatches,
  onClose,
  onOpenLinkedItem,
  onSplitDual,
  onToggleDone,
  onUpdate,
  onDelete,
  onOpenDispatchForItem,
  onCancelDispatch,
  onNotify,
}: ItemDetailSheetProps) {
  const [editing, setEditing] = useState(false);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [kind, setKind] = useState<'task' | 'event'>('task');
  const [location, setLocation] = useState('');
  const [summaryText, setSummaryText] = useState('');
  const [notes, setNotes] = useState('');
  const [startDateValue, setStartDateValue] = useState('');
  const [dueDateValue, setDueDateValue] = useState('');
  const [tagsText, setTagsText] = useState('');

  useEffect(() => {
    if (!item) {
      setEditing(false);
      setLightboxUrl(null);
      return;
    }
    setTitle(item.title);
    setKind(item.kind);
    setLocation(item.location ?? '');
    setSummaryText(item.summary ?? '');
    setNotes(item.notes ?? '');
    setStartDateValue(toDatetimeLocalValue(item.startAt));
    setDueDateValue(toDatetimeLocalValue(item.dueAt));
    setTagsText(item.tags.join(', '));
  }, [item]);

  // Reset to read view whenever opening a different item
  useEffect(() => {
    setEditing(false);
    setLightboxUrl(null);
  }, [item?.id]);

  if (!item) return null;

  const nowMs = Date.now();
  const isDone = item.status === 'done';
  const overdue = isItemOverdue(item, nowMs);
  const timeInfo = formatItemTimeDisplay(item, nowMs);
  const highlights = extractItemHighlights(item);

  const handleSave = () => {
    if (!title.trim()) return;
    const startIso = fromDatetimeLocalValue(startDateValue);
    const dueIso = fromDatetimeLocalValue(dueDateValue);
    const tags = tagsText
      .split(/[,，\s]+/)
      .map((s) => s.replace(/^#/, '').trim())
      .filter(Boolean);
    onUpdate(item.id, {
      title: title.trim(),
      kind,
      location: location.trim() || undefined,
      summary: summaryText.replace(/\s+/g, ' ').trim() || undefined,
      notes: notes.trim() || undefined,
      startAt: startIso,
      dueAt: dueIso,
      tags,
    });
    setEditing(false);
    onNotify('已保存修改（开始与截止时间均会按设置提醒）');
  };

  const handleQuickReschedule = (offsetDays: number, label: string) => {
    const startMs = item.startAt ? Date.parse(item.startAt) : Number.NaN;
    const dueMs = item.dueAt ? Date.parse(item.dueAt) : Number.NaN;
    const hasStart = !Number.isNaN(startMs);
    const hasDue = !Number.isNaN(dueMs);

    if (hasStart && hasDue) {
      const spanMs = dueMs - startMs;
      const newStartIso = buildQuickDateIso(offsetDays, new Date(startMs).getHours(), new Date(startMs).getMinutes());
      const newDueIso = new Date(Date.parse(newStartIso) + spanMs).toISOString();
      onUpdate(item.id, { startAt: newStartIso, dueAt: newDueIso });
    } else if (hasStart || (!hasDue && item.kind === 'event')) {
      const base = hasStart ? new Date(startMs) : null;
      const iso = buildQuickDateIso(offsetDays, base ? base.getHours() : 14, base ? base.getMinutes() : 0);
      onUpdate(item.id, { startAt: iso });
    } else {
      const base = hasDue ? new Date(dueMs) : null;
      const iso = buildQuickDateIso(offsetDays, base ? base.getHours() : 23, base ? base.getMinutes() : 59);
      onUpdate(item.id, { dueAt: iso });
    }
    onNotify(`已调整时间至${label}`);
  };

  const leadingAction = editing ? (
    <button
      type="button"
      className="m3-back-btn"
      aria-label="返回详情"
      onClick={() => setEditing(false)}
    >
      <ArrowLeft size={19} strokeWidth={2.2} />
    </button>
  ) : undefined;

  const trailingAction = !editing ? (
    <button
      type="button"
      className="m3-sheet-action-btn"
      onClick={() => setEditing(true)}
      aria-label="编辑事项"
      title="编辑"
    >
      <Pencil size={17} />
    </button>
  ) : undefined;

  return (
    <SheetDialog
      open={Boolean(item)}
      onClose={onClose}
      title={editing ? '编辑事项' : ''}
      leadingAction={leadingAction}
      trailingAction={trailingAction}
    >
      {!editing ? (
        /* ==================== READ-FIRST EDITORIAL VIEW ==================== */
        <div className="m3-detail-view">
          {/* Hero Title & Semantic Badges */}
          <div className="m3-detail-hero">
            <div className="m3-detail-badges">
              <span className={`m3-badge ${item.kind === 'event' ? 'primary' : 'neutral'}`}>
                {item.kind === 'event' ? <Calendar size={12} /> : <Check size={12} />}
                {item.kind === 'event' ? '日程活动' : '待办任务'}
              </span>
              {isDone ? (
                <span className="m3-badge green">
                  <CheckCircle2 size={12} />
                  已完成
                </span>
              ) : overdue ? (
                <span className="m3-badge urgent">{timeInfo.dayTag}</span>
              ) : timeInfo.hasTime ? (
                <span
                  className={`m3-badge ${
                    timeInfo.tone === 'today' ? 'amber' : 'primary'
                  }`}
                >
                  {timeInfo.dayTag}
                </span>
              ) : null}
            </div>

            <h2 className={`m3-detail-title ${isDone ? 'is-done' : ''}`}>{item.title}</h2>
          </div>

          {/* Clean Google Calendar-Style Information Rows */}
          <div className="m3-detail-card">
            <div className="m3-detail-row">
              <span className="m3-detail-row-icon tone-blue">
                <Clock size={17} />
              </span>
              <div className="m3-detail-row-body">
                {timeInfo.hasDualTimes ? (
                  <div className="m3-dual-time-stack">
                    <div className="m3-dual-time-line">
                      <span className="m3-time-role-tag start">开始</span>
                      <span className="m3-detail-row-main">{timeInfo.startExactText}</span>
                    </div>
                    <div className="m3-dual-time-line">
                      <span className="m3-time-role-tag due">截止</span>
                      <span className="m3-detail-row-main">{timeInfo.dueExactText}</span>
                    </div>
                  </div>
                ) : timeInfo.hasTime ? (
                  <div className="m3-dual-time-line">
                    <span className={`m3-time-role-tag ${item.startAt && !item.dueAt ? 'start' : 'due'}`}>
                      {item.startAt && !item.dueAt ? '开始' : '截止'}
                    </span>
                    <span className="m3-detail-row-main">{timeInfo.exactText}</span>
                  </div>
                ) : (
                  <div className="m3-detail-row-main">无固定时间（随时待办）</div>
                )}
                {!isDone && (
                  <div className="m3-detail-quick-dates">
                    <button
                      type="button"
                      className="m3-mini-chip-btn"
                      onClick={() => handleQuickReschedule(0, '今天')}
                    >
                      改今天
                    </button>
                    <button
                      type="button"
                      className="m3-mini-chip-btn"
                      onClick={() => handleQuickReschedule(1, '明天')}
                    >
                      推明天
                    </button>
                    <button
                      type="button"
                      className="m3-mini-chip-btn"
                      onClick={() => handleQuickReschedule(3, '3天后')}
                    >
                      +3天
                    </button>
                  </div>
                )}
                {!isDone && timeInfo.hasDualTimes && !item.linkedItemId && onSplitDual && (
                  <button
                    type="button"
                    className="m3-split-dual-btn"
                    onClick={() => onSplitDual(item.id)}
                  >
                    <GitBranch size={13} />
                    <span>拆为双节点：开始日程 + 截止待办</span>
                  </button>
                )}
              </div>
            </div>

            {linkedItem && onOpenLinkedItem && (
              <button
                type="button"
                className="m3-detail-row m3-detail-link-row"
                onClick={() => onOpenLinkedItem(linkedItem.id)}
              >
                <span className="m3-detail-row-icon tone-teal">
                  <Link2 size={16} />
                </span>
                <div className="m3-detail-row-body">
                  <div className="m3-detail-row-label">
                    {linkedItem.kind === 'event' ? '关联开始日程' : '关联截止待办'}
                  </div>
                  <div className="m3-detail-row-main">{linkedItem.title}</div>
                </div>
                <span className="m3-row-copy-btn" aria-hidden="true">
                  <ArrowUpRight size={15} />
                </span>
              </button>
            )}

            {highlights.location && (
              <div className="m3-detail-row">
                <span className="m3-detail-row-icon tone-teal">
                  <MapPin size={17} />
                </span>
                <div className="m3-detail-row-body">
                  <div className="m3-detail-row-label">地点 / 平台</div>
                  <div className="m3-detail-row-main">{highlights.location}</div>
                </div>
                <button
                  type="button"
                  className="m3-row-copy-btn"
                  aria-label="复制地点"
                  onClick={() => {
                    void navigator.clipboard?.writeText(highlights.location!);
                    onNotify('已复制地点信息');
                  }}
                >
                  <Copy size={15} />
                </button>
              </div>
            )}

            {item.tags.length > 0 && (
              <div className="m3-detail-row">
                <span className="m3-detail-row-icon tone-purple">
                  <Tag size={16} />
                </span>
                <div className="m3-detail-row-body">
                  <div className="m3-detail-tag-list">
                    {item.tags.map((tag) => (
                      <span key={tag} className="m3-tonal-chip">
                        #{tag}
                      </span>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Two-Tier Content Reading Surface: AI Concise Summary vs Full Original Text */}
          {(item.summary || highlights.summary) && (
            <div className="m3-detail-summary-card">
              <div className="m3-detail-notes-head is-ai">
                <Sparkles size={14} />
                <span>AI 总结简化版（首页卡片显示）</span>
              </div>
              <div className="m3-detail-summary-body">
                {item.summary || highlights.summary}
              </div>
            </div>
          )}

          {item.notes && (
            <div className="m3-detail-notes-card">
              <div className="m3-detail-notes-head">
                <FileText size={14} />
                <span>原文详细版</span>
              </div>
              <div className="m3-detail-notes-body">{item.notes}</div>
            </div>
          )}

          {/* Original Screenshots Gallery (Tap for Built-in Lightbox!) */}
          {sourceIntake && (sourceIntake.attachments.length > 0 || sourceIntake.rawText) && (
            <div className="m3-sub-block">
              <div className="m3-group-caption">
                <ImageIcon size={13} style={{ verticalAlign: -2, marginRight: 5 }} />
                原始投递溯源
              </div>
              {sourceIntake.attachments.length > 0 && (
                <div className="thumb-grid">
                  {sourceIntake.attachments.map((att) => (
                    <button
                      key={att.id}
                      type="button"
                      className="thumb-wrap"
                      onClick={() => setLightboxUrl(att.dataUrl)}
                      aria-label="查看大图"
                    >
                      <img src={att.dataUrl} alt={att.name} />
                    </button>
                  ))}
                </div>
              )}
              {sourceIntake.rawText && (
                <div className="m3-artifact-card" style={{ whiteSpace: 'pre-wrap' }}>
                  {sourceIntake.rawText}
                </div>
              )}
            </div>
          )}

          {/* Related DSH Dispatches */}
          {relatedDispatches.length > 0 && (
            <div className="m3-sub-block">
              <div className="m3-group-caption">电脑版 DSH 执行记录</div>
              {relatedDispatches.map((dsp) => (
                <div key={dsp.id} className="m3-dispatch-card">
                  <div className="m3-dispatch-head">
                    <strong style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {dsp.title}
                    </strong>
                    <span
                      className={`m3-badge ${
                        dsp.status === 'completed'
                          ? 'green'
                          : dsp.status === 'failed'
                            ? 'urgent'
                            : dsp.status === 'cancelled'
                              ? 'neutral'
                              : dsp.status === 'running' || dsp.status === 'claimed'
                                ? 'primary'
                                : 'amber'
                      }`}
                    >
                      {dsp.status === 'completed'
                        ? '已完成'
                        : dsp.status === 'failed'
                          ? '失败'
                          : dsp.status === 'cancelled'
                            ? '已终止'
                            : dsp.status === 'running' || dsp.status === 'claimed'
                              ? '执行中'
                              : '排队中'}
                    </span>
                  </div>
                  {(dsp.status === 'queued' ||
                    dsp.status === 'claimed' ||
                    dsp.status === 'running') && (
                    <div style={{ marginTop: 8 }}>
                      <button
                        type="button"
                        className="m3-btn-stop-inline"
                        onClick={() => onCancelDispatch(dsp.id)}
                      >
                        <Square size={11} fill="currentColor" />
                        终止任务
                      </button>
                    </div>
                  )}
                  {dsp.result?.summary && (
                    <div className="m3-dispatch-summary">{dsp.result.summary}</div>
                  )}
                  {dsp.result?.artifacts?.map((a, idx) => (
                    <button
                      key={idx}
                      type="button"
                      className="m3-artifact-card"
                      style={{ textAlign: 'left', width: '100%' }}
                      onClick={() => {
                        void navigator.clipboard?.writeText(a.path);
                        onNotify(`已复制路径：${a.label}`);
                      }}
                    >
                      <span className="m3-artifact-title">{a.label}</span>
                      <span className="mono m3-artifact-path">{a.path}</span>
                    </button>
                  ))}
                </div>
              ))}
            </div>
          )}

          {/* Comfortable Bottom Action Bar */}
          <div className="m3-action-bar" style={{ marginTop: 4 }}>
            {item.kind === 'task' ? (
              <button
                type="button"
                className={isDone ? 'm3-btn-tonal' : 'm3-btn-filled'}
                style={{ flex: 1 }}
                onClick={() => {
                  onToggleDone(item.id);
                  if (!isDone) onClose();
                }}
              >
                {isDone ? <RotateCcw size={16} /> : <Check size={17} strokeWidth={2.6} />}
                {isDone ? '恢复为待办' : '标记已完成'}
              </button>
            ) : (
              <button
                type="button"
                className="m3-btn-filled"
                style={{ flex: 1 }}
                onClick={() => setEditing(true)}
              >
                <Pencil size={15} />
                编辑日程
              </button>
            )}

            <button
              type="button"
              className="m3-btn-tonal"
              onClick={() => {
                onClose();
                onOpenDispatchForItem(item);
              }}
            >
              <Laptop size={16} />
              交给 DSH
            </button>

            <button
              type="button"
              className="m3-btn-danger-icon"
              onClick={() => {
                onDelete(item.id);
                onClose();
              }}
              aria-label="删除事项"
            >
              <Trash2 size={17} />
            </button>
          </div>
        </div>
      ) : (
        /* ==================== CLEAN EDIT MODE ==================== */
        <div className="m3-sheet-stack m3-subpage-enter">
          <div className="m3-segmented">
            <button
              type="button"
              className={`m3-seg-btn ${kind === 'task' ? 'active' : ''}`}
              onClick={() => setKind('task')}
            >
              {kind === 'task' && <Check size={14} strokeWidth={2.5} />}
              <span>待办任务</span>
            </button>
            <button
              type="button"
              className={`m3-seg-btn ${kind === 'event' ? 'active' : ''}`}
              onClick={() => setKind('event')}
            >
              {kind === 'event' && <Calendar size={14} strokeWidth={2.2} />}
              <span>日程活动</span>
            </button>
          </div>

          <div className="m3-surface-card">
            <div className="m3-field-block">
              <label className="m3-field-label" htmlFor="detail-title">
                标题
              </label>
              <input
                id="detail-title"
                className="m3-input"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </div>

            <div className="m3-field-block">
              <label className="m3-field-label" htmlFor="detail-location">
                地点 / 平台
              </label>
              <input
                id="detail-location"
                className="m3-input"
                placeholder="教三 201、腾讯会议、MOOC…"
                value={location}
                onChange={(e) => setLocation(e.target.value)}
              />
            </div>

            <div className="m3-field-block">
              <div className="m3-field-label-row">
                <label className="m3-field-label" htmlFor="detail-summary">
                  AI 总结简化版（显示在首页卡片）
                </label>
                <span
                  className={`m3-char-counter ${summaryText.trim().length > 36 ? 'warn' : ''}`}
                >
                  {summaryText.trim().length} / 36 字
                </span>
              </div>
              <textarea
                id="detail-summary"
                className="m3-textarea"
                style={{ minHeight: 58 }}
                placeholder="一句话精简要点（建议 15~30 字，卡片展示不臃肿）…"
                value={summaryText}
                onChange={(e) => setSummaryText(e.target.value)}
              />
            </div>

            <div className="m3-field-block">
              <label className="m3-field-label" htmlFor="detail-notes">
                原文详细版（完整说明与通知原文）
              </label>
              <textarea
                id="detail-notes"
                className="m3-textarea"
                style={{ minHeight: 112 }}
                placeholder="保留原始完整通知、详细要求、提交格式、链接或全部注意事项…"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </div>
          </div>

          <div className="m3-surface-card">
            <div className="m3-field-block">
              <label className="m3-field-label" htmlFor="detail-start-time">
                开始时间（可选 · 开始前与到点均会提醒）
              </label>
              <input
                id="detail-start-time"
                type="datetime-local"
                className="m3-input"
                value={startDateValue}
                onChange={(e) => setStartDateValue(e.target.value)}
              />
              {startDateValue && (
                <div className="m3-quick-presets">
                  <button
                    type="button"
                    className="m3-tonal-chip"
                    onClick={() => setStartDateValue('')}
                  >
                    清除开始时间
                  </button>
                </div>
              )}
            </div>

            <div className="m3-field-block">
              <label className="m3-field-label" htmlFor="detail-due-time">
                截止时间（可选 · 截止前与到点也会独立提醒）
              </label>
              <input
                id="detail-due-time"
                type="datetime-local"
                className="m3-input"
                value={dueDateValue}
                onChange={(e) => setDueDateValue(e.target.value)}
              />
              {dueDateValue && (
                <div className="m3-quick-presets">
                  <button
                    type="button"
                    className="m3-tonal-chip"
                    onClick={() => setDueDateValue('')}
                  >
                    清除截止时间
                  </button>
                </div>
              )}
            </div>

            {startDateValue && dueDateValue && !item.linkedItemId && onSplitDual && (
              <button
                type="button"
                className="m3-split-dual-btn"
                onClick={() => {
                  if (!title.trim()) return;
                  const tags = tagsText
                    .split(/[,，\s]+/)
                    .map((s) => s.replace(/^#/, '').trim())
                    .filter(Boolean);
                  onSplitDual(item.id, {
                    title: title.trim(),
                    location: location.trim() || undefined,
                    summary: summaryText.replace(/\s+/g, ' ').trim() || undefined,
                    notes: notes.trim() || undefined,
                    startAt: fromDatetimeLocalValue(startDateValue),
                    dueAt: fromDatetimeLocalValue(dueDateValue),
                    tags,
                  });
                  setEditing(false);
                }}
              >
                <GitBranch size={14} />
                <span>保存并拆为：开始日程 + 截止待办</span>
              </button>
            )}

            <div className="m3-field-block">
              <label className="m3-field-label" htmlFor="detail-tags">
                标签（逗号或空格分隔）
              </label>
              <input
                id="detail-tags"
                className="m3-input"
                placeholder="学业, 考试, 项目"
                value={tagsText}
                onChange={(e) => setTagsText(e.target.value)}
              />
            </div>
          </div>

          <div className="m3-action-bar">
            <button
              type="button"
              className="m3-btn-tonal"
              onClick={() => setEditing(false)}
            >
              取消
            </button>
            <button
              type="button"
              className="m3-btn-filled"
              style={{ flex: 1 }}
              onClick={handleSave}
            >
              保存修改
            </button>
          </div>
        </div>
      )}

      {/* Native Fullscreen Image Lightbox Overlay */}
      {lightboxUrl && (
        <div
          className="m3-lightbox"
          role="dialog"
          aria-label="原图预览"
          onClick={() => setLightboxUrl(null)}
        >
          <button
            type="button"
            className="m3-lightbox-close"
            aria-label="关闭大图"
            onClick={() => setLightboxUrl(null)}
          >
            <X size={22} />
          </button>
          <img
            src={lightboxUrl}
            alt="原始截图大图"
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}
    </SheetDialog>
  );
}
