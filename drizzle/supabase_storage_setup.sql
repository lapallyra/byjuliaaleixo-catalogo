-- Script standalone de referência para provisionamento dos 4 buckets e políticas storage.objects no Supabase remoto.
-- Nota: Estes mesmos comandos já são aplicados automaticamente de forma condicional na migration 0004 quando executada em instância Supabase com schema "storage".

INSERT INTO "storage"."buckets" ("id", "name", "public", "file_size_limit", "allowed_mime_types")
VALUES
  ('public-catalog', 'public-catalog', true, 10485760, ARRAY['image/png', 'image/jpeg', 'image/webp']),
  ('public-media', 'public-media', true, 10485760, ARRAY['image/png', 'image/jpeg', 'image/webp', 'application/pdf']),
  ('private-personalization', 'private-personalization', false, 26214400, ARRAY['image/png', 'image/jpeg', 'image/webp']),
  ('private-documents', 'private-documents', false, 26214400, ARRAY['application/pdf', 'image/png', 'image/jpeg', 'image/webp'])
ON CONFLICT ("id") DO UPDATE SET
  "public" = EXCLUDED."public",
  "file_size_limit" = EXCLUDED."file_size_limit",
  "allowed_mime_types" = EXCLUDED."allowed_mime_types";

DROP POLICY IF EXISTS "lapallyra_public_catalog_read" ON "storage"."objects";
DROP POLICY IF EXISTS "lapallyra_public_media_read" ON "storage"."objects";
DROP POLICY IF EXISTS "lapallyra_public_catalog_write" ON "storage"."objects";
DROP POLICY IF EXISTS "lapallyra_public_media_write" ON "storage"."objects";
DROP POLICY IF EXISTS "lapallyra_private_personalization_read" ON "storage"."objects";
DROP POLICY IF EXISTS "lapallyra_private_personalization_write" ON "storage"."objects";
DROP POLICY IF EXISTS "lapallyra_private_documents_read" ON "storage"."objects";
DROP POLICY IF EXISTS "lapallyra_private_documents_write" ON "storage"."objects";

CREATE POLICY "lapallyra_public_catalog_read" ON "storage"."objects"
  FOR SELECT USING (bucket_id = 'public-catalog');

CREATE POLICY "lapallyra_public_media_read" ON "storage"."objects"
  FOR SELECT USING (
    bucket_id = 'public-media'
    AND COALESCE((storage.foldername(name))[1], '') <> 'pending'
  );

CREATE POLICY "lapallyra_public_catalog_write" ON "storage"."objects"
  FOR ALL USING (
    bucket_id = 'public-catalog'
    AND ("app_security"."has_staff_permission"('products', 'update') OR "app_security"."has_staff_permission"('storage', 'create'))
  )
  WITH CHECK (
    bucket_id = 'public-catalog'
    AND ("app_security"."has_staff_permission"('products', 'create') OR "app_security"."has_staff_permission"('storage', 'create'))
  );

CREATE POLICY "lapallyra_public_media_write" ON "storage"."objects"
  FOR ALL USING (
    bucket_id = 'public-media'
    AND ("app_security"."is_service_backend"() OR "app_security"."has_staff_permission"('media', 'update') OR "app_security"."current_admin_role"() = 'ADMINISTRADOR')
  )
  WITH CHECK (
    bucket_id = 'public-media'
    AND COALESCE((storage.foldername(name))[1], '') <> 'pending'
    AND ("app_security"."is_service_backend"() OR "app_security"."has_staff_permission"('media', 'create') OR "app_security"."current_admin_role"() = 'ADMINISTRADOR')
  );

CREATE POLICY "lapallyra_private_personalization_read" ON "storage"."objects"
  FOR SELECT USING (
    bucket_id = 'private-personalization'
    AND (
      "app_security"."has_staff_permission"('orders', 'read')
      OR "app_security"."has_staff_permission"('production', 'read')
      OR (
        "app_security"."current_auth_uid"() <> ''
        AND (storage.foldername(name))[1] = 'customers'
        AND (storage.foldername(name))[2] IN (SELECT "app_security"."linked_auth_uids"())
      )
    )
  );

CREATE POLICY "lapallyra_private_personalization_write" ON "storage"."objects"
  FOR ALL USING (
    bucket_id = 'private-personalization'
    AND ("app_security"."is_service_backend"() OR "app_security"."has_staff_permission"('orders', 'update'))
  )
  WITH CHECK (
    bucket_id = 'private-personalization'
    AND (
      "app_security"."is_service_backend"()
      OR "app_security"."has_staff_permission"('orders', 'create')
      OR (
        "app_security"."current_auth_uid"() <> ''
        AND (storage.foldername(name))[1] = 'customers'
        AND (storage.foldername(name))[2] IN (SELECT "app_security"."linked_auth_uids"())
      )
    )
  );

CREATE POLICY "lapallyra_private_documents_read" ON "storage"."objects"
  FOR SELECT USING (
    bucket_id = 'private-documents'
    AND (
      "app_security"."has_staff_permission"('finance', 'read')
      OR "app_security"."current_admin_role"() = 'ADMINISTRADOR'
      OR (
        "app_security"."current_auth_uid"() <> ''
        AND (storage.foldername(name))[1] = 'customers'
        AND (storage.foldername(name))[2] IN (SELECT "app_security"."linked_auth_uids"())
      )
    )
  );

CREATE POLICY "lapallyra_private_documents_write" ON "storage"."objects"
  FOR ALL USING (
    bucket_id = 'private-documents'
    AND (
      "app_security"."is_service_backend"()
      OR "app_security"."has_staff_permission"('finance', 'financial')
      OR "app_security"."current_admin_role"() = 'ADMINISTRADOR'
    )
  )
  WITH CHECK (
    bucket_id = 'private-documents'
    AND (
      "app_security"."is_service_backend"()
      OR "app_security"."has_staff_permission"('finance', 'financial')
      OR "app_security"."current_admin_role"() = 'ADMINISTRADOR'
    )
  );
