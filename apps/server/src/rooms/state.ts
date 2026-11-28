import type { TableState } from '@pokerroom/engine';
import type { ActionType, MemberStatus, PublicLogEntry, RoomConfig, RoomRole, RoomStatus } from '@pokerroom/shared';

export interface MemberData {
  userId: string;
  name: string;
  avatarSeed: string;
  role: RoomRole;
  status: MemberStatus;
  ready: boolean;
  seat: number | null;
  joinedAt: number;
  /** Sat out automatically because of disconnection; sits back in on reconnect. */
  autoSatOut: boolean;
  /** Requested to leave during a hand; folds on turn, cashes out at hand end. */
  leaving: boolean;
  /** Consecutive turn timeouts. */
  timeouts: number;
}

export interface AccountData {
  userId: string;
  name: string;
  totalBuyIns: number;
  rebuys: number;
  /** Chips the player took off the table when leaving (counts toward final chips). */
  cashedOut: number;
  /** Running signed ledger sum; must equal the table stack between hands. */
  ledgerBalance: number;
  pendingRebuy: boolean;
}

export interface SessionData {
  id: string;
  startedAt: number;
  paused: boolean;
  endRequested: boolean;
  handsPlayed: number;
  blindLevelStartedAt: number;
  pendingBlinds: { smallBlind: number; bigBlind: number } | null;
  /** Set if any accounting check failed during the session. Never auto-cleared. */
  integrityErrors: string[];
  endedAt: number | null;
}

export interface LastAction {
  action: ActionType | 'sb' | 'bb';
  amount: number;
  toAmount: number;
}

/** Everything needed to rebuild a room after a restart. Persisted encrypted. */
export interface RoomData {
  roomId: string;
  code: string;
  name: string;
  status: RoomStatus;
  adminId: string;
  config: RoomConfig;
  hasPassword: boolean;
  createdAt: number;
  members: MemberData[];
  session: SessionData | null;
  table: TableState | null;
  accounts: AccountData[];
  version: number;
  seq: number;
  turnVersion: number;
  turnDeadline: number | null;
  nextHandAt: number | null;
  /** userIds that used their disconnect grace in the current hand. */
  graceUsed: string[];
  lastActions: Record<string, LastAction>;
  log: PublicLogEntry[];
  processedActionIds: string[];
  settlementSessionId: string | null;
}

export const ACTIVE_MEMBER: MemberStatus[] = ['JOINED', 'SEATED'];
export const isActiveMember = (m: MemberData) => ACTIVE_MEMBER.includes(m.status);
