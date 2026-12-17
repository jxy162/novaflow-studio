import { requireAdminPage } from "@/lib/auth";
import { listAgentLlmProfilesPublic } from "@/lib/agent/llm-config";
import { AgentSettingsClient } from "./agent-settings-client";

export const metadata = { title: "AI 助手配置" };
export const dynamic = "force-dynamic";

export default async function AgentSettingsPage() {
  await requireAdminPage();
  const profiles = await listAgentLlmProfilesPublic();
  return <AgentSettingsClient initialProfiles={profiles} />;
}
