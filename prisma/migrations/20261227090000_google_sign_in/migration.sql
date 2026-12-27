-- AlterTable
ALTER TABLE "User" ADD COLUMN     "email" TEXT,
ADD COLUMN     "googleId" TEXT,
ALTER COLUMN "phone" DROP NOT NULL;

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE UNIQUE INDEX "User_googleId_key" ON "User"("googleId");

-- Every account can be told apart by one of the two. Existing ones have a phone.
ALTER TABLE "User" ADD CONSTRAINT "User_phone_or_email" CHECK ("phone" IS NOT NULL OR "email" IS NOT NULL);
