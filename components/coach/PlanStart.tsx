"use client";

import { BookOpen, Sparkles, Upload } from "lucide-react";
import { DoorRows } from "@/components/plan/DoorRows";
import { SheetPlanUpload } from "@/components/coach/SheetPlanUpload";
import { AssignFromLibrary } from "@/components/coach/AssignFromLibrary";
import { DescribeIt } from "@/components/coach/DescribeIt";
import type { Door } from "@/lib/plan-start";

/** The three ways to a plan, in this order. "atlas" is Describe it (the door names are the ones the ?tab= links already use). */
const ROWS = [
  { door: "atlas" as const, title: "Describe it", meta: "A few words; Atlas writes a draft", icon: Sparkles },
  { door: "own" as const, title: "Use one of my programs", meta: "From your library", icon: BookOpen },
  { door: "import" as const, title: "Import a file", meta: "PDF, screenshots, spreadsheet or a Sheets link", icon: Upload },
];

/**
 * The way to a plan for a client: Describe it, Use one of my programs, Import a file. Opening one opens it in place and closes
 * the others; Describe it is open to begin with when the client has no plan. Every way ends in the same place: a draft the
 * coach reviews, and nothing reaches the client until Assign.
 */
export function PlanStart({
  client,
  initialDoor = null,
  openDescribe = false,
  draftPrompt = "",
  draft = null,
  canWrite = true,
}: {
  client: { id: string; fullName: string; primaryGoal: string | null };
  initialDoor?: Door | null;
  /** Open Describe it to begin with (a client with no plan yet). */
  openDescribe?: boolean;
  /** The goal and the latest intake note, as words to start from (lib/plan/client-facts draftPromptFor). */
  draftPrompt?: string;
  /** A draft already waiting for review (not yet assigned): Describe it says it would make a second. The client page points to it. */
  draft?: { id: string; name: string } | null;
  /** False for a demo or guest coach: the AI writer is not available. */
  canWrite?: boolean;
}) {
  const firstName = client.fullName.split(" ")[0];
  return (
    <>
      <DoorRows
        initialDoor={initialDoor ?? (openDescribe ? "atlas" : null)}
        rows={ROWS}
        panel={(door) => (
          <>
            {door === "atlas" && <DescribeIt clientId={client.id} firstName={firstName} prefill={draftPrompt} canWrite={canWrite} hasDraft={draft != null} />}
            {door === "own" && <AssignFromLibrary clientId={client.id} firstName={firstName} />}
            {door === "import" && <SheetPlanUpload clientId={client.id} firstName={firstName} />}
          </>
        )}
      />
    </>
  );
}
