import { requirePageUser } from "@/lib/auth";
import { AppShell } from "@/components/layout/app-shell";
import { env } from "@/lib/env";

export const dynamic = "force-dynamic";

export default async function WorkspaceLayout({ children }: { children: React.ReactNode }) {
  const user = await requirePageUser();
  return <AppShell user={user} desktopMode={env().NOVAFLOW_DESKTOP}>{children}</AppShell>;
}
