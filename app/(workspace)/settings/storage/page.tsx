import { requireAdminPage } from "@/lib/auth";
import { getDesktopStorageOverview } from "@/lib/desktop-storage";
import { env } from "@/lib/env";
import { getStorageSettings } from "@/lib/storage";
import { DesktopStorageSettingsClient } from "./desktop-storage-client";
import { StorageSettingsClient } from "./storage-client";

export const metadata = { title: "存储设置" };
export const dynamic = "force-dynamic";

export default async function StorageSettingsPage() {
  await requireAdminPage();
  if (env().NOVAFLOW_DESKTOP) {
    return <DesktopStorageSettingsClient initial={await getDesktopStorageOverview()} />;
  }
  const settings = await getStorageSettings(true);
  return <StorageSettingsClient initial={settings} />;
}
