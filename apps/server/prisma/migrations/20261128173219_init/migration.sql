-- CreateEnum
CREATE TYPE "RoomStatus" AS ENUM ('LOBBY', 'ACTIVE', 'PAUSED', 'ENDING', 'ENDED');

-- CreateEnum
CREATE TYPE "RoomRole" AS ENUM ('ADMIN', 'PLAYER');

-- CreateEnum
CREATE TYPE "MemberStatus" AS ENUM ('JOINED', 'SEATED', 'LEFT', 'REMOVED');

-- CreateEnum
CREATE TYPE "SessionStatus" AS ENUM ('ACTIVE', 'ENDED', 'ENDED_UNVERIFIED');

-- CreateEnum
CREATE TYPE "HandStatus" AS ENUM ('IN_PROGRESS', 'COMPLETED', 'VOIDED');

-- CreateEnum
CREATE TYPE "LedgerType" AS ENUM ('BUY_IN', 'REBUY', 'BLIND', 'BET', 'CALL', 'RAISE', 'ALL_IN', 'POT_WIN', 'HAND_VOID_REFUND', 'CASH_OUT', 'FINAL_STACK');

-- CreateTable
CREATE TABLE "User" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "nameLower" TEXT NOT NULL,
    "avatarSeed" TEXT NOT NULL,
    "recoveryHash" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DeviceToken" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DeviceToken_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PokerRoom" (
    "id" TEXT NOT NULL,
    "roomCode" TEXT NOT NULL,
    "roomName" TEXT NOT NULL,
    "adminId" TEXT NOT NULL,
    "status" "RoomStatus" NOT NULL DEFAULT 'LOBBY',
    "configuration" JSONB NOT NULL,
    "passwordHash" TEXT,
    "snapshot" BYTEA,
    "stateVersion" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PokerRoom_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RoomPlayer" (
    "id" TEXT NOT NULL,
    "roomId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "role" "RoomRole" NOT NULL DEFAULT 'PLAYER',
    "seat" INTEGER,
    "status" "MemberStatus" NOT NULL DEFAULT 'JOINED',
    "joinedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RoomPlayer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PokerSession" (
    "id" TEXT NOT NULL,
    "roomId" TEXT NOT NULL,
    "status" "SessionStatus" NOT NULL DEFAULT 'ACTIVE',
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endedAt" TIMESTAMP(3),
    "totalHands" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "PokerSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PlayerSession" (
    "id" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "totalBuyIns" INTEGER NOT NULL DEFAULT 0,
    "rebuyCount" INTEGER NOT NULL DEFAULT 0,
    "currentStack" INTEGER NOT NULL DEFAULT 0,
    "cashedOut" INTEGER NOT NULL DEFAULT 0,
    "finalStack" INTEGER,
    "netResult" INTEGER,

    CONSTRAINT "PlayerSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PokerHand" (
    "id" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "handNumber" INTEGER NOT NULL,
    "dealerPosition" INTEGER NOT NULL,
    "smallBlind" INTEGER NOT NULL,
    "bigBlind" INTEGER NOT NULL,
    "communityCards" TEXT[],
    "status" "HandStatus" NOT NULL DEFAULT 'IN_PROGRESS',
    "result" JSONB,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "PokerHand_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PlayerHand" (
    "id" TEXT NOT NULL,
    "handId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "seat" INTEGER NOT NULL,
    "encryptedPrivateCards" BYTEA NOT NULL,
    "startStack" INTEGER NOT NULL,
    "totalContribution" INTEGER NOT NULL DEFAULT 0,
    "winnings" INTEGER NOT NULL DEFAULT 0,
    "folded" BOOLEAN NOT NULL DEFAULT false,
    "shownAtShowdown" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "PlayerHand_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TransactionLedger" (
    "id" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "transactionType" "LedgerType" NOT NULL,
    "amount" INTEGER NOT NULL,
    "handNumber" INTEGER,
    "referenceId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TransactionLedger_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GameEvent" (
    "id" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "handNumber" INTEGER,
    "eventType" TEXT NOT NULL,
    "eventPayload" JSONB NOT NULL,
    "actionId" TEXT,
    "actorId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GameEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SessionSettlement" (
    "id" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "totalContributions" INTEGER NOT NULL,
    "totalFinalStacks" INTEGER NOT NULL,
    "accountingVerified" BOOLEAN NOT NULL,
    "discrepancy" INTEGER NOT NULL,
    "rows" JSONB NOT NULL,
    "transfers" JSONB NOT NULL,
    "currency" JSONB NOT NULL,
    "notes" TEXT,
    "finalizedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SessionSettlement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SettlementCorrection" (
    "id" TEXT NOT NULL,
    "settlementId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "delta" JSONB NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SettlementCorrection_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "User_nameLower_key" ON "User"("nameLower");

-- CreateIndex
CREATE UNIQUE INDEX "DeviceToken_tokenHash_key" ON "DeviceToken"("tokenHash");

-- CreateIndex
CREATE INDEX "DeviceToken_userId_idx" ON "DeviceToken"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "PokerRoom_roomCode_key" ON "PokerRoom"("roomCode");

-- CreateIndex
CREATE INDEX "PokerRoom_status_idx" ON "PokerRoom"("status");

-- CreateIndex
CREATE INDEX "RoomPlayer_userId_idx" ON "RoomPlayer"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "RoomPlayer_roomId_userId_key" ON "RoomPlayer"("roomId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "PokerSession_roomId_key" ON "PokerSession"("roomId");

-- CreateIndex
CREATE INDEX "PlayerSession_userId_idx" ON "PlayerSession"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "PlayerSession_sessionId_userId_key" ON "PlayerSession"("sessionId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "PokerHand_sessionId_handNumber_key" ON "PokerHand"("sessionId", "handNumber");

-- CreateIndex
CREATE UNIQUE INDEX "PlayerHand_handId_userId_key" ON "PlayerHand"("handId", "userId");

-- CreateIndex
CREATE INDEX "TransactionLedger_sessionId_userId_idx" ON "TransactionLedger"("sessionId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "GameEvent_actionId_key" ON "GameEvent"("actionId");

-- CreateIndex
CREATE INDEX "GameEvent_sessionId_handNumber_idx" ON "GameEvent"("sessionId", "handNumber");

-- CreateIndex
CREATE UNIQUE INDEX "GameEvent_sessionId_seq_key" ON "GameEvent"("sessionId", "seq");

-- CreateIndex
CREATE UNIQUE INDEX "SessionSettlement_sessionId_key" ON "SessionSettlement"("sessionId");

-- AddForeignKey
ALTER TABLE "DeviceToken" ADD CONSTRAINT "DeviceToken_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PokerRoom" ADD CONSTRAINT "PokerRoom_adminId_fkey" FOREIGN KEY ("adminId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RoomPlayer" ADD CONSTRAINT "RoomPlayer_roomId_fkey" FOREIGN KEY ("roomId") REFERENCES "PokerRoom"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RoomPlayer" ADD CONSTRAINT "RoomPlayer_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PokerSession" ADD CONSTRAINT "PokerSession_roomId_fkey" FOREIGN KEY ("roomId") REFERENCES "PokerRoom"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlayerSession" ADD CONSTRAINT "PlayerSession_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "PokerSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlayerSession" ADD CONSTRAINT "PlayerSession_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PokerHand" ADD CONSTRAINT "PokerHand_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "PokerSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlayerHand" ADD CONSTRAINT "PlayerHand_handId_fkey" FOREIGN KEY ("handId") REFERENCES "PokerHand"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlayerHand" ADD CONSTRAINT "PlayerHand_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TransactionLedger" ADD CONSTRAINT "TransactionLedger_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "PokerSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TransactionLedger" ADD CONSTRAINT "TransactionLedger_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GameEvent" ADD CONSTRAINT "GameEvent_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "PokerSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SessionSettlement" ADD CONSTRAINT "SessionSettlement_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "PokerSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SettlementCorrection" ADD CONSTRAINT "SettlementCorrection_settlementId_fkey" FOREIGN KEY ("settlementId") REFERENCES "SessionSettlement"("id") ON DELETE CASCADE ON UPDATE CASCADE;
