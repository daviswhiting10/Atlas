# Atlas for a Sunday guest

How to try Atlas as a coach, as a coach's client, or as an athlete on your own, and how to connect an AI to it.

Atlas lives at https://atlas-red-eight.vercel.app. Everything below was run end to end on a copy of production (Nov 27, 2026), on an iPhone-sized screen. One exception is marked "documented, not tested".

---

## 1. As a coach

**Getting a coach account.** You can't sign up as a coach yourself. /start makes an athlete account, and so does "Continue with Google". Davis has to create a coach account for you: a user with the coach role and its own workspace. Ask him for one, then sign in at /login.

**Inviting a client** (about 6 taps):

1. Tap **Roster** at the bottom, then **Add Client**.
2. Fill in **Full Name** and **Email**. Goal and phone are optional. Tap **Add Client**.
3. You stay on the roster. Tap the new client.
4. Under their name it says **Not invited**. Tap **Invite**.
5. Check the email and tap **Yes, make the link**.
6. A sheet titled **Share this link** appears. Tap **Copy link** and text it to them. The link works once and lasts 7 days. Inviting again makes a new link.

The new client has no plan yet. Give them one from their page: drag in a plan file, or build one.

## 2. As a client (invited by a coach)

1. Open the link your coach sent. It says **Hi <your name>**.
2. Tap **Continue as <your name>**.
3. **Set a password**: type one and tap **Save password**. ("Not now" may be offered; you can set it later from **You**.)
4. You land on **Today**. Until your coach gives you a plan, it says "Your plan is on the way." You can still log a workout from **+ Log**.

## 3. As an athlete on your own

1. Go to **/start**, or tap **Get started** on the home page.
2. Answer four questions, tapping **Continue** after each: what you're training for, how much lifting you've done, what your week looks like, and what you can train with.
3. **Last thing — create your account**: first name, email, password. Tap **Create account & build my plan**.
4. You land on **Today** with a plan already built.

## 4. Connect your AI

### Get a token

- **Athlete or client:** **You** tab → **Connect your AI** (tap the row to open it).
- **Coach:** **More → Settings** on a phone (the gear icon on a computer) → **Connect your AI**. The **⋯** menu at the top also has a shortcut to it.

Type a name (for example "Claude Code") and tap **Create**. The token (`atlas_pat_…`) shows **once**. Copy it, or copy the whole command below it. Tap **Done**. You can revoke a token any time from the same place, and anything using it stops at once.

### Claude Code (tested)

Paste the command the screen shows into a terminal. It looks like this:

```
claude mcp add --transport http --scope user atlas 'https://atlas-red-eight.vercel.app/api/mcp' --header 'Authorization: Bearer atlas_pat_…'
```

Check it with `claude mcp list`. It should say **atlas … ✔ Connected**. Then talk to Claude normally ("What's my workout today?"). The first time it uses Atlas, Claude Code asks permission for each tool. Allow them.

### Claude desktop (documented, not tested)

Atlas uses a token, not sign-in with OAuth, so there are two documented ways.

**A. Custom connector with a request header**, if your Claude account has the option:

1. In Claude, open **Customize → Connectors**, tap **Add**, then **Add custom connector**.
2. Name: `Atlas`. URL: `https://atlas-red-eight.vercel.app/api/mcp`. Tap **Continue**.
3. Authentication: **No sign-in**.
4. Open **Request headers**, choose `authorization`, and enter `Bearer atlas_pat_…`, with the word Bearer and a space before the token. Tap **Add**.

Request headers are in beta and only some accounts have them. If there's no **Request headers** section, use B.
Source: https://claude.com/docs/connectors/custom (sections "Choose authentication settings" and "Authenticate with request headers").

**B. A local bridge (`mcp-remote`) in Claude desktop's config file.** This needs Node.js 18 or newer.

1. In Claude desktop, open **Settings → Developer → Edit Config**. That opens `claude_desktop_config.json`: `~/Library/Application Support/Claude/claude_desktop_config.json` on a Mac, `%APPDATA%\Claude\claude_desktop_config.json` on Windows.
2. Put this in it, with your token in place of `atlas_pat_…`:

```json
{
  "mcpServers": {
    "atlas": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "https://atlas-red-eight.vercel.app/api/mcp", "--header", "Authorization:${AUTH_HEADER}"],
      "env": { "AUTH_HEADER": "Bearer atlas_pat_…" }
    }
  }
}
```

3. Quit Claude desktop completely and open it again.

Putting the header value in `env`, with no space after `Authorization:`, is mcp-remote's own workaround for Claude desktop on Windows not escaping spaces in args.
Sources: https://modelcontextprotocol.io/docs/develop/connect-local-servers (config file, Edit Config, restart) and https://github.com/geelen/mcp-remote (`--header` with an env value).

Keep the token private. Anyone with it can read and log your training until you revoke it.

## 5. Eight things to say, and what happens

Each was said to Claude Code connected to Atlas, once as a self-serve athlete and (1, 2, 5, 6, 7) once as a coach for their own training. "In Atlas" means it was checked in the database and on the app screen, not just in Claude's reply.

| # | Say | What happens |
|---|---|---|
| 1 | "Make me a 4-day upper/lower plan for 4 weeks and put it in Atlas." | **Works.** Claude reads your profile and writes the plan. It's live at once, starting today, and your old plan is marked completed (its history is kept). Plan shows 4 days a week for 4 weeks. Atlas may add a plank where a day has no core work. |
| 2 | "What's my workout today?" | **Works.** Claude names today's workout and lists its exercises, matching Today in the app. |
| 3 | "Log bench press 185 for 8 and 190 for 6 for today's workout." | **Works, with a catch.** The two sets are saved to today's workout and Claude reports milestones (first plate on bench, 185 lb bench). Claude leaves the workout **open**, though, so nothing shows in History or Progress yet. Add "and mark the workout finished", or tap **Finish** in the app, and then it shows. |
| 4 | "Log a 3 mile run I did today, 27 minutes." | **Works.** Saved as a run (3 mi, 27 min, 9:00/mi) on today. It shows in History and on the heatmap. |
| 5 | "How is my bench trending?" | **Works.** With one session it says there's no trend yet and gives your estimated max. With older sessions it describes the trend, and says so plainly if your old sets have no weights. |
| 6 | "Swap Romanian deadlifts for good mornings in my plan." | **Half works.** Only **week 1** changes, and Claude says it's done. Say "**in every week of my plan**" and weeks 2–4 change too. |
| 7 | "Add a core workout to my plan on Fridays." | **Doesn't work.** Claude adds a core workout each week but can't choose the day. Atlas puts it on Sundays, and Claude names it "Friday Core". |
| 8 | "Move yesterday's session to today." | **Doesn't work** through the AI. No tool can change a logged session's date; Claude says so and changes nothing. In the app: **Progress → History**, tap the session, **Change date**. |

### Doesn't work yet

- **7. Core workout on Fridays.** The plan tools can add a workout but can't set its day. It lands on Sunday, under a name that says Friday. Asking for "core exercises in my Friday workout each week" didn't help either: Claude saw the existing "Friday Core" workouts and changed nothing.
- **8. Move a session to another day.** There's no AI tool for it. Use **Change date** in the app.
- **6** needs "every week". Without it only week 1 changes, and Claude's reply sounds like the whole plan changed.
- **3** leaves the workout open unless you say "finish it", so the app shows nothing until it's finished.
