export type ItemKind = 'task' | 'event';
export type ItemStatus = 'active' | 'done' | 'archived';
export type ItemSource = 'intake_api' | 'intake_dsh' | 'dsh_dispatch' | 'school_dzhz' | 'manual';
export type HomeBucket = 'urgent' | 'future' | 'unscheduled' | 'completed';

export interface Item {
  id: string;
  kind: ItemKind;
  title: string;
  /** Optional physical location or online platform (e.g. 教三201 / 腾讯会议 / MOOC) */
  location?: string;
  /** Concise AI-generated summary (<=35 chars) displayed on Home/Calendar cards */
  summary?: string;
  /** Full original text / detailed instructions shown in item detail & edit view */
  notes?: string;
  /** ISO 8601 datetime string for tasks (deadline) or point-in-time events */
  dueAt?: string | null;
  /** ISO 8601 datetime string for scheduled events */
  startAt?: string | null;
  /** ISO 8601 datetime string for event end */
  endAt?: string | null;
  tags: string[];
  status: ItemStatus;
  source: ItemSource;
  sourceIntakeId?: string;
  sourceDispatchId?: string;
  /** Stable external key for idempotent third-party sync (e.g. dzhz exam/homework) */
  externalId?: string;
  /** Optional paired item ID when a start+due window is split into a Start Event and a Due Task */
  linkedItemId?: string;
  dshSessionId?: string;
  createdAt: string;
  updatedAt: string;
  completedAt?: string | null;
  /** Highlight newly auto-ingested items with one-click undo */
  isNew?: boolean;
}

export interface IntakeAttachment {
  id: string;
  name: string;
  mimeType: string;
  /** data:image/...;base64,... */
  dataUrl: string;
  width?: number;
  height?: number;
}

export interface Intake {
  id: string;
  rawText: string;
  attachments: IntakeAttachment[];
  engine: 'api' | 'dsh';
  status: 'processing' | 'done' | 'failed';
  error?: string;
  producedItemIds: string[];
  pendingReviewIds: string[];
  dispatchId?: string;
  createdAt: string;
}

export type PendingReviewReason =
  | 'conflict_update'
  | 'possible_duplicate'
  | 'ambiguous_time';

export interface PendingReview {
  id: string;
  reason: PendingReviewReason;
  summary: string;
  proposedAction: 'create' | 'update';
  targetItemId?: string;
  proposedPatch: {
    kind: ItemKind;
    title: string;
    location?: string;
    summary?: string;
    notes?: string;
    dueAt?: string | null;
    startAt?: string | null;
    endAt?: string | null;
    tags?: string[];
  };
  sourceType: 'intake' | 'dispatch';
  sourceId: string;
  createdAt: string;
}

export type DispatchPermission = 'restricted' | 'full';
export type DispatchStatus = 'queued' | 'claimed' | 'running' | 'completed' | 'failed' | 'cancelled';
export type DispatchKind = 'item_task' | 'quick_action' | 'intake_parse' | 'chat';

export type ChatChannel = 'ds' | 'dsh';

export type DsPendingActionType =
  | 'dispatch_to_pc_dsh'
  | 'create_item'
  | 'update_item'
  | 'delete_item';

export interface DsPendingAction {
  id: string;
  type: DsPendingActionType;
  label: string;
  summary: string;
  status: 'pending' | 'approved' | 'rejected';
  payload: Record<string, unknown>;
}

export interface ChatFileAttachment {
  id: string;
  name: string;
  mimeType: string;
  /** Compact UI badge label e.g. "PDF · 3 页" / "Word · 1.2k 字" */
  summary: string;
  /** Extracted plain text sent to LLM behind the scenes (not dumped into visible bubble) */
  extractedText?: string;
}

export interface ChatMessage {
  id: string;
  channel: ChatChannel;
  role: 'user' | 'assistant';
  text: string;
  attachments?: IntakeAttachment[];
  files?: ChatFileAttachment[];
  createdAt: string;
  status?: 'sending' | 'queued' | 'running' | 'done' | 'error';
  dispatchId?: string;
  sessionId?: string;
  artifacts?: DispatchArtifact[];
  /** Compact badges of autonomous read-only actions / web pages accessed during this reply */
  actions?: string[];
  /** Proposed write / PC DSH actions awaiting explicit user confirmation */
  pendingActions?: DsPendingAction[];
  error?: string;
  model?: string;
}

export interface DispatchAttachmentPayload {
  name: string;
  mimeType: string;
  /** base64 without data: prefix or full dataUrl */
  dataUrl: string;
}

export interface ExtractedItemCandidate {
  action: 'create' | 'update';
  matchedItemId?: string | null;
  kind: ItemKind;
  title: string;
  location?: string;
  summary?: string;
  notes?: string;
  dueAt?: string | null;
  startAt?: string | null;
  endAt?: string | null;
  tags?: string[];
  confidence: 'high' | 'medium' | 'low';
  timeAmbiguous?: boolean;
  conflictReason?: string;
}

