import { redirect } from "next/navigation";
import { requireAdminPage } from "@/lib/auth";
import { env } from "@/lib/env";
import { McpSettingsClient } from "./mcp-settings-client";

export const metadata = { title: "MCP 服务" };
export const dynamic = "force-dynamic";

export default async function McpSettingsPage() {
  await requireAdminPage();
  if (!env().NOVAFLOW_DESKTOP) redirect("/settings/agent");
  return <McpSettingsClient />;
}
