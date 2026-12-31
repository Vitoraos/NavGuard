import { createHash } from "node:crypto";
import { Request, Response, NextFunction } from "express";
import { pool } from "../config/db";

/** Credential validation only. Does not authorize legacy operational execution. */
export async function requireApiKey(
  req: Request & { apiKeyId?: string },
  res: Response,
  next: NextFunction
) {
  const key = req.headers["x-api-key"];
  if (!key) return res.status(401).json({ error: "API key required" });

  // Reject ambiguous, duplicated and weak legacy-format credentials. No
  // alternate plaintext lookup or trust in forwarded headers.
  const headerCount = req.rawHeaders.filter((h,i) =>
    i % 2 === 0 && h.toLowerCase() === "x-api-key").length;
  if (headerCount !== 1 || typeof key !== "string" ||
      key.length !== 64 || !/^[0-9a-f]{64}$/.test(key)) {
    return res.status(401).json({ error: "Malformed API key" });
  }

  let rows: Array<{ id: string }>;
  try {
    const result = await pool.query<{id:string}>(
      "SELECT id FROM api_keys WHERE key_digest = $1 AND active = true",
      [createHash("sha256").update(key,"utf8").digest("hex")]
    );
    rows = result.rows;
  } catch {
    // An unavailable or incompatible authority store must not crash Express
    // or become an authentication bypass. Do not expose driver error details.
    return res.status(503).json({ error: "Authentication unavailable" });
  }
  if (!rows.length) return res.status(403).json({ error: "Invalid API key" });
  if (rows.length !== 1 || typeof rows[0].id !== "string" ||
      rows[0].id.length === 0 || rows[0].id.length > 128) {
    return res.status(503).json({ error: "Authentication unavailable" });
  }

  req.apiKeyId = rows[0].id;
  next();
}
