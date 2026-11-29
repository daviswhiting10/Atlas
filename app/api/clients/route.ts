import { NextResponse } from "next/server";
import { z } from "zod";
import { withWorkspace } from "@/lib/api/middleware";
import { getClients, createClient } from "@/lib/db/clients";
import { clientRoom } from "@/lib/coach/self-serve-limits";
import { ROOM_HEADER, roomHeader } from "@/lib/coach/self-serve-rules";

/** A self-serve coach's "N of 3" rides along as a header, so the roster can show it without a second request. */
async function withRoom(res: NextResponse, workspaceId: string): Promise<NextResponse> {
  const room = await clientRoom(workspaceId);
  if (room) res.headers.set(ROOM_HEADER, roomHeader(room));
  return res;
}

const CreateClientSchema = z.object({
  fullName: z.string().min(1),
  email: z.string().email().optional().or(z.literal("")),
  phone: z.string().optional(),
  primaryGoal: z.string().optional(),
  status: z.enum(["PROSPECT", "ACTIVE", "AT_RISK", "CHURNED"]).optional(),
});

export const GET = withWorkspace(async (_req, { workspaceId }) => {
  const clients = await getClients(workspaceId);
  return withRoom(NextResponse.json(clients), workspaceId);
});

export const POST = withWorkspace(async (req, { workspaceId }) => {
  const body = await req.json();
  const parsed = CreateClientSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }
  const client = await createClient(workspaceId, {
    ...parsed.data,
    email: parsed.data.email || undefined,
  });
  return withRoom(NextResponse.json({ ...client, _count: { sessionNotes: 0, programAssignments: 0 } }, { status: 201 }), workspaceId);
});
