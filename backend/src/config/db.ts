import pkg from "pg";
const { Pool } = pkg;

const connectionString = process.env.DATABASE_URL;
if (process.env.NODE_ENV === "production") {
  if (!connectionString) throw new Error("Production database URL is required");
  let parsed: URL;
  try { parsed = new URL(connectionString); } catch { throw new Error("Invalid production database URL"); }
  if (parsed.protocol !== "postgres:" && parsed.protocol !== "postgresql:") {
    throw new Error("Unsupported production database URL protocol");
  }
  if ([...parsed.searchParams.keys()].some(k => k.toLowerCase().startsWith("ssl"))) {
    throw new Error("Production database TLS URL overrides are not supported");
  }
}
export const pool = new Pool({
  connectionString,
  // Do not disable certificate verification in production.
  ssl: process.env.NODE_ENV === "production" ? { rejectUnauthorized: true } : false,
  connectionTimeoutMillis: 3000,
  statement_timeout: 5000,
  query_timeout: 6000
});

// Idle connection failures must not become unhandled event errors.
// Deliberately avoid logging connection strings, query data or credentials.
pool.on("error", () => console.error("[database] Idle connection unavailable"));
