import { redirect } from "next/navigation";
import { LoginClient } from "./login-client";
import { getCurrentUser } from "@/lib/auth";
import { env } from "@/lib/env";

export const metadata = { title: "登录" };
export const dynamic = "force-dynamic";

export default async function LoginPage() {
  if (env().NOVAFLOW_DESKTOP) redirect("/");
  const user = await getCurrentUser();
  if (user) redirect("/");
  return <LoginClient registrationEnabled={env().ALLOW_REGISTRATION} />;
}
