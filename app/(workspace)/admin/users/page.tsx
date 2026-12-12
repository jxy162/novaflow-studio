import { requireAdminPage } from "@/lib/auth";
import { getAdminUsers } from "@/lib/admin";
import { AdminUsersClient } from "./admin-users-client";

export const metadata = { title: "用户管理" };
export const dynamic = "force-dynamic";

export default async function AdminUsersPage() {
  const admin = await requireAdminPage();
  const users = await getAdminUsers();
  return <AdminUsersClient initialUsers={users} currentUserId={admin.id} />;
}
