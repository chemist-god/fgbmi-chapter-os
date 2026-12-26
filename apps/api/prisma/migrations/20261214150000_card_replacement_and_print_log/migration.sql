-- AlterTable
ALTER TABLE "membership_cards" ADD COLUMN     "last_printed_at" TIMESTAMPTZ(3),
ADD COLUMN     "print_count" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "replaces_card_id" UUID;

-- CreateIndex
CREATE UNIQUE INDEX "membership_cards_replaces_card_id_key" ON "membership_cards"("replaces_card_id");

-- AddForeignKey
ALTER TABLE "membership_cards" ADD CONSTRAINT "membership_cards_replaces_card_id_fkey" FOREIGN KEY ("replaces_card_id") REFERENCES "membership_cards"("id") ON DELETE SET NULL ON UPDATE CASCADE;


ALTER TABLE "membership_cards"
  ADD CONSTRAINT "membership_cards_print_count_check" CHECK (print_count >= 0),
  ADD CONSTRAINT "membership_cards_not_own_replacement_check" CHECK (replaces_card_id IS NULL OR replaces_card_id <> id);

-- A replacement must replace a card of the same member in the same chapter.
CREATE FUNCTION card_replacement_same_member() RETURNS trigger AS $$
BEGIN
  IF NEW.replaces_card_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM membership_cards
    WHERE id = NEW.replaces_card_id AND member_id = NEW.member_id AND tenant_id = NEW.tenant_id
  ) THEN
    RAISE EXCEPTION 'A replacement card must replace a card of the same member';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER membership_cards_replacement_same_member
  BEFORE INSERT OR UPDATE OF replaces_card_id, member_id ON membership_cards
  FOR EACH ROW EXECUTE FUNCTION card_replacement_same_member();
