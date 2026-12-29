-- CreateTable
CREATE TABLE "User" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "email" TEXT,
    "name" TEXT NOT NULL DEFAULT 'Local User',
    "isLocal" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "UserSettings" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "timezone" TEXT NOT NULL DEFAULT 'Asia/Kolkata',
    "availableMinutesPerDay" INTEGER NOT NULL DEFAULT 60,
    "energyPreference" TEXT NOT NULL DEFAULT 'medium',
    "hourlyValueMinor" INTEGER,
    "workStartHour" INTEGER NOT NULL DEFAULT 9,
    "workEndHour" INTEGER NOT NULL DEFAULT 21,
    "ttsLanguageCode" TEXT NOT NULL DEFAULT 'en-IN',
    "ttsSpeaker" TEXT,
    "briefIncludeNarration" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "UserSettings_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Task" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "category" TEXT NOT NULL DEFAULT 'other',
    "status" TEXT NOT NULL DEFAULT 'open',
    "economicState" TEXT NOT NULL DEFAULT 'liability',
    "deadline" DATETIME,
    "estimatedMinutes" INTEGER,
    "actualMinutes" INTEGER NOT NULL DEFAULT 0,
    "urgencyOverride" INTEGER,
    "importance" INTEGER,
    "energyRequired" TEXT,
    "actionable" BOOLEAN NOT NULL DEFAULT true,
    "delayingHasCost" BOOLEAN,
    "decision" TEXT,
    "dependenciesNote" TEXT,
    "blockers" TEXT,
    "missingInfo" TEXT,
    "potentialOutcomes" TEXT,
    "source" TEXT NOT NULL DEFAULT 'manual',
    "sourceText" TEXT,
    "isIllustrative" BOOLEAN NOT NULL DEFAULT false,
    "overrideScore" REAL,
    "overrideReason" TEXT,
    "postponeCount" INTEGER NOT NULL DEFAULT 0,
    "lastPostponedAt" DATETIME,
    "completedAt" DATETIME,
    "abandonedAt" DATETIME,
    "lastActivityAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "aiSummary" TEXT,
    "aiAnalysisJson" TEXT,
    "aiAnalyzedAt" DATETIME,
    "aiInputHash" TEXT,
    "aiSource" TEXT,
    "recurrenceId" TEXT,
    "occurrenceKey" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Task_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "Task_recurrenceId_fkey" FOREIGN KEY ("recurrenceId") REFERENCES "Recurrence" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "TaskDependency" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "taskId" TEXT NOT NULL,
    "dependsOnId" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "TaskDependency_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "TaskDependency_dependsOnId_fkey" FOREIGN KEY ("dependsOnId") REFERENCES "Task" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "TaskEvent" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "taskId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "message" TEXT,
    "data" TEXT,
    "actor" TEXT NOT NULL DEFAULT 'user',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "TaskEvent_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "TaskEvent_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Valuation" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "taskId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "isCurrent" BOOLEAN NOT NULL DEFAULT true,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "confirmedPenaltyMinor" INTEGER NOT NULL DEFAULT 0,
    "potentialLossMinor" INTEGER NOT NULL DEFAULT 0,
    "lossProbability" REAL NOT NULL DEFAULT 0,
    "confirmedBenefitMinor" INTEGER NOT NULL DEFAULT 0,
    "potentialBenefitMinor" INTEGER NOT NULL DEFAULT 0,
    "successProbability" REAL NOT NULL DEFAULT 0,
    "completionCostMoneyMinor" INTEGER NOT NULL DEFAULT 0,
    "estimatedMinutes" INTEGER,
    "timeOverheadMinutes" INTEGER NOT NULL DEFAULT 0,
    "mentalLoad" INTEGER NOT NULL DEFAULT 0,
    "energyRequired" TEXT,
    "dailyDelayCostMinor" INTEGER NOT NULL DEFAULT 0,
    "delayRiskProbabilityPerDay" REAL NOT NULL DEFAULT 0,
    "dailyEffortIncreaseMinutes" INTEGER NOT NULL DEFAULT 0,
    "delayUpsideDecayPerDay" REAL NOT NULL DEFAULT 0,
    "upsideLostAfterDeadline" BOOLEAN NOT NULL DEFAULT false,
    "confidence" REAL NOT NULL DEFAULT 0.6,
    "assumptions" TEXT,
    "source" TEXT NOT NULL DEFAULT 'user',
    "isIllustrative" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Valuation_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "Valuation_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Evidence" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "taskId" TEXT,
    "kind" TEXT NOT NULL DEFAULT 'text',
    "title" TEXT NOT NULL,
    "filename" TEXT,
    "mimeType" TEXT,
    "sizeBytes" INTEGER,
    "contentText" TEXT,
    "extractedJson" TEXT,
    "source" TEXT NOT NULL DEFAULT 'manual',
    "status" TEXT NOT NULL DEFAULT 'stored',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Evidence_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "Evidence_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "ActionPlan" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "taskId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "isCurrent" BOOLEAN NOT NULL DEFAULT true,
    "summary" TEXT NOT NULL,
    "firstAction" TEXT NOT NULL,
    "steps" TEXT NOT NULL,
    "totalMinutes" INTEGER NOT NULL DEFAULT 0,
    "source" TEXT NOT NULL DEFAULT 'local',
    "model" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ActionPlan_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ActionPlan_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Deliverable" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "taskId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "instructions" TEXT,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "source" TEXT NOT NULL DEFAULT 'local',
    "model" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Deliverable_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "Deliverable_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "CompletionRecord" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "taskId" TEXT NOT NULL,
    "outcome" TEXT NOT NULL,
    "occurredAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actualMinutes" INTEGER,
    "verifiedValueMinor" INTEGER NOT NULL DEFAULT 0,
    "timeSavedMinutes" INTEGER NOT NULL DEFAULT 0,
    "opportunitiesUnlocked" INTEGER NOT NULL DEFAULT 0,
    "reusableAssets" INTEGER NOT NULL DEFAULT 0,
    "mentalLoadReduced" INTEGER NOT NULL DEFAULT 0,
    "verifiedOutcome" TEXT,
    "notes" TEXT,
    "reason" TEXT,
    "estimatedMinutesSnapshot" INTEGER,
    "expectedUpsideSnapshotMinor" INTEGER,
    "expectedRiskSnapshotMinor" INTEGER,
    "confirmedPenaltySnapshotMinor" INTEGER,
    "isIllustrative" BOOLEAN NOT NULL DEFAULT false,
    "isVoided" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CompletionRecord_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "CompletionRecord_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Recurrence" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "category" TEXT NOT NULL DEFAULT 'other',
    "frequency" TEXT NOT NULL DEFAULT 'monthly',
    "interval" INTEGER NOT NULL DEFAULT 1,
    "dayOfWeek" INTEGER,
    "dayOfMonth" INTEGER,
    "nextRunAt" DATETIME NOT NULL,
    "lastRunAt" DATETIME,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "estimatedMinutes" INTEGER,
    "deadlineOffsetDays" INTEGER NOT NULL DEFAULT 0,
    "valuationTemplate" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Recurrence_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "DailyBudget" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "date" DATETIME NOT NULL,
    "dayKey" TEXT NOT NULL,
    "availableMinutes" INTEGER NOT NULL,
    "energyLevel" TEXT NOT NULL DEFAULT 'medium',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "DailyBudget_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "AIAnalysis" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "taskId" TEXT,
    "kind" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "inputHash" TEXT NOT NULL,
    "inputExcerpt" TEXT,
    "outputJson" TEXT,
    "status" TEXT NOT NULL DEFAULT 'ok',
    "error" TEXT,
    "tokensIn" INTEGER,
    "tokensOut" INTEGER,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AIAnalysis_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Reminder" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "taskId" TEXT,
    "type" TEXT NOT NULL DEFAULT 'custom',
    "message" TEXT NOT NULL,
    "remindAt" DATETIME NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'scheduled',
    "sentAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Reminder_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "Reminder_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE UNIQUE INDEX "UserSettings_userId_key" ON "UserSettings"("userId");

