import { SignJWT, jwtVerify } from "jose";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { query } from "./db";
import { env } from "./env";

const COOKIE_NAME = "novaflow_session";

export type UserRole = "admin" | "user";

export type SessionUser = {
  id: string;
  username: string;
  email: string | null;
  name: string;
  role: UserRole;
};

function secretKey() {
  return new TextEncoder().encode(env().AUTH_SECRET);
}

export async function createSession(user: SessionUser) {
  const token = await new SignJWT({
    username: user.username,
    email: user.email,
    name: user.name,
    role: user.role
  })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(user.id)
    .setIssuedAt()
    .setExpirationTime("7d")
    .sign(secretKey());
  const store = await cookies();
  store.set(COOKIE_NAME, token, {
    httpOnly: true,
    secure: env().PUBLIC_APP_URL.startsWith("https://"),
    sameSite: "lax",
    path: "/",
    maxAge: 60 * 60 * 24 * 7
  });
}

export async function destroySession() {
  const store = await cookies();
  store.delete(COOKIE_NAME);
}

export async function getCurrentUser(): Promise<SessionUser | null> {
  if (env().NOVAFLOW_DESKTOP) {
    const desktop = await query<{
      id: string;
      username: string;
      email: string | null;
      name: string;
      role: UserRole;
    }>("SELECT id, username, email, name, role FROM users WHERE role = 'admin' AND is_active = true ORDER BY created_at LIMIT 1");
    return desktop.rows[0] ?? null;
  }
  const store = await cookies();
  const token = store.get(COOKIE_NAME)?.value;
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, secretKey(), { algorithms: ["HS256"] });
    if (!payload.sub) return null;
    const result = await query<{
      id: string;
      username: string;
      email: string | null;
      name: string;
      role: UserRole;
    }>(
      "SELECT id, username, email, name, role FROM users WHERE id = $1 AND is_active = true",
      [payload.sub]
    );
    return result.rows[0] ?? null;
  } catch {
    return null;
  }
}

export async function requirePageUser() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  return user;
}

export async function requireAdminPage() {
  const user = await requirePageUser();
  if (user.role !== "admin") redirect("/");
  return user;
}
