-- CH-9 — Row-Level Security en défense en profondeur (ADDITIF).
--
-- IMPORTANT — activation manuelle et progressive :
--   Ce script crée le rôle applicatif `veille_app` et des politiques
--   PERMISSIVES par défaut (USING true) tant que le contexte applicatif
--   (`app.current_project_id`) n'est pas alimenté par Prisma. L'activation
--   stricte (FORCE ROW LEVEL SECURITY + politiques scopées projet) doit se
--   faire projet par projet APRÈS branchement du contexte transactionnel
--   dans PrismaService (SET LOCAL app.current_project_id), sinon elle
--   bloquerait toutes les lectures légitimes de l'application actuelle.
--
-- Isolation principale déjà en place (inchangée) : filtrage applicatif
-- systématique par project_id + FK composites + OrgAccessService.
-- La RLS ci-dessous n'est qu'un dernier recours contre une requête
-- applicative erronée oubliant le filtre projet.

-- Rôle applicatif sans propriété des tables (à associer au compte de
-- connexion applicatif en production : ALTER ROLE ... ou DATABASE_URL).
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'veille_app') THEN
    CREATE ROLE veille_app NOLOGIN;
  END IF;
END $$;

-- Tables porteuses d'un project_id (isolation multi-tenant).
-- Politiques initiales permissives : aucune rupture de comportement ;
-- le durcissement est documenté dans docs/EXPLOITATION_CH9.md.
DO $$
DECLARE
  t text;
  tables text[] := ARRAY[
    'Project','ProcessedItem','DocumentQualification','CraapEvaluation',
    'Risk','Recommendation','Alert','WeakSignal','EnrichedItem',
    'Evidence','AiEnrichmentJob'
  ];
BEGIN
  FOREACH t IN ARRAY tables LOOP
    IF to_regclass(quote_ident(t)) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
      EXECUTE format('DROP POLICY IF EXISTS veille_tenant_isolation ON %I', t);
      -- Politique par défaut permissive (contexte non alimenté = accès
      -- applicatif inchangé) ; quand le contexte EST alimenté, il filtre.
      EXECUTE format(
        $policy$
          CREATE POLICY veille_tenant_isolation ON %I
          USING (
            coalesce(current_setting('app.current_project_id', true), '') = ''
            OR %I::text = current_setting('app.current_project_id', true)
          )
          WITH CHECK (
            coalesce(current_setting('app.current_project_id', true), '') = ''
            OR %I::text = current_setting('app.current_project_id', true)
          )
        $policy$,
        t,
        CASE
          WHEN t = 'Project' THEN 'id'
          WHEN t = 'Alert' THEN 'projectId'
          ELSE 'project_id'
        END,
        CASE
          WHEN t = 'Project' THEN 'id'
          WHEN t = 'Alert' THEN 'projectId'
          ELSE 'project_id'
        END
      );
    END IF;
  END LOOP;
END $$;

-- Vérification (lecture seule) : lister les politiques actives.
-- SELECT tablename, policyname, cmd FROM pg_policies
-- WHERE policyname = 'veille_tenant_isolation' ORDER BY tablename;
