import { requireAdminPage } from "@/lib/auth";
import { getStorageSettings } from "@/lib/storage";
import { StorageSettingsClient } from "./storage-client";

export const metadata = { title: "存储设置" };
export const dynamic = "force-dynamic";

export default async function StorageSettingsPage() {
  await requireAdminPage();
  const settings = await getStorageSettings(true);
  return <StorageSettingsClient initial={settings} />;
}