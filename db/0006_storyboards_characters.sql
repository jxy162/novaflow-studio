-- Pre-production: storyboards, character definitions and white-model blocking designs

CREATE TABLE IF NOT EXISTS storyboards (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL,
  description text NOT NULL DEFAULT '',
  shots jsonb NOT NULL DEFAULT '[]'::jsonb,
  source_format text NOT NULL DEFAULT 'manual' CHECK (source_format IN ('manual', 'markdown', 'json', 'ai')),
  source_markdown text NOT NULL DEFAULT '',
  workflow_id uuid REFERENCES workflows(id) ON DELETE SET NULL,
  owner_id uuid REFERENCES users(id) ON DELETE SET NULL,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_storyboards_owner_updated ON storyboards(owner_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_storyboards_workflow ON storyboards(workflow_id);

CREATE TABLE IF NOT EXISTS characters (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  aliases jsonb NOT NULL DEFAULT '[]'::jsonb,
  role text NOT NULL DEFAULT '主角',
  identity text NOT NULL DEFAULT '',
  appearance text NOT NULL DEFAULT '',
  personality text NOT NULL DEFAULT '',
  prompt text NOT NULL DEFAULT '',
  asset_ids jsonb NOT NULL DEFAULT '[]'::jsonb,
  cover_asset_id uuid REFERENCES assets(id) ON DELETE SET NULL,
  relations jsonb NOT NULL DEFAULT '[]'::jsonb,
  color text NOT NULL DEFAULT '#c6ff4a',
  notes text NOT NULL DEFAULT '',
  owner_id uuid REFERENCES users(id) ON DELETE SET NULL,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_characters_owner_updated ON characters(owner_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS white_models (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  layout jsonb NOT NULL DEFAULT '{}'::jsonb,
  reference_asset_ids jsonb NOT NULL DEFAULT '[]'::jsonb,
  cover_asset_id uuid REFERENCES assets(id) ON DELETE SET NULL,
  prompt text NOT NULL DEFAULT '',
  notes text NOT NULL DEFAULT '',
  owner_id uuid REFERENCES users(id) ON DELETE SET NULL,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_white_models_owner_updated ON white_models(owner_id, updated_at DESC);

-- The AI assistant can persist a normalized storyboard alongside a workflow
-- solution. Applying the solution creates (or updates) the linked storyboard.
ALTER TABLE agent_solutions ADD COLUMN IF NOT EXISTS storyboard jsonb;
ALTER TABLE agent_solutions ADD COLUMN IF NOT EXISTS storyboard_id uuid REFERENCES storyboards(id) ON DELETE SET NULL;
ALTER TABLE agent_solutions ADD COLUMN IF NOT EXISTS source_storyboard_id uuid REFERENCES storyboards(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_agent_solutions_storyboard ON agent_solutions(storyboard_id);
