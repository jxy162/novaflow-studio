import { requirePageUser } from "@/lib/auth";
import { listTeams } from "@/lib/teams";
import { TeamsClient } from "./teams-client";

export const metadata = { title: "团队" };
export const dynamic = "force-dynamic";

export default async function TeamsPage() {
  const user = await requirePageUser();
  const teams = await listTeams(user);
  return <TeamsClient initialTeams={teams} currentUser={{ id: user.id, username: user.username, role: user.role }} />;
}