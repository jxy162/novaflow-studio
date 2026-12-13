import { query, withTransaction } from "./db";
import { HttpError } from "./http";
import type { SessionUser } from "./auth";

export type TeamMember = {
  user_id: string;
  username: string;
  name: string;
  role: "owner" | "admin" | "member";
  is_active: boolean;
};

export type TeamRecord = {
  id: string;
  name: string;
  description: string;
  owner_id: string | null;
  owner_username: string | null;
  role: "owner" | "admin" | "member";
  member_count: number;
  workflow_count: number;
  created_at: string;
  updated_at: string;
  members: TeamMember[];
};

export async function listTeams(user: SessionUser): Promise<TeamRecord[]> {
  const result = await query<{
    id: string;
    name: string;
    description: string;
    owner_id: string | null;
    owner_username: string | null;
    role: "owner" | "admin" | "member";
    created_at: string;
    updated_at: string;
    member_count: number;
    workflow_count: number;
  }>(
    `SELECT t.id, t.name, t.description, t.owner_id, owner.username AS owner_username,
            COALESCE(tm.role, CASE WHEN t.owner_id = $1 THEN 'owner' ELSE 'member' END) AS role, t.created_at, t.updated_at,
            (SELECT count(*)::int FROM team_members x WHERE x.team_id = t.id) AS member_count,
            (SELECT count(*)::int FROM workflows w WHERE w.team_id = t.id) AS workflow_count
       FROM teams t
       LEFT JOIN team_members tm ON tm.team_id = t.id AND tm.user_id = $1
       LEFT JOIN users owner ON owner.id = t.owner_id
      WHERE $2::boolean = true OR tm.user_id IS NOT NULL
      ORDER BY t.updated_at DESC`,
    [user.id, user.role === "admin"]
  );
  if (!result.rows.length) return [];
  const ids = result.rows.map((row) => row.id);
  const members = await query<TeamMember & { team_id: string }>(
    `SELECT tm.team_id, tm.user_id, u.username, u.name, tm.role, u.is_active
       FROM team_members tm JOIN users u ON u.id = tm.user_id
      WHERE tm.team_id = ANY($1::uuid[])
      ORDER BY CASE tm.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END, u.username`,
    [ids]
  );
  return result.rows.map((row) => ({
    ...row,
    members: members.rows.filter((member) => member.team_id === row.id)
  }));
}

export async function getTeam(teamId: string, user: SessionUser): Promise<TeamRecord> {
  const all = await listTeams(user);
  const team = all.find((item) => item.id === teamId);
  if (!team && user.role !== "admin") throw new HttpError(404, "Team not found");
  if (!team) throw new HttpError(404, "Team not found");
  return team;
}

export async function assertTeamAccess(
  teamId: string,
  user: SessionUser,
  options: { manage?: boolean } = {}
) {
  const result = await query<{ role: "owner" | "admin" | "member" }>(
    "SELECT role FROM team_members WHERE team_id = $1 AND user_id = $2",
    [teamId, user.id]
  );
  const member = result.rows[0];
  if (user.role === "admin") return { role: "admin" as const };
  if (!member) throw new HttpError(404, "Team not found");
  if (options.manage && !["owner", "admin"].includes(member.role)) {
    throw new HttpError(403, "Only team owners and administrators can manage this team");
  }
  return member;
}

export async function createTeam(user: SessionUser, name: string, description = "") {
  return withTransaction(async (client) => {
    const team = await client.query<{ id: string }>(
      "INSERT INTO teams (name, description, owner_id) VALUES ($1,$2,$3) RETURNING id",
      [name, description, user.id]
    );
    await client.query(
      "INSERT INTO team_members (team_id, user_id, role) VALUES ($1,$2,'owner') ON CONFLICT DO NOTHING",
      [team.rows[0].id, user.id]
    );
    return team.rows[0].id;
  });
}

export async function updateTeam(teamId: string, input: { name?: string; description?: string }) {
  const result = await query(
    `UPDATE teams
        SET name = COALESCE($2, name),
            description = COALESCE($3, description),
            updated_at = now()
      WHERE id = $1
      RETURNING id`,
    [teamId, input.name ?? null, input.description ?? null]
  );
  return result.rows[0];
}

export async function addTeamMember(teamId: string, username: string, role: "admin" | "member" = "member") {
  const userResult = await query<{ id: string; role?: string }>(
    `SELECT u.id, tm.role
       FROM users u
       LEFT JOIN team_members tm ON tm.team_id = $2 AND tm.user_id = u.id
      WHERE lower(u.username) = lower($1) AND u.is_active = true`,
    [username, teamId]
  );
  const member = userResult.rows[0];
  if (!member) throw new HttpError(404, "User not found");
  if (member.role === "owner") throw new HttpError(400, "Cannot change the team owner role");
  await query(
    `INSERT INTO team_members (team_id, user_id, role)
     VALUES ($1,$2,$3)
     ON CONFLICT (team_id, user_id) DO UPDATE SET role = EXCLUDED.role`,
    [teamId, member.id, role]
  );
  await query("UPDATE teams SET updated_at = now() WHERE id = $1", [teamId]);
  return member.id;
}

export async function removeTeamMember(teamId: string, userId: string) {
  const owner = await query<{ owner_id: string | null }>("SELECT owner_id FROM teams WHERE id = $1", [teamId]);
  if (owner.rows[0]?.owner_id === userId) throw new HttpError(400, "Cannot remove the team owner");
  await query("DELETE FROM team_members WHERE team_id = $1 AND user_id = $2", [teamId, userId]);
  await query("UPDATE teams SET updated_at = now() WHERE id = $1", [teamId]);
}