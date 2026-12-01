import {readFileSync} from 'node:fs'
import pg from 'pg'

if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not set')

// Supabase signs its certificates with its own CA. When DATABASE_CA_FILE points to
// that certificate, the connection is encrypted and verified. DATABASE_URL must not
// contain `sslmode` then, because it would override these settings.
const caFile = process.env.DATABASE_CA_FILE

export const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  max: 5,
  ssl: caFile ? {ca: readFileSync(caFile, 'utf8')} : undefined,
})
