import { requireAdminPage } from "@/lib/auth";
import { getAdminSnapshot } from "@/lib/admin";
import { AdminDashboardClient } from "./admin-dashboard-client";

export const metadata = { title: "管理后台" };
export const dynamic = "force-dynamic";

export default async function AdminPage() {
  await requireAdminPage();
  const snapshot = await getAdminSnapshot();
  return <AdminDashboardClient initialSnapshot={snapshot} />;
}
