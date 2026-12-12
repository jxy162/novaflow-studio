import { redirect } from "next/navigation";
import { requireAdminPage } from "@/lib/auth";
import { env } from "@/lib/env";
import { getAdminUsers } from "@/lib/admin";
import { AdminUsersClient } from "./admin-users-client";

export const metadata = { title: "用户管理" };
export const dynamic = "force-dynamic";

export default async function AdminUsersPage() {
  if (env().NOVAFLOW_DESKTOP) redirect("/admin");
  const admin = await requireAdminPage();
  const users = await getAdminUsers();
  return <AdminUsersClient initialUsers={users} currentUserId={admin.id} />;
}