-- CreateIndex
CREATE INDEX "Task_userId_status_idx" ON "Task"("userId", "status");

-- CreateIndex
CREATE INDEX "Task_userId_deadline_idx" ON "Task"("userId", "deadline");

-- CreateIndex
CREATE INDEX "Task_userId_category_idx" ON "Task"("userId", "category");

-- CreateIndex
CREATE INDEX "Task_economicState_idx" ON "Task"("economicState");

-- CreateIndex
CREATE UNIQUE INDEX "Task_recurrenceId_occurrenceKey_key" ON "Task"("recurrenceId", "occurrenceKey");

-- CreateIndex
CREATE INDEX "TaskDependency_dependsOnId_idx" ON "TaskDependency"("dependsOnId");

-- CreateIndex
CREATE UNIQUE INDEX "TaskDependency_taskId_dependsOnId_key" ON "TaskDependency"("taskId", "dependsOnId");

-- CreateIndex
CREATE INDEX "TaskEvent_taskId_createdAt_idx" ON "TaskEvent"("taskId", "createdAt");

-- CreateIndex
CREATE INDEX "TaskEvent_userId_createdAt_idx" ON "TaskEvent"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "Valuation_taskId_isCurrent_idx" ON "Valuation"("taskId", "isCurrent");

-- CreateIndex
CREATE INDEX "Valuation_userId_idx" ON "Valuation"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "Valuation_taskId_version_key" ON "Valuation"("taskId", "version");

