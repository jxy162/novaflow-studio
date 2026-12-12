import { redirect } from "next/navigation";
import { LoginClient } from "./login-client";
import { getCurrentUser } from "@/lib/auth";

export const metadata = { title: "登录" };
export const dynamic = "force-dynamic";

export default async function LoginPage() {
  const user = await getCurrentUser();
  if (user) redirect("/");
  return <LoginClient />;
}
