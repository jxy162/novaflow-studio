import { config as loadEnv } from "dotenv";
loadEnv({ path: ".env.local", override: false });
loadEnv({ path: ".env", override: false });

import { Pool } from "pg";
import bcrypt from "bcryptjs";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("DATABASE_URL is required");

const pool = new Pool({ connectionString: databaseUrl, max: 1 });

async function main() {
  const client = await pool.connect();
  try {
    await client.query("SELECT pg_advisory_lock(918273645)");
    await client.query(`
      CREATE TABLE IF NOT EXISTS _migrations (
        filename text PRIMARY KEY,
        applied_at timestamptz NOT NULL DEFAULT now()
      )
    `);

    const dir = join(process.cwd(), "db");
    const files = readdirSync(dir).filter((file) => file.endsWith(".sql")).sort();
    for (const file of files) {
      const exists = await client.query("SELECT 1 FROM _migrations WHERE filename = $1", [file]);
      if (exists.rowCount) continue;
      const sql = readFileSync(join(dir, file), "utf8");
      await client.query("BEGIN");
      try {
        await client.query(sql);
        await client.query("INSERT INTO _migrations (filename) VALUES ($1)", [file]);
        await client.query("COMMIT");
        console.log(`[migrate] applied ${file}`);
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      }
    }

    const email = (process.env.ADMIN_EMAIL || "").trim().toLowerCase();
    const password = process.env.ADMIN_PASSWORD || "";
    const name = process.env.ADMIN_NAME || "Studio Admin";
    const username = (
      process.env.ADMIN_USERNAME ||
      email.split("@")[0] ||
      "admin"
    ).trim().toLowerCase();
    if (email && password) {
      if (password.length < 10) throw new Error("ADMIN_PASSWORD must be at least 10 characters");
      const existing = await client.query<{ id: string; password_hash: string }>(
        "SELECT id, password_hash FROM users WHERE lower(email) = $1 OR lower(username) = $2 ORDER BY created_at LIMIT 1",
        [email, username]
      );
      if (!existing.rowCount) {
        const hash = await bcrypt.hash(password, 12);
        await client.query(
          "INSERT INTO users (email, username, name, password_hash, role, is_active) VALUES ($1, $2, $3, $4, 'admin', true)",
          [email, username, name, hash]
        );
        console.log(`[migrate] created admin ${username} <${email}>`);
      } else {
        const passwordMatches = await bcrypt.compare(password, existing.rows[0].password_hash);
        const hash = passwordMatches ? existing.rows[0].password_hash : await bcrypt.hash(password, 12);
        await client.query(
          "UPDATE users SET email = $2, username = $3, name = $4, role = 'admin', is_active = true, password_hash = $5, updated_at = now() WHERE id = $1",
          [existing.rows[0].id, email, username, name, hash]
        );
        console.log(
          passwordMatches
            ? `[migrate] admin ready: ${username}`
            : `[migrate] admin ready and password rotated: ${username}`
        );
      }
    } else {
      console.warn("[migrate] ADMIN_EMAIL / ADMIN_PASSWORD not set; no admin was created");
    }
  } finally {
    await client.query("SELECT pg_advisory_unlock(918273645)").catch(() => undefined);
    client.release();
    await pool.end();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

