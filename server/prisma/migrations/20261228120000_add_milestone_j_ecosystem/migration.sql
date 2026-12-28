-- Milestone J: Digital Twin & Advanced Healthcare Ecosystem (additive only)
-- Adds DigitalTwinSimulation table and participation consent fields on CampaignRegistration.
-- No existing data is modified or deleted.

CREATE TYPE "SimulationDataMode" AS ENUM ('HISTORICAL', 'SYNTHETIC');

ALTER TABLE "CampaignRegistration"
    ADD COLUMN "consentGranted" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN "consentVersion" VARCHAR(40),
    ADD COLUMN "consentGrantedAt" TIMESTAMP(3),
    ADD COLUMN "cancelledAt" TIMESTAMP(3),
    ADD COLUMN "notes" VARCHAR(300);

CREATE TABLE "DigitalTwinSimulation" (
    "id" UUID NOT NULL,
    "name" VARCHAR(140) NOT NULL,
    "description" VARCHAR(500),
    "facilityKind" VARCHAR(20) NOT NULL,
    "hospitalId" UUID,
    "bloodBankId" UUID,
    "createdById" UUID NOT NULL,
    "dataMode" "SimulationDataMode" NOT NULL DEFAULT 'SYNTHETIC',
    "horizonDays" INTEGER NOT NULL DEFAULT 7,
    "parameters" JSONB NOT NULL,
    "baselineState" JSONB NOT NULL,
    "simulatedState" JSONB NOT NULL,
    "summary" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DigitalTwinSimulation_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "DigitalTwinSimulation_facilityKind_hospitalId_createdAt_idx" ON "DigitalTwinSimulation"("facilityKind", "hospitalId", "createdAt");
CREATE INDEX "DigitalTwinSimulation_facilityKind_bloodBankId_createdAt_idx" ON "DigitalTwinSimulation"("facilityKind", "bloodBankId", "createdAt");
CREATE INDEX "DigitalTwinSimulation_createdById_createdAt_idx" ON "DigitalTwinSimulation"("createdById", "createdAt");

ALTER TABLE "DigitalTwinSimulation" ADD CONSTRAINT "DigitalTwinSimulation_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "DigitalTwinSimulation" ADD CONSTRAINT "DigitalTwinSimulation_hospitalId_fkey" FOREIGN KEY ("hospitalId") REFERENCES "Hospital"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "DigitalTwinSimulation" ADD CONSTRAINT "DigitalTwinSimulation_bloodBankId_fkey" FOREIGN KEY ("bloodBankId") REFERENCES "BloodBank"("id") ON DELETE SET NULL ON UPDATE CASCADE;
