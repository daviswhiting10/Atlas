"use server";

/**
 * A coach's sign-in link, made by the owner (Settings → Coach sign-in link) for a coach account made by hand: no
 * password yet, email can't reach them (Resend's test sender) and Google is off. Production makes it, so the token
 * is hashed with production's own secret. The same one-time, 7-day /invite link a client gets: one tap, set a
 * password, then the dashboard. Only for a coach with no password, so it can't be used to get into a working account.
 */
import { randomBytes } from "crypto";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { appBase, hashToken, inviteLink } from "@/lib/auth/invite-link";
import { isOwner } from "@/lib/auth/owner";
import { isGuestEmail } from "@/lib/guest-rules";
import { INVITE_DAYS } from "@/lib/clients/invite";
import { prisma } from "@/lib/db/client";

export type CoachLinkResult = { ok: true; link: string; name: string; expiresInDays: number } | { ok: false; error: string };

/** Whether the signed-in login may make coach links (the panel shows only then). */
export async function canMakeCoachLinks(): Promise<boolean> {
  return isOwner((await auth())?.user?.id);
}

export async function makeCoachSignInLink(raw: { email: string }): Promise<CoachLinkResult> {
  const me = (await auth())?.user;
  if (!me?.id || !isOwner(me.id)) return { ok: false, error: "Not available." };
  const parsed = z.string().trim().toLowerCase().email().max(200).safeParse(raw?.email);
  if (!parsed.success) return { ok: false, error: "That isn't an email address." };
  const email = parsed.data;
  const coach = await prisma.user.findUnique({ where: { email }, select: { id: true, name: true, role: true, passwordHash: true } });
  if (!coach || coach.role !== "TRAINER" || isGuestEmail(email)) return { ok: false, error: "No coach account has that email." };
  if (coach.id === me.id) return { ok: false, error: "That's your own account." };
  if (coach.passwordHash) return { ok: false, error: "That coach already has a password. They can sign in, or use Forgot password." };

  const rawToken = randomBytes(32).toString("hex");
  await prisma.$transaction([
    prisma.verificationToken.deleteMany({ where: { identifier: email } }),
    prisma.verificationToken.create({ data: { identifier: email, token: hashToken(rawToken), expires: new Date(Date.now() + INVITE_DAYS * 864e5) } }),
  ]);
  console.log(`[coach-link] made for coach ${coach.id.slice(0, 4)}… by owner`);
  return { ok: true, link: inviteLink(appBase(), rawToken), name: coach.name ?? email, expiresInDays: INVITE_DAYS };
}
