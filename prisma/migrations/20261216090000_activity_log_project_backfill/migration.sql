-- Backfill projectId for logs written before it was set (rows with neither taskId nor projectId cannot be attributed)
UPDATE "ActivityLog" AS a SET "projectId" = t."projectId" FROM "Task" AS t WHERE a."taskId" = t."id" AND a."projectId" IS NULL;

-- CreateIndex
CREATE INDEX "ActivityLog_projectId_createdAt_idx" ON "ActivityLog"("projectId", "createdAt");
