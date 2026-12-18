-- Desk family-list consent: OTP challenges carry a purpose so a consent code can never sign anyone in.
ALTER TABLE "OtpChallenge" ADD COLUMN "purpose" TEXT NOT NULL DEFAULT 'sign_in', ADD COLUMN "hospitalId" TEXT, ADD COLUMN "requestedBy" TEXT;

CREATE TABLE "HospitalPatientAccess" (
    "id" TEXT NOT NULL,
    "hospitalId" TEXT NOT NULL,
    "customerUserId" TEXT NOT NULL,
    "grantedVia" TEXT NOT NULL DEFAULT 'otp',
    "requestedBy" TEXT,
    "expiresAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "HospitalPatientAccess_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "HospitalPatientAccess_hospitalId_customerUserId_key" ON "HospitalPatientAccess"("hospitalId", "customerUserId");
