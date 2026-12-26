-- AlterTable
ALTER TABLE "GroceryList" ADD COLUMN     "householdId" UUID,
ADD COLUMN     "version" INTEGER NOT NULL DEFAULT 0,
ALTER COLUMN "ownerId" DROP NOT NULL;

-- AlterTable
ALTER TABLE "ListItem" ADD COLUMN     "mark" "ItemMark",
ADD COLUMN     "markClient" UUID,
ADD COLUMN     "markSeq" INTEGER;

-- CreateTable
CREATE TABLE "Household" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Household_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HouseholdMember" (
    "userId" UUID NOT NULL,
    "householdId" UUID NOT NULL,
    "seq" SERIAL NOT NULL,

    CONSTRAINT "HouseholdMember_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "HouseholdInvite" (
    "id" UUID NOT NULL,
    "householdId" UUID NOT NULL,
    "senderId" UUID NOT NULL,
    "recipientId" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "HouseholdInvite_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HouseholdInviteLog" (
    "id" UUID NOT NULL,
    "senderId" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "HouseholdInviteLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "HouseholdMember_householdId_seq_idx" ON "HouseholdMember"("householdId", "seq");

-- CreateIndex
CREATE INDEX "HouseholdInvite_recipientId_idx" ON "HouseholdInvite"("recipientId");

-- CreateIndex
CREATE INDEX "HouseholdInvite_senderId_recipientId_idx" ON "HouseholdInvite"("senderId", "recipientId");

-- CreateIndex
CREATE UNIQUE INDEX "HouseholdInvite_householdId_recipientId_key" ON "HouseholdInvite"("householdId", "recipientId");

-- CreateIndex
CREATE INDEX "HouseholdInviteLog_senderId_createdAt_idx" ON "HouseholdInviteLog"("senderId", "createdAt");

-- CreateIndex
CREATE INDEX "GroceryList_householdId_updatedAt_idx" ON "GroceryList"("householdId", "updatedAt");

-- AddForeignKey
ALTER TABLE "GroceryList" ADD CONSTRAINT "GroceryList_householdId_fkey" FOREIGN KEY ("householdId") REFERENCES "Household"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HouseholdMember" ADD CONSTRAINT "HouseholdMember_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HouseholdMember" ADD CONSTRAINT "HouseholdMember_householdId_fkey" FOREIGN KEY ("householdId") REFERENCES "Household"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HouseholdInvite" ADD CONSTRAINT "HouseholdInvite_householdId_fkey" FOREIGN KEY ("householdId") REFERENCES "Household"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HouseholdInvite" ADD CONSTRAINT "HouseholdInvite_senderId_fkey" FOREIGN KEY ("senderId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HouseholdInvite" ADD CONSTRAINT "HouseholdInvite_recipientId_fkey" FOREIGN KEY ("recipientId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HouseholdInviteLog" ADD CONSTRAINT "HouseholdInviteLog_senderId_fkey" FOREIGN KEY ("senderId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Rules that the Prisma schema cannot express.
ALTER TABLE "GroceryList" ADD CONSTRAINT "GroceryList_one_owner" CHECK (num_nonnulls("ownerId", "householdId") = 1);
