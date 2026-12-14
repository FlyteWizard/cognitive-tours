ALTER TABLE "Waypoint" ADD COLUMN "origin" TEXT;
ALTER TABLE "Edge" ADD COLUMN "origin" TEXT;
ALTER TABLE "Tour" ADD COLUMN "origin" TEXT;

UPDATE "Waypoint" SET "origin" = lower(hex(randomblob(16)));
UPDATE "Edge" SET "origin" = lower(hex(randomblob(16)));
UPDATE "Tour" SET "origin" = lower(hex(randomblob(16)));

CREATE UNIQUE INDEX "Waypoint_origin_key" ON "Waypoint"("origin");
CREATE UNIQUE INDEX "Edge_origin_key" ON "Edge"("origin");
CREATE UNIQUE INDEX "Tour_origin_key" ON "Tour"("origin");

-- Older deployments can still create records during a staged rollout.
CREATE TRIGGER "Waypoint_origin_insert" AFTER INSERT ON "Waypoint"
WHEN NEW."origin" IS NULL BEGIN
  UPDATE "Waypoint" SET "origin" = lower(hex(randomblob(16))) WHERE "id" = NEW."id";
END;
CREATE TRIGGER "Edge_origin_insert" AFTER INSERT ON "Edge"
WHEN NEW."origin" IS NULL BEGIN
  UPDATE "Edge" SET "origin" = lower(hex(randomblob(16))) WHERE "id" = NEW."id";
END;
CREATE TRIGGER "Tour_origin_insert" AFTER INSERT ON "Tour"
WHEN NEW."origin" IS NULL BEGIN
  UPDATE "Tour" SET "origin" = lower(hex(randomblob(16))) WHERE "id" = NEW."id";
END;
