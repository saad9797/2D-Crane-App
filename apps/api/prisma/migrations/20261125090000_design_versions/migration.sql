-- Versioned designs: every save becomes an immutable DesignVersion; Design keeps only the current version number.

-- CreateTable
CREATE TABLE "DesignVersion" (
    "id" TEXT NOT NULL,
    "designId" TEXT NOT NULL,
    "n" INTEGER NOT NULL,
    "schemaVersion" INTEGER NOT NULL,
    "engineVersion" INTEGER NOT NULL,
    "inputs" JSONB NOT NULL,
    "checks" JSONB NOT NULL,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DesignVersion_pkey" PRIMARY KEY ("id")
);

-- Keep what already exists: one version per design, numbered as its old revision (old inputs keep their old shape and are migrated on read).
INSERT INTO "DesignVersion" ("id", "designId", "n", "schemaVersion", "engineVersion", "inputs", "checks", "note", "createdAt")
SELECT 'mig_' || "id", "id", "revision", "schemaVersion", 1, "inputs", '[]'::jsonb, 'Migrated from the single-revision model', "updatedAt" FROM "Design";

-- AlterTable
ALTER TABLE "Design" ADD COLUMN "currentVersion" INTEGER NOT NULL DEFAULT 1;
UPDATE "Design" SET "currentVersion" = "revision";
ALTER TABLE "Design" DROP COLUMN "inputs", DROP COLUMN "schemaVersion", DROP COLUMN "revision";

-- CreateIndex
CREATE UNIQUE INDEX "DesignVersion_designId_n_key" ON "DesignVersion"("designId", "n");

-- AddForeignKey
ALTER TABLE "DesignVersion" ADD CONSTRAINT "DesignVersion_designId_fkey" FOREIGN KEY ("designId") REFERENCES "Design"("id") ON DELETE CASCADE ON UPDATE CASCADE;
