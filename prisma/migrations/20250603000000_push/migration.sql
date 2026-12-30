-- Web push: one subscription per device, and sent-reminder markers so reminders go out once per window.
-- CreateTable
CREATE TABLE "PushSubscription" (
    "deviceId" TEXT NOT NULL,
    "endpoint" TEXT NOT NULL,
    "p256dh" TEXT NOT NULL,
    "auth" TEXT NOT NULL,
    "prefs" JSONB NOT NULL,
    "createdAt" TEXT NOT NULL,
    "updatedAt" TEXT NOT NULL,

    CONSTRAINT "PushSubscription_pkey" PRIMARY KEY ("deviceId")
);

-- CreateTable
CREATE TABLE "PushReminder" (
    "householdId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "sentAt" TEXT NOT NULL,

    CONSTRAINT "PushReminder_pkey" PRIMARY KEY ("householdId","key")
);

-- CreateIndex
CREATE UNIQUE INDEX "PushSubscription_endpoint_key" ON "PushSubscription"("endpoint");

-- AddForeignKey
ALTER TABLE "PushSubscription" ADD CONSTRAINT "PushSubscription_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "Device"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PushReminder" ADD CONSTRAINT "PushReminder_householdId_fkey" FOREIGN KEY ("householdId") REFERENCES "Household"("id") ON DELETE CASCADE ON UPDATE CASCADE;

