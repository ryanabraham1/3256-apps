import { getWorkUser } from "@/lib/work-auth";
import { PageHead } from "@/components/fab-ui";
import { deviceName, loopbackRedirect, validChallenge, validState } from "@/lib/robot-logs/sign-in";
import { ApproveMayhem } from "./approve";

export const dynamic = "force-dynamic";
export const metadata = { title: "Connect Mayhem · 3256 Tools" };

/**
 * "Sign in with 3256 Tools" from Mayhem lands here (signed-out visitors go through /login first).
 * The teammate sees what is being authorised and approves; the browser then returns a single-use
 * code to Mayhem's loopback listener. See lib/robot-logs/sign-in.ts.
 */
export default async function ConnectMayhemPage(props: PageProps<"/connect/mayhem">) {
  const sp = await props.searchParams;
  const one = (key: string) => (typeof sp[key] === "string" ? (sp[key] as string) : undefined);
  const redirectUri = loopbackRedirect(one("redirect_uri"));
  const state = one("state");
  const challenge = one("code_challenge");
  const valid =
    redirectUri && validState(state) && validChallenge(challenge) && one("code_challenge_method") === "S256";
  const user = await getWorkUser();
  return (
    <div className="mx-auto max-w-xl">
      <PageHead eyebrow="Robot logs" title="Connect Mayhem" />
      {!valid || !user ? (
        <div className="card p-5">
          <p>
            This link didn&apos;t come from Mayhem, or it is incomplete. In Mayhem, open <strong>Logs</strong> and choose{" "}
            <strong>Sign in with 3256 Tools</strong> again.
          </p>
        </div>
      ) : (
        <ApproveMayhem
          state={state!}
          codeChallenge={challenge!}
          redirectUri={redirectUri!}
          device={deviceName(one("device")) ?? "Mayhem"}
          user={{ name: user.name, email: user.email }}
        />
      )}
    </div>
  );
}
