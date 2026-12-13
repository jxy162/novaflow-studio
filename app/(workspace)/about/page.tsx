import { requirePageUser } from "@/lib/auth";
import { env } from "@/lib/env";
import packageJson from "../../../package.json";
import { AboutClient } from "./about-client";

export const metadata = { title: "关于与更新" };
export const dynamic = "force-dynamic";

export default async function AboutPage() {
  await requirePageUser();
  return <AboutClient desktopMode={env().NOVAFLOW_DESKTOP} packageVersion={packageJson.version} />;
}