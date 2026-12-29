CREATE DATABASE slcr;
\c slcr
DO $$
BEGIN
    CREATE EXTENSION IF NOT EXISTS postgis;
EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'PostGIS extension not available in current image; continuing without it.';
END $$;
