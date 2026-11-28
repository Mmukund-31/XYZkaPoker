import type { CurrencyConfig, RoomConfig } from './schemas';

/** Two-character card code, e.g. "As", "Td". */
export type CardCode = string;

export type RoomStatus = 'LOBBY' | 'ACTIVE' | 'PAUSED' | 'ENDING' | 'ENDED';
export type RoomRole = 'ADMIN' | 'PLAYER';
export type MemberStatus = 'JOINED' | 'SEATED' | 'LEFT' | 'REMOVED';
export type HandStage = 'PREFLOP' | 'FLOP' | 'TURN' | 'RIVER' | 'SHOWDOWN' | 'COMPLETE';
export type ActionType = 'fold' | 'check' | 'call' | 'bet' | 'raise' | 'allIn';

export interface PublicMember {
  userId: string;
  name: string;
  avatarSeed: string;
  role: RoomRole;
  status: MemberStatus;
  ready: boolean;
  connected: boolean;
  seat: number | null;
  joinedAt: number;
}

export interface PublicSeat {
  seat: number;
  userId: string;
  name: string;
  avatarSeed: string;
  stack: number;
  streetBet: number;
  inHand: boolean;
  folded: boolean;
  allIn: boolean;
  sittingOut: boolean;
  connected: boolean;
  leaving: boolean;
  isButton: boolean;
  isSmallBlind: boolean;
  isBigBlind: boolean;
  /** Cards revealed at showdown, otherwise null. */
  shownCards: CardCode[] | null;
  lastAction: { action: ActionType | 'sb' | 'bb'; amount: number; toAmount: number } | null;
}

export interface PublicPot {
  amount: number;
  eligible: string[];
}

export interface PublicHandResult {
  uncontested: boolean;
  pots: { amount: number; winners: { userId: string; amount: number }[]; handLabel?: string }[];
  shown: { userId: string; cards: CardCode[]; handLabel: string }[];
  winnings: Record<string, number>;
}

export interface PublicHand {
  handNumber: number;
  stage: HandStage;
  board: CardCode[];
  pots: PublicPot[];
  potTotal: number;
  currentBet: number;
  minRaiseTo: number;
  actingUserId: string | null;
  turnDeadline: number | null;
  buttonSeat: number;
  sbSeat: number;
  bbSeat: number;
  smallBlind: number;
  bigBlind: number;
  result: PublicHandResult | null;
}

export interface PublicAccount {
  userId: string;
  name: string;
  totalBuyIns: number;
  rebuys: number;
  /** Chips currently in front of the player (table stack, or cashed-out amount if they left). */
  chips: number;
  cashedOut: boolean;
}

export interface PublicLogEntry {
  seq: number;
  at: number;
  text: string;
}

export interface PublicRoomState {
  version: number;
  /** Server clock (ms) when this view was built; lets clients correct for clock skew. */
  serverNow: number;
  code: string;
  name: string;
  status: RoomStatus;
  adminId: string;
  config: RoomConfig;
  hasPassword: boolean;
  members: PublicMember[];
  seats: PublicSeat[];
  hand: PublicHand | null;
  session: {
    id: string;
    startedAt: number;
    handsPlayed: number;
    paused: boolean;
    endRequested: boolean;
    nextHandAt: number | null;
  } | null;
  accounts: PublicAccount[];
  log: PublicLogEntry[];
  settlementSessionId: string | null;
}

export interface LegalActionsView {
  canFold: boolean;
  canCheck: boolean;
  canCall: boolean;
  callAmount: number;
  canBet: boolean;
  canRaise: boolean;
  minTo: number;
  maxTo: number;
  canAllIn: boolean;
}

export interface PrivateView {
  userId: string;
  handNumber: number | null;
  holeCards: CardCode[];
  legal: LegalActionsView | null;
  /** Current street contribution, used to compute call/raise display. */
  streetBet: number;
  stack: number;
  canRebuy: boolean;
  isAdmin: boolean;
}

export interface RoomStatePayload {
  state: PublicRoomState;
  me: PrivateView;
}

export type Ack<T = undefined> = (res: { ok: true; data?: T } | { ok: false; error: { code: string; message: string } }) => void;

// --- REST ----------------------------------------------------------------

export interface MeResponse {
  id: string;
  name: string;
  avatarSeed: string;
}

export interface IdentityResponse extends MeResponse {
  token: string;
  recoveryCode?: string;
}

export interface RoomPreview {
  code: string;
  name: string;
  status: RoomStatus;
  hasPassword: boolean;
  playerCount: number;
  maxPlayers: number;
  smallBlind: number;
  bigBlind: number;
  buyIn: number;
  isMember: boolean;
  allowLateJoin: boolean;
}

export interface RoomSummary {
  code: string;
  name: string;
  status: RoomStatus;
  isAdmin: boolean;
  /** Still holds a seat / lobby spot (can return to the game). */
  isActiveMember: boolean;
  sessionId: string | null;
  startedAt: string | null;
  endedAt: string | null;
  totalHands: number;
  myNet: number | null;
  verified: boolean | null;
  createdAt: string;
}

export interface SettlementRowView {
  userId: string;
  name: string;
  totalBuyIns: number;
  finalStack: number;
  net: number;
}

export interface TransferView {
  fromUserId: string;
  fromName: string;
  toUserId: string;
  toName: string;
  amount: number;
}

export interface SettlementView {
  totalBuyIns: number;
  totalFinalStacks: number;
  verified: boolean;
  discrepancy: number;
  rows: SettlementRowView[];
  transfers: TransferView[];
  currency: CurrencyConfig;
  notes: string | null;
  finalizedAt: string;
  corrections: { reason: string; delta: unknown; createdAt: string }[];
}

export interface HandHistoryEntry {
  handNumber: number;
  board: CardCode[];
  status: string;
  smallBlind: number;
  bigBlind: number;
  startedAt: string;
  completedAt: string | null;
  result: {
    uncontested: boolean;
    pots: { amount: number; eligible: string[]; winners: { playerId: string; amount: number }[]; handLabel?: string }[];
    shown: { playerId: string; holeCards: CardCode[]; handLabel: string }[];
    winnings: Record<string, number>;
  } | null;
}

export interface SessionDetail {
  sessionId: string;
  roomCode: string;
  roomName: string;
  status: string;
  startedAt: string;
  endedAt: string | null;
  totalHands: number;
  config: RoomConfig;
  players: {
    userId: string;
    name: string;
    totalBuyIns: number;
    rebuys: number;
    currentStack: number;
    cashedOut: number;
    finalStack: number | null;
    net: number | null;
  }[];
  settlement: SettlementView | null;
  hands: HandHistoryEntry[];
  names: Record<string, string>;
}
