import Link from "next/link";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { GUEST_EMAIL_DOMAIN } from "@/lib/auth/route-policy";
import { callerForUser } from "@/lib/mcp/caller";
import { Logo } from "@/components/athlete/Logo";
import { AUTHORIZE_PATH, clientRedirect, issuerFor, publicOrigin, redirectHost } from "@/lib/oauth/policy";
import { AUTHORIZE_KEYS, checkAuthorize, type AuthorizeParams } from "@/lib/oauth/server";

export const dynamic = "force-dynamic";

const primary = "press flex h-[52px] w-full items-center justify-center rounded-2xl bg-dusk-button text-[15px] font-semibold text-dusk-button-text hover:bg-dusk-button/85";
const secondary = "press flex h-[52px] w-full items-center justify-center rounded-2xl border border-line bg-paper text-[15px] font-semibold text-ink-soft hover:border-ink/20";

/** The request's own origin, as the browser reached it (AUTH_URL wins, as everywhere in OAuth). */
function origin(): string {
  const h = headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") || host.startsWith("127.0.0.1") ? "http" : "https");
  return publicOrigin(`${proto}://${host}`);
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="w-full max-w-sm px-6 py-10">
      <Logo />
      <div className="rise mt-10">{children}</div>
    </div>
  );
}

function Stop({ title, text, action }: { title: string; text: string; action?: { href: string; label: string } }) {
  return (
    <Shell>
      <h1 className="font-display text-4xl text-ink">{title}</h1>
      <p className="mt-3 text-[15px] leading-relaxed text-ink-soft">{text}</p>
      {action && (
        <Link href={action.href} className={`${primary} mt-7`}>
          {action.label}
        </Link>
      )}
    </Shell>
  );
}

/**
 * Consent for an AI app (OAuth 2.1 authorization endpoint). Signed out: sign in the usual way (password, link or
 * Google), then back here. Signed in: "<App> wants to read and log your Atlas training", Allow or Deny. The answer
 * posts to /oauth/decide, which checks everything again before it sends a code back to the app.
 */
export default async function AuthorizePage({ searchParams }: { searchParams: Record<string, string | string[] | undefined> }) {
  const params: AuthorizeParams = {};
  for (const k of AUTHORIZE_KEYS) {
    const v = searchParams[k];
    if (typeof v === "string") params[k] = v;
  }
  const site = origin();
  const check = await checkAuthorize(params, site);
  if (check.kind === "fatal") return <Stop title="Can't connect" text={check.message} />;
  if (check.kind === "error") redirect(clientRedirect(check.redirectUri, { error: check.error, error_description: check.description, state: check.state }, issuerFor(site)));

  const user = (await auth())?.user;
  if (!user?.id) {
    const back = `${AUTHORIZE_PATH}?${new URLSearchParams(params as Record<string, string>).toString()}`;
    redirect(`/login?callbackUrl=${encodeURIComponent(back)}`);
  }
  if ((user.email ?? "").endsWith(`@${GUEST_EMAIL_DOMAIN}`)) {
    return <Stop title="Save your account first" text="AI apps connect to accounts. Save yours, then connect again from the app." action={{ href: "/you", label: "Save your account" }} />;
  }
  if (!(await callerForUser(user.id))) return <Stop title="Can't connect" text="This account has no training to share yet." />;

  const { host, loopback } = redirectHost(check.redirectUri);
  return (
    <Shell>
      <h1 className="font-display text-[34px] leading-tight text-ink">
        {check.client.name} wants to read and log your Atlas training
      </h1>
      <p className="mt-4 text-[14px] text-ink-soft">
        Returns to <strong className="font-semibold text-ink">{host}</strong>
        {loopback && " (an app on this computer)"}
      </p>
      {user.email && <p className="mt-1 text-[14px] text-ink-mute">Signed in as {user.email}</p>}
      <form method="post" action="/oauth/decide" className="mt-8 space-y-3">
        {AUTHORIZE_KEYS.map((k) => (params[k] !== undefined ? <input key={k} type="hidden" name={k} value={params[k]} /> : null))}
        <button type="submit" name="decision" value="allow" className={primary}>
          Allow
        </button>
        <button type="submit" name="decision" value="deny" className={secondary}>
          Deny
        </button>
      </form>
    </Shell>
  );
}
