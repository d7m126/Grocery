-- CreateEnum
CREATE TYPE "ItemMark" AS ENUM ('bought', 'unavailable');

-- AlterTable
ALTER TABLE "SentList" ADD COLUMN     "finishedAt" TIMESTAMPTZ(3),
ADD COLUMN     "version" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "SentItem" ADD COLUMN     "mark" "ItemMark",
ADD COLUMN     "markClient" UUID,
ADD COLUMN     "markSeq" INTEGER;

-- Rules that the Prisma schema cannot express.
ALTER TABLE "SentList" ADD CONSTRAINT "SentList_finished_accepted" CHECK ("finishedAt" IS NULL OR "status" = 'accepted');
