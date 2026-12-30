-- Device expiry and labels, and "move to a new phone" invites.
ALTER TABLE "Invite" ADD COLUMN "forMemberId" TEXT;

ALTER TABLE "Device" ADD COLUMN "label" TEXT;
ALTER TABLE "Device" ADD COLUMN "lastSeenAt" TEXT;
ALTER TABLE "Device" ADD COLUMN "expiresAt" TEXT;
