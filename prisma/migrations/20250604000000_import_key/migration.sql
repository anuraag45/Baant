-- Bank statement import: remembers which statement line an expense came from, to skip it next time.
-- AlterTable
ALTER TABLE "Expense" ADD COLUMN "importKey" TEXT;
