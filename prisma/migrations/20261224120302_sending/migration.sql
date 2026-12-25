-- CreateEnum
CREATE TYPE "SentStatus" AS ENUM ('waiting', 'accepted', 'declined');

-- CreateTable
CREATE TABLE "SentList" (
    "id" UUID NOT NULL,
    "senderId" UUID NOT NULL,
    "recipientId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "status" "SentStatus" NOT NULL DEFAULT 'waiting',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "senderRemovedAt" TIMESTAMPTZ(3),
    "recipientRemovedAt" TIMESTAMPTZ(3),

    CONSTRAINT "SentList_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SentItem" (
    "id" UUID NOT NULL,
    "sentListId" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "quantity" DECIMAL(9,3),
    "unit" "Unit",
    "note" TEXT,

    CONSTRAINT "SentItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SendLog" (
    "id" UUID NOT NULL,
    "senderId" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "SendLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SentList_senderId_createdAt_idx" ON "SentList"("senderId", "createdAt");

-- CreateIndex
CREATE INDEX "SentList_recipientId_status_createdAt_idx" ON "SentList"("recipientId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "SentList_senderId_recipientId_status_idx" ON "SentList"("senderId", "recipientId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "SentItem_sentListId_position_key" ON "SentItem"("sentListId", "position");

-- CreateIndex
CREATE INDEX "SendLog_senderId_createdAt_idx" ON "SendLog"("senderId", "createdAt");

-- AddForeignKey
ALTER TABLE "SentList" ADD CONSTRAINT "SentList_senderId_fkey" FOREIGN KEY ("senderId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SentList" ADD CONSTRAINT "SentList_recipientId_fkey" FOREIGN KEY ("recipientId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SentItem" ADD CONSTRAINT "SentItem_sentListId_fkey" FOREIGN KEY ("sentListId") REFERENCES "SentList"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SendLog" ADD CONSTRAINT "SendLog_senderId_fkey" FOREIGN KEY ("senderId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Rules that the Prisma schema cannot express, as for lists.
ALTER TABLE "SentList" ADD CONSTRAINT "SentList_not_to_self" CHECK ("senderId" <> "recipientId");

ALTER TABLE "SentList" ADD CONSTRAINT "SentList_name_length" CHECK (char_length("name") BETWEEN 1 AND 240);

ALTER TABLE "SentItem" ADD CONSTRAINT "SentItem_name_length" CHECK (char_length("name") BETWEEN 1 AND 320);

ALTER TABLE "SentItem" ADD CONSTRAINT "SentItem_note_length" CHECK (char_length("note") BETWEEN 1 AND 800);

ALTER TABLE "SentItem" ADD CONSTRAINT "SentItem_quantity_range" CHECK ("quantity" > 0 AND "quantity" <= 100000);
