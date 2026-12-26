-- Milestone H: Document Intelligence (additive only)
-- New enums, document metadata, versions, extractions, consent-based shares and access logs.
-- No existing table or column is changed.

CREATE TYPE "DocumentType" AS ENUM ('LAB_REPORT', 'PRESCRIPTION', 'DISCHARGE_SUMMARY', 'MEDICAL_CERTIFICATE', 'BLOOD_REPORT', 'OTHER');

CREATE TYPE "DocumentStatus" AS ENUM ('UPLOADED', 'PROCESSING', 'PROCESSED', 'PROCESSED_NO_OCR', 'FAILED', 'QUARANTINED', 'DELETED');

CREATE TABLE "MedicalDocument" (
    "id" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "patientId" UUID,
    "facilityKind" VARCHAR(20),
    "facilityId" UUID,
    "type" "DocumentType" NOT NULL DEFAULT 'OTHER',
    "title" VARCHAR(160) NOT NULL,
    "description" VARCHAR(500),
    "mimeType" VARCHAR(80) NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "checksumSha256" VARCHAR(64) NOT NULL,
    "storageKey" VARCHAR(160) NOT NULL,
    "storageProvider" VARCHAR(40) NOT NULL DEFAULT 'local-encrypted',
    "encryptedAtRest" BOOLEAN NOT NULL DEFAULT true,
    "status" "DocumentStatus" NOT NULL DEFAULT 'UPLOADED',
    "version" INTEGER NOT NULL DEFAULT 1,
    "classificationSource" VARCHAR(40),
    "classificationConfidence" DECIMAL(5,4),
    "retentionUntil" TIMESTAMP(3) NOT NULL,
    "errorCode" VARCHAR(40),
    "errorMessage" VARCHAR(300),
    "attemptCount" INTEGER NOT NULL DEFAULT 0,
    "lastProcessedAt" TIMESTAMP(3),
    "deletedAt" TIMESTAMP(3),
    "deletionReason" VARCHAR(300),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MedicalDocument_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "DocumentVersion" (
    "id" UUID NOT NULL,
    "documentId" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "storageKey" VARCHAR(160) NOT NULL,
    "mimeType" VARCHAR(80) NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "checksumSha256" VARCHAR(64) NOT NULL,
    "uploadedById" UUID NOT NULL,
    "note" VARCHAR(300),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DocumentVersion_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "DocumentExtraction" (
    "id" UUID NOT NULL,
    "documentId" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "ocrProvider" VARCHAR(60) NOT NULL,
    "ocrStatus" VARCHAR(30) NOT NULL,
    "ocrError" VARCHAR(300),
    "textEncrypted" TEXT,
    "textLength" INTEGER NOT NULL DEFAULT 0,
    "ocrConfidence" DECIMAL(5,4),
    "language" VARCHAR(12),
    "structuredFields" JSONB,
    "summaryEncrypted" TEXT,
    "summaryGeneratedBy" VARCHAR(30),
    "summaryProviderStatus" VARCHAR(30),
    "summaryLimitations" JSONB,
    "classificationSource" VARCHAR(40),
    "classificationConfidence" DECIMAL(5,4),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DocumentExtraction_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "DocumentShare" (
    "id" UUID NOT NULL,
    "documentId" UUID NOT NULL,
    "sharedWithUserId" UUID,
    "sharedWithFacilityId" UUID,
    "sharedWithFacilityKind" VARCHAR(20),
    "consentVersion" VARCHAR(40) NOT NULL,
    "consentGrantedAt" TIMESTAMP(3) NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "revokedById" UUID,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DocumentShare_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "DocumentAccessLog" (
    "id" UUID NOT NULL,
    "documentId" UUID NOT NULL,
    "actorId" UUID,
    "actorRole" VARCHAR(40),
    "action" VARCHAR(40) NOT NULL,
    "outcome" VARCHAR(20) NOT NULL DEFAULT 'ALLOWED',
    "ipHash" VARCHAR(64),
    "userAgent" VARCHAR(255),
    "traceId" VARCHAR(64),
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DocumentAccessLog_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "MedicalDocument_storageKey_key" ON "MedicalDocument"("storageKey");
CREATE INDEX "MedicalDocument_ownerId_deletedAt_createdAt_idx" ON "MedicalDocument"("ownerId", "deletedAt", "createdAt");
CREATE INDEX "MedicalDocument_facilityId_facilityKind_status_idx" ON "MedicalDocument"("facilityId", "facilityKind", "status");
CREATE INDEX "MedicalDocument_status_createdAt_idx" ON "MedicalDocument"("status", "createdAt");

CREATE UNIQUE INDEX "DocumentVersion_storageKey_key" ON "DocumentVersion"("storageKey");
CREATE UNIQUE INDEX "DocumentVersion_documentId_version_key" ON "DocumentVersion"("documentId", "version");
CREATE INDEX "DocumentVersion_documentId_createdAt_idx" ON "DocumentVersion"("documentId", "createdAt");

CREATE INDEX "DocumentExtraction_documentId_version_createdAt_idx" ON "DocumentExtraction"("documentId", "version", "createdAt");

CREATE INDEX "DocumentShare_documentId_revokedAt_idx" ON "DocumentShare"("documentId", "revokedAt");
CREATE INDEX "DocumentShare_sharedWithUserId_revokedAt_expiresAt_idx" ON "DocumentShare"("sharedWithUserId", "revokedAt", "expiresAt");
CREATE INDEX "DocumentShare_sharedWithFacilityId_revokedAt_expiresAt_idx" ON "DocumentShare"("sharedWithFacilityId", "revokedAt", "expiresAt");

CREATE INDEX "DocumentAccessLog_documentId_createdAt_idx" ON "DocumentAccessLog"("documentId", "createdAt");
CREATE INDEX "DocumentAccessLog_actorId_createdAt_idx" ON "DocumentAccessLog"("actorId", "createdAt");

ALTER TABLE "MedicalDocument" ADD CONSTRAINT "MedicalDocument_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "MedicalDocument" ADD CONSTRAINT "MedicalDocument_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "Patient"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "DocumentVersion" ADD CONSTRAINT "DocumentVersion_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "MedicalDocument"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "DocumentExtraction" ADD CONSTRAINT "DocumentExtraction_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "MedicalDocument"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "DocumentShare" ADD CONSTRAINT "DocumentShare_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "MedicalDocument"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "DocumentAccessLog" ADD CONSTRAINT "DocumentAccessLog_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "MedicalDocument"("id") ON DELETE CASCADE ON UPDATE CASCADE;
