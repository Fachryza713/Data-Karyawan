-- CreateEnum
CREATE TYPE "notification_type" AS ENUM ('LEAVE_REQUEST_SUBMITTED', 'LEAVE_REQUEST_REVIEWED', 'PAYSLIP_READY');

-- CreateTable
CREATE TABLE "notifications" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "type" "notification_type" NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT,
    "link" TEXT,
    "read_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attendance_monthly_recaps" (
    "id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "period" CHAR(7) NOT NULL,
    "present" INTEGER NOT NULL,
    "late" INTEGER NOT NULL,
    "leave" INTEGER NOT NULL,
    "sick" INTEGER NOT NULL,
    "permit" INTEGER NOT NULL,
    "absent" INTEGER NOT NULL,
    "total_late_minutes" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "attendance_monthly_recaps_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "notifications_user_id_read_at_idx" ON "notifications"("user_id", "read_at");

-- CreateIndex
CREATE INDEX "notifications_user_id_created_at_idx" ON "notifications"("user_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "attendance_monthly_recaps_period_idx" ON "attendance_monthly_recaps"("period");

-- CreateIndex
CREATE UNIQUE INDEX "attendance_monthly_recaps_employee_id_period_key" ON "attendance_monthly_recaps"("employee_id", "period");

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_monthly_recaps" ADD CONSTRAINT "attendance_monthly_recaps_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- CHECK constraint (Prisma Schema belum bisa menuliskannya).
-- ---------------------------------------------------------------------------
ALTER TABLE "notifications"
  ADD CONSTRAINT "notifications_title_check" CHECK (length(btrim("title")) BETWEEN 1 AND 200),
  ADD CONSTRAINT "notifications_body_check" CHECK ("body" IS NULL OR length("body") <= 1000),
  -- Path relatif frontend, bukan URL luar.
  ADD CONSTRAINT "notifications_link_check" CHECK ("link" IS NULL OR "link" ~ '^/[^/]');

ALTER TABLE "attendance_monthly_recaps"
  ADD CONSTRAINT "attendance_monthly_recaps_period_check" CHECK ("period" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  ADD CONSTRAINT "attendance_monthly_recaps_counts_check" CHECK (
    "present" >= 0 AND "late" >= 0 AND "leave" >= 0 AND "sick" >= 0
    AND "permit" >= 0 AND "absent" >= 0 AND "total_late_minutes" >= 0
    AND "late" <= "present"
  );