-- CreateIndex
CREATE INDEX "Evidence_taskId_idx" ON "Evidence"("taskId");

-- CreateIndex
CREATE INDEX "Evidence_userId_createdAt_idx" ON "Evidence"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "ActionPlan_taskId_isCurrent_idx" ON "ActionPlan"("taskId", "isCurrent");

-- CreateIndex
CREATE UNIQUE INDEX "ActionPlan_taskId_version_key" ON "ActionPlan"("taskId", "version");

-- CreateIndex
CREATE INDEX "Deliverable_taskId_createdAt_idx" ON "Deliverable"("taskId", "createdAt");

-- CreateIndex
CREATE INDEX "Deliverable_userId_idx" ON "Deliverable"("userId");

-- CreateIndex
CREATE INDEX "CompletionRecord_taskId_occurredAt_idx" ON "CompletionRecord"("taskId", "occurredAt");

-- CreateIndex
CREATE INDEX "CompletionRecord_userId_occurredAt_idx" ON "CompletionRecord"("userId", "occurredAt");

-- CreateIndex
CREATE INDEX "Recurrence_userId_active_nextRunAt_idx" ON "Recurrence"("userId", "active", "nextRunAt");

-- CreateIndex
CREATE INDEX "DailyBudget_userId_date_idx" ON "DailyBudget"("userId", "date");

-- CreateIndex
CREATE UNIQUE INDEX "DailyBudget_userId_dayKey_key" ON "DailyBudget"("userId", "dayKey");

-- CreateIndex
CREATE INDEX "AIAnalysis_taskId_kind_inputHash_idx" ON "AIAnalysis"("taskId", "kind", "inputHash");

-- CreateIndex
CREATE INDEX "AIAnalysis_userId_kind_createdAt_idx" ON "AIAnalysis"("userId", "kind", "createdAt");

-- CreateIndex
CREATE INDEX "Reminder_userId_status_remindAt_idx" ON "Reminder"("userId", "status", "remindAt");

-- CreateIndex
CREATE INDEX "Reminder_taskId_idx" ON "Reminder"("taskId");
