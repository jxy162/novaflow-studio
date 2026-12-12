-- Multi-user, roles, token accounting and asset ownership
ALTER TABLE users ADD COLUMN IF NOT EXISTS username text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS role text NOT NULL DEFAULT 'user';
ALTER TABLE users ADD COLUMN IF NOT EXISTS is_active boolean NOT NULL DEFAULT true;
ALTER TABLE users ADD COLUMN IF NOT EXISTS token_limit bigint NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN IF NOT EXISTS last_login_at timestamptz;
ALTER TABLE users ALTER COLUMN email DROP NOT NULL;

WITH ranked AS (
  SELECT id,
         split_part(lower(email), '@', 1) AS base,
         row_number() OVER (
           PARTITION BY split_part(lower(email), '@', 1)
           ORDER BY created_at, id
         ) AS rn
    FROM users
   WHERE username IS NULL
)
UPDATE users u
   SET username = CASE
     WHEN r.base IS NULL OR r.base = '' THEN 'user-' || substr(u.id::text, 1, 8)
     WHEN r.rn = 1 THEN r.base
     ELSE r.base || '-' || substr(u.id::text, 1, 6)
   END
  FROM ranked r
 WHERE u.id = r.id;

ALTER TABLE users ALTER COLUMN username SET NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS users_username_lower_idx ON users (lower(username));
CREATE INDEX IF NOT EXISTS users_role_active_idx ON users (role, is_active);
CREATE INDEX IF NOT EXISTS users_created_idx ON users (created_at DESC);

UPDATE users
   SET role = 'admin'
 WHERE id = (SELECT id FROM users ORDER BY created_at, id LIMIT 1);

ALTER TABLE runs ADD COLUMN IF NOT EXISTS prompt_tokens bigint NOT NULL DEFAULT 0;
ALTER TABLE runs ADD COLUMN IF NOT EXISTS completion_tokens bigint NOT NULL DEFAULT 0;
ALTER TABLE runs ADD COLUMN IF NOT EXISTS total_tokens bigint NOT NULL DEFAULT 0;
ALTER TABLE runs ADD COLUMN IF NOT EXISTS token_source text NOT NULL DEFAULT 'none';

CREATE INDEX IF NOT EXISTS runs_owner_created_idx ON runs (created_by, created_at DESC);
CREATE INDEX IF NOT EXISTS runs_admin_queue_idx ON runs (status, created_at DESC);
CREATE INDEX IF NOT EXISTS runs_token_created_idx ON runs (created_at DESC, total_tokens);

ALTER TABLE assets ADD COLUMN IF NOT EXISTS owner_id uuid REFERENCES users(id) ON DELETE SET NULL;
UPDATE assets a
   SET owner_id = COALESCE(r.created_by, (SELECT id FROM users ORDER BY created_at, id LIMIT 1))
  FROM runs r
 WHERE a.run_id = r.id AND a.owner_id IS NULL;
UPDATE assets
   SET owner_id = (SELECT id FROM users ORDER BY created_at, id LIMIT 1)
 WHERE owner_id IS NULL;
CREATE INDEX IF NOT EXISTS assets_owner_created_idx ON assets (owner_id, created_at DESC);