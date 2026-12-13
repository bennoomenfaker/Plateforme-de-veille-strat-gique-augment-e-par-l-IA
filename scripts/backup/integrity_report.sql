-- integrity_report.sql — rapport déterministe d'intégrité et de volumétrie
--
-- Sortie : lignes `clé=valeur`, triées, destinées à être comparées entre la base
-- source (au moment du dump) et la base restaurée. Les lignes `info.` sont
-- informatives et exclues de la comparaison.
--
-- Utilisation :
--   docker exec -i <conteneur> psql -U <user> -d <base> -f - < integrity_report.sql
--
-- Aucune écriture : uniquement des SELECT.

\set ON_ERROR_STOP on
\pset tuples_only on
\pset format unaligned
\pset pager off

SELECT 'server_version_num=' || current_setting('server_version_num');

SELECT 'schema.tables=' || count(*)
FROM pg_tables WHERE schemaname = 'public';

SELECT 'schema.columns=' || count(*)
FROM information_schema.columns WHERE table_schema = 'public';

SELECT 'schema.constraints=' || count(*)
FROM pg_constraint WHERE connamespace = 'public'::regnamespace;

SELECT 'schema.indexes=' || count(*)
FROM pg_indexes WHERE schemaname = 'public';

SELECT 'schema.invalid_indexes=' || count(*)
FROM pg_index i
JOIN pg_class c ON c.oid = i.indexrelid
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE NOT i.indisvalid AND n.nspname = 'public';

SELECT 'schema.sequences=' || count(*)
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE c.relkind = 'S' AND n.nspname = 'public';

SELECT 'schema.triggers=' || count(*)
FROM pg_trigger t
JOIN pg_class c ON c.oid = t.tgrelid
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE NOT t.tgisinternal AND n.nspname = 'public';

SELECT 'extensions=' || coalesce(string_agg(extname, ',' ORDER BY extname), 'none')
FROM pg_extension;

-- Nombre exact de lignes, table par table (ordre alphabétique → sortie stable).
SELECT 'rows.' || tablename || '=' ||
       (xpath('/row/c/text()',
              query_to_xml(format('SELECT count(*) AS c FROM public.%I', tablename),
                           false, true, '')))[1]::text
FROM pg_tables
WHERE schemaname = 'public'
ORDER BY tablename;

SELECT 'rows.total=' || sum(cnt)
FROM (
  SELECT (xpath('/row/c/text()',
                query_to_xml(format('SELECT count(*) AS c FROM public.%I', tablename),
                             false, true, '')))[1]::text::bigint AS cnt
  FROM pg_tables WHERE schemaname = 'public'
) s;

-- Historique Prisma (présent dans le dump). Les échecs non résolus sont un
-- signal d'alarme : ils bloqueraient tout `migrate deploy` ultérieur.
SELECT 'migrations.total=' || count(*) FROM _prisma_migrations;
SELECT 'migrations.finished=' || count(*) FROM _prisma_migrations WHERE finished_at IS NOT NULL;
SELECT 'migrations.distinct_names=' || count(DISTINCT migration_name) FROM _prisma_migrations;
SELECT 'migrations.failed_unresolved=' || count(*)
FROM _prisma_migrations
WHERE finished_at IS NULL AND rolled_back_at IS NULL;

-- Doublons (project_id, hash) : 0 attendu après la migration de déduplication.
SELECT 'checks.rawitem_project_hash_dups=' || CASE
  WHEN to_regclass('public."RawItem"') IS NULL THEN 'table_absente'
  WHEN NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'RawItem' AND column_name = 'project_id'
  ) THEN 'colonne_absente'
  ELSE (
    (xpath('/row/c/text()',
           query_to_xml('SELECT count(*) AS c FROM (SELECT 1 FROM "RawItem" GROUP BY project_id, hash HAVING count(*) > 1) d',
                        false, true, '')))[1]::text
  )
END;

-- Colonnes NOT NULL sans défaut (hors `id`) : contrôle structurel, identique
-- source/restauré.
SELECT 'schema.notnull_without_default=' || count(*)
FROM information_schema.columns
WHERE table_schema = 'public'
  AND is_nullable = 'NO'
  AND column_default IS NULL
  AND column_name NOT IN ('id')
  AND table_name <> '_prisma_migrations';

-- Tailles (informatives, hors comparaison)
SELECT 'info.db_size_bytes=' || pg_database_size(current_database());
SELECT 'info.public_size_bytes=' || coalesce(sum(pg_total_relation_size(format('%I.%I', schemaname, tablename))), 0)
FROM pg_tables WHERE schemaname = 'public';