export interface DispatchArtifact {
  label: string;
  path: string;
}

export interface DispatchResult {
  summary: string;
  sessionId?: string;
  artifacts?: DispatchArtifact[];
  resultImages?: DispatchAttachmentPayload[];
  extractedChanges?: ExtractedItemCandidate[];
  rawOutputPreview?: string;
}

export interface DispatchRecord {
  id: string;
  kind: DispatchKind;
  title: string;
  prompt: string;
  itemId?: string;
  quickActionId?: string;
  intakeId?: string;
  permission: DispatchPermission;
  sessionId?: string;
  attachments?: DispatchAttachmentPayload[];
  existingItemsSummary?: string;
  status: DispatchStatus;
  progressMessage?: string;
  result?: DispatchResult;
  error?: string;
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
  /** Whether mobile client already applied extractedChanges into local items/pending reviews */
  resultApplied?: boolean;
}

export interface QuickAction {
  id: string;
  title: string;
  subtitle?: string;
  icon: 'radar' | 'file' | 'terminal' | 'sparkles' | 'calendar' | 'mail';
  prompt: string;
  permission: DispatchPermission;
  defaultTags?: string[];
}

export interface BridgeHeartbeat {
  online: boolean;
  busy: boolean;
  currentDispatchId?: string;
  currentDispatchTitle?: string;
  hostname?: string;
  dshVersion?: string;
  lastSeenAt: string;
  /** Auto-discovered free zero-cooldown HTTPS tunnel URL published by PC bridge */
  directTunnelUrl?: string;
  directTunnelToken?: string;
}

export interface MailboxDispatchCreateInput {
  id?: string;
  kind: DispatchKind;
  title: string;
  prompt: string;
  itemId?: string;
  quickActionId?: string;
  intakeId?: string;
  permission: DispatchPermission;
  sessionId?: string;
  attachments?: DispatchAttachmentPayload[];
  existingItemsSummary?: string;
}

export interface MailboxDispatchUpdateInput {
  status?: DispatchStatus;
  progressMessage?: string;
  sessionId?: string;
  result?: DispatchResult;
  error?: string;
}

export interface UserProfile {
  name: string;
  studentId: string;
  extraInfo: string;
}

export interface SchoolSyncSettings {
  enabled: boolean;
  syncExams: boolean;
  syncHomework: boolean;
  autoSyncOnOpen: boolean;
  lastSyncedAt?: string;
  lastSyncSummary?: string;
}

export type SchoolQueryKind =
  | 'schedule'
  | 'exams'
  | 'homework'
  | 'grades'
  | 'notices'
  | 'emptyrooms';

export interface SchoolStatusSnapshot {
  bridgeReachable: boolean;
  dzhzRunning: boolean;
  authenticated: boolean;
  mfaPending: boolean;
  mfaSiteName?: string | null;
  mfaAttemptsLeft?: number | null;
  baseUrl?: string;
  message?: string;
}

export interface SchoolExamEntry {
  courseName: string;
  courseCode: string;
  examDate: string;
  examTime: string;
  location: string;
  seatNumber: string;
}

export interface SchoolHomeworkEntry {
  courseId: number;
  courseName: string;
  activityId: number;
  title: string;
  deadline: string;
  submitted: boolean;
  exam: boolean;
}

export interface SchoolSyncPayload {
  syncedAt: string;
  term?: string;
  exams: SchoolExamEntry[];
  homework: SchoolHomeworkEntry[];
  warnings?: string[];
}

export type ColorPaletteId =
  | 'classic'
  | 'klein_orange'
  | 'mint_magenta'
  | 'matcha_amber'
  | 'violet_lime'
  | 'crimson_gold';

export interface AppSettings {
  theme: 'system' | 'light' | 'dark';
  palette?: ColorPaletteId;
  api: {
    baseUrl: string;
    apiKey: string;
    model: string;
    defaultIntakeEngine: 'api' | 'dsh';
  };
  mailbox: {
    mode: 'http' | 'gist';
    baseUrl: string;
    token: string;
    gistId?: string;
    githubToken?: string;
    pollIntervalMs: number;
  };
  notifications: {
    enabled: boolean;
    leadMinutesBefore: number[];
  };
  userProfile?: UserProfile;
  school?: SchoolSyncSettings;
  preferences?: {
    chatIncludeTaskContext: boolean;
    defaultDshPermission: DispatchPermission;
    /** Auto-split items with both explicit startAt and dueAt into Start Event + Due Task */
    splitDualTimeItems?: boolean;
    /** Internal one-time migration marker for upgrading legacy default restricted permission to full */
    privilegesUpgradedV2?: boolean;
  };
}
