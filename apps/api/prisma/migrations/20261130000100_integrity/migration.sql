CREATE EXTENSION IF NOT EXISTS unaccent;

ALTER TABLE "Publication" ADD CHECK (
  ("type" = 'ADOPTION' AND "status" <> 'REUNITED') OR
  ("type" IN ('LOST', 'FOUND') AND "status" NOT IN ('RESERVED', 'ADOPTED'))
);
ALTER TABLE "Upload" ADD CHECK (num_nonnulls("publicationId","sightingId") <= 1);
ALTER TABLE "Report" ADD CHECK (num_nonnulls("publicationId","messageId","reportedUserId") = 1);
ALTER TABLE "Reunion" ADD CHECK (num_nonnulls("lostCaseId","foundCaseId") >= 1);
ALTER TABLE "ContactThread" ADD CHECK ("requesterId" <> "recipientId");
ALTER TABLE "UserBlock" ADD CHECK ("blockerId" <> "blockedId");
ALTER TABLE "AdoptionApplication" ADD CHECK (("status" = 'RESERVED') = ("reservedUntil" IS NOT NULL));
CREATE UNIQUE INDEX "OneReservedAdoption" ON "AdoptionApplication" ("listingId") WHERE "status" = 'RESERVED';
CREATE UNIQUE INDEX "OneLostReunion" ON "Reunion" ("lostCaseId") WHERE "revokedAt" IS NULL AND "lostCaseId" IS NOT NULL;
CREATE UNIQUE INDEX "OneFoundReunion" ON "Reunion" ("foundCaseId") WHERE "revokedAt" IS NULL AND "foundCaseId" IS NOT NULL;

ALTER TABLE "Publication" ADD COLUMN "searchVector" tsvector;
CREATE FUNCTION pet_search() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW."searchVector" :=
    setweight(to_tsvector('portuguese', unaccent(coalesce(NEW.name,''))), 'A') ||
    setweight(to_tsvector('portuguese', unaccent(concat_ws(' ', NEW.color, NEW.breed, array_to_string(NEW.traits,' ')))), 'B') ||
    setweight(to_tsvector('portuguese', unaccent(concat_ws(' ', NEW.description, NEW.behavior))), 'C');
  RETURN NEW;
END;
$$;
CREATE TRIGGER "Publication_search" BEFORE INSERT OR UPDATE OF name,color,breed,traits,description,behavior
ON "Publication" FOR EACH ROW EXECUTE FUNCTION pet_search();
UPDATE "Publication" SET name = name;
CREATE INDEX "Publication_search_gin" ON "Publication" USING gin("searchVector");
