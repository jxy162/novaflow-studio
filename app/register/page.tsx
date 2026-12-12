import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { env } from "@/lib/env";
import { RegisterClient } from "./register-client";

export const metadata = { title: "注册" };
export const dynamic = "force-dynamic";

export default async function RegisterPage() {
  if (env().NOVAFLOW_DESKTOP) redirect("/");
  const user = await getCurrentUser();
  if (user) redirect("/");
  return <RegisterClient enabled={env().ALLOW_REGISTRATION} />;
}
