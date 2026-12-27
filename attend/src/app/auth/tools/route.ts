import { redirect } from "next/navigation";
import type { NextRequest } from "next/server";
import { finishToolsSignIn } from "@/lib/auth";

// 3256 Tools sends people back here after checking who they are (docs/tools-sign-in.md).
export async function GET(request: NextRequest) {
  const error = await finishToolsSignIn(request.nextUrl.searchParams);
  redirect(error ? `/login?error=${error}` : "/members");
}
