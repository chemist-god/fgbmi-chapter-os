-- AlterTable
ALTER TABLE "audit_logs" ADD COLUMN     "redacted_at" TIMESTAMPTZ(3);


-- Erasure reaches the audit log (DL-078): personal values in before/after may be replaced with
-- "[erased]" once per row. The action, actor, entity and time stay; nothing can be deleted.
CREATE FUNCTION redact_personal(j jsonb) RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
    WHEN j IS NULL OR jsonb_typeof(j) <> 'object' THEN j
    ELSE (
      SELECT COALESCE(jsonb_object_agg(
        k,
        CASE WHEN k = ANY (ARRAY['firstName', 'middleName', 'lastName', 'name', 'phone', 'email',
                                 'dob', 'gender', 'profession', 'professionalCategory', 'employer',
                                 'residentialAddress', 'customFields', 'photoFileId'])
                  AND v <> 'null'::jsonb
             THEN '"[erased]"'::jsonb ELSE v END), '{}'::jsonb)
      FROM jsonb_each(j) AS e(k, v))
  END
$$;

CREATE OR REPLACE FUNCTION forbid_audit_mutation() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'UPDATE'
     AND OLD.redacted_at IS NULL AND NEW.redacted_at IS NOT NULL
     AND NEW.id = OLD.id
     AND NEW.tenant_id IS NOT DISTINCT FROM OLD.tenant_id
     AND NEW.actor_user_id IS NOT DISTINCT FROM OLD.actor_user_id
     AND NEW.action = OLD.action
     AND NEW.entity_type = OLD.entity_type
     AND NEW.entity_id = OLD.entity_id
     AND NEW.ip IS NOT DISTINCT FROM OLD.ip
     AND NEW.created_at = OLD.created_at
     AND NEW.before IS NOT DISTINCT FROM redact_personal(OLD.before)
     AND NEW.after IS NOT DISTINCT FROM redact_personal(OLD.after)
  THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'audit_logs is append-only';
END;
$$ LANGUAGE plpgsql;
