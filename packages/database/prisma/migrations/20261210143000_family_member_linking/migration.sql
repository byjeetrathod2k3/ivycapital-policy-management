-- Non-destructive additive migration for Customer Family Member linking & shared renewal/call notifications
ALTER TABLE "CustomerRelatedPerson"
  ADD COLUMN IF NOT EXISTS "relatedCustomerId" UUID,
  ADD COLUMN IF NOT EXISTS "notifyOnRenewals" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS "notifyOnCalls" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS "notes" TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'CustomerRelatedPerson_relatedCustomerId_fkey'
  ) THEN
    ALTER TABLE "CustomerRelatedPerson"
      ADD CONSTRAINT "CustomerRelatedPerson_relatedCustomerId_fkey"
      FOREIGN KEY ("relatedCustomerId") REFERENCES "Customer"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "CustomerRelatedPerson_relatedCustomerId_idx"
  ON "CustomerRelatedPerson"("relatedCustomerId");
