# MCP OAuth (Phase B): deploy notes

Phase B lets someone add Atlas to Claude or ChatGPT as a custom connector by URL and sign in through Atlas. Design and
sources: docs/mcp-roadmap.md, "Remote sign-in (OAuth)". Branch `mcp-oauth`, rebased onto main 7d938be on 2026-11-29.

**Nothing ships until Davis says "ship Phase B".** Until then, the migration stays off production and the branch isn't
merged.

## Decisions (Davis, 2026-11-28)
- **Dynamic client registration only.** Claude and ChatGPT both fall back to it when the server doesn't advertise
  Client ID Metadata Documents. Metadata documents come later.
- **Guest accounts stay refused** at the consent screen: "Save your account first", the same as for personal tokens.
- **No per-scope consent yet.** An app connection can do what a personal access token can: the same role gate, client
  scoping, write limit and audit.

## AUTH_URL on Vercel (Davis does this himself; no secrets involved)
The OAuth issuer, the protected resource (`<origin>/api/mcp`) and every metadata URL come from `AUTH_URL`, or from
`NEXTAUTH_URL` when `AUTH_URL` isn't set. If neither is set, they come from the request's own origin. Claude requires the
metadata's `resource` to equal the URL the user types, character for character, and a token issued for one origin is
refused at another (the audience check).

1. Open the Vercel dashboard, project **atlas**, then **Settings → Environment Variables**.
2. Look for `AUTH_URL` and `NEXTAUTH_URL`. Sign-in links, invite links and password resets already read them, so they
   may be set already.
3. Make sure **`AUTH_URL`** is set for the **Production** environment to exactly:
   `https://atlas-red-eight.vercel.app`
   (https, no trailing slash, no path). If `NEXTAUTH_URL` is also set for Production, give it the same value. `AUTH_URL`
   wins when both are set, but keeping them equal avoids surprises.
   If Atlas moves to its own domain later, this value changes to that domain. Every connected AI app then has to
   connect again, because its tokens are bound to the old URL.
4. Don't set these for **Preview** to the production domain. A preview deployment with `AUTH_URL` pointing at production
   would issue tokens for production's `/api/mcp`, and the preview's own `/api/mcp` would refuse them (audience
   mismatch). With no `AUTH_URL` on Preview, a preview uses its own URL and is consistent with itself. To test OAuth on
   a preview, set that preview's `AUTH_URL` to that preview's exact URL.
5. Save, then **redeploy** Production (Deployments → the latest → Redeploy). Environment variables apply only to new
   deployments.

## Rehearsal (2026-11-29, done)
Neon branch `rehearsal-mcp-oauth` (production copy, kept as the rehearsed copy): `migrate deploy` applied only
`20261129000000_mcp_oauth`. Counts after differ only in `_prisma_migrations` 27 → 28 and the new `OAuthClient` and
`OAuthCode` (0 rows). The 22-step proof passed 22/22 on a local build against it:
~/Documents/atlas-screenshots/mcp-oauth/rehearsal-20261129/.

## Order of the release (CLAUDE.md)
1. Back up production, rehearse `20261129000000_mcp_oauth` on a fresh branch copy, compare every table's count, then
   apply it to production. It's additive: two new tables and five nullable columns on `McpToken`.
2. Then merge and push the code.
3. Then check AUTH_URL as above and redeploy.

## Verify after deploy
```
curl -s https://atlas-red-eight.vercel.app/.well-known/oauth-protected-resource/api/mcp
#   "resource" must be exactly        https://atlas-red-eight.vercel.app/api/mcp
#   "authorization_servers" must be   ["https://atlas-red-eight.vercel.app"]
curl -s https://atlas-red-eight.vercel.app/.well-known/oauth-authorization-server
#   "issuer" must be exactly          https://atlas-red-eight.vercel.app
#   "code_challenge_methods_supported": ["S256"], "registration_endpoint" ends in /oauth/register
curl -s -o /dev/null -D - -X POST https://atlas-red-eight.vercel.app/api/mcp | grep -i www-authenticate
#   Bearer resource_metadata="https://atlas-red-eight.vercel.app/.well-known/oauth-protected-resource/api/mcp"
```
Then do it for real:
- **Claude:** claude.ai → Settings → Connectors → Add custom connector, URL `https://atlas-red-eight.vercel.app/api/mcp`.
  Sign in, Allow, ask for today's workout, log a set. In Atlas, You (or Settings) → Connect your AI shows "Claude".
  Revoke it there, and Claude must ask to sign in again.
- **ChatGPT:** do the same in developer mode (Settings → Apps → Create, OAuth). Write actions may need a Business,
  Enterprise or Edu plan.
