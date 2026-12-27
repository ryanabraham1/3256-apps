import { redirect } from "next/navigation";
import { signIn } from "@/app/actions";
import { SignInButton } from "@/components/sign-in-button";
import { isLead, type SignInError } from "@/lib/auth";

export const metadata = { title: "Lead sign in" };

const ERRORS = new Map<unknown, string>(Object.entries({
  access: "You're not an attendance lead yet. Ask a 3256 Tools admin to make you one under People & access.",
  setup: "Sign-in isn't set up yet. Ask a team admin.",
  failed: "Sign-in didn't finish. Try again.",
} satisfies Record<SignInError, string>));

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  if (await isLead()) redirect("/members");
  const error = ERRORS.get((await searchParams).error);
  return <main className="login-page">
    <section className="login-panel">
      <p className="login-kicker">Team 3256</p>
      <h1>Attendance</h1>
      <p className="login-intro">Leads sign in with the Google account they use for 3256 Tools.</p>
      <form action={signIn} className="login-form">
        {error && <p className="form-error" role="alert">{error}</p>}
        <SignInButton />
      </form>
    </section>
  </main>;
}
