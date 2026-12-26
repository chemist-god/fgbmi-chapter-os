-- DropForeignKey
ALTER TABLE "breakfast_tickets" DROP CONSTRAINT "breakfast_tickets_ticket_type_id_fkey";

-- RenameForeignKey
ALTER TABLE "breakfast_tickets" RENAME CONSTRAINT "breakfast_tickets_type_same_event_fkey" TO "breakfast_tickets_ticket_type_id_breakfast_event_id_fkey";

-- RenameIndex
ALTER INDEX "ticket_types_id_event_key" RENAME TO "ticket_types_id_breakfast_event_id_key";

