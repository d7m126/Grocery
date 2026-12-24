-- CreateEnum
CREATE TYPE "Unit" AS ENUM ('piece', 'kg', 'g', 'litre', 'ml', 'pack', 'box', 'bottle', 'can', 'bag', 'dozen');

-- CreateTable
CREATE TABLE "GroceryList" (
    "id" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GroceryList_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ListItem" (
    "id" UUID NOT NULL,
    "listId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "quantity" DECIMAL(9,3),
    "unit" "Unit",
    "note" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ListItem_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "GroceryList_ownerId_updatedAt_idx" ON "GroceryList"("ownerId", "updatedAt");

-- CreateIndex
CREATE INDEX "ListItem_listId_createdAt_idx" ON "ListItem"("listId", "createdAt");

-- AddForeignKey
ALTER TABLE "GroceryList" ADD CONSTRAINT "GroceryList_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ListItem" ADD CONSTRAINT "ListItem_listId_fkey" FOREIGN KEY ("listId") REFERENCES "GroceryList"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Rules that the Prisma schema cannot express. The lengths are in code points;
-- the app counts visible characters.
ALTER TABLE "GroceryList" ADD CONSTRAINT "GroceryList_name_length" CHECK (char_length("name") BETWEEN 1 AND 240);

ALTER TABLE "ListItem" ADD CONSTRAINT "ListItem_name_length" CHECK (char_length("name") BETWEEN 1 AND 320);

ALTER TABLE "ListItem" ADD CONSTRAINT "ListItem_note_length" CHECK (char_length("note") BETWEEN 1 AND 800);

ALTER TABLE "ListItem" ADD CONSTRAINT "ListItem_quantity_range" CHECK ("quantity" > 0 AND "quantity" <= 100000);
