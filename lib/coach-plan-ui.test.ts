import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { writeSteps } from "./plan/write-progress";
import { initialDoor } from "./plan-start";
import { intakePrompt } from "./plan/client-context";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

describe("the steps shown while a plan is written", () => {
  it("follow the clock: reading, then writing, with the opening last", () => {
    expect(writeSteps(0).steps.map((s) => s.state)).toEqual(["now", "next", "next"]);
    expect(writeSteps(5).steps.map((s) => s.state)).toEqual(["done", "now", "next"]);
    expect(writeSteps(5).steps.map((s) => s.label)).toEqual(["Reading their goal and notes", "Writing the plan", "Opening the draft"]);
  });
  it("say how long it takes, and that it is still going after about 35 seconds", () => {
    expect(writeSteps(2).note).toBeNull();
    expect(writeSteps(10).note).toBe("About 20 seconds.");
    expect(writeSteps(40).note).toBe("Still writing. A longer plan can take up to a minute.");
  });
});

describe("the client page: three ways to a plan, in order", () => {
  const start = read("components/coach/PlanStart.tsx");
  it("Describe it, Use one of my programs, Import a file, in that order", () => {
    const at = (s: string) => start.indexOf(`title: "${s}"`);
    expect(at("Describe it")).toBeGreaterThan(-1);
    expect(at("Describe it")).toBeLessThan(at("Use one of my programs"));
    expect(at("Use one of my programs")).toBeLessThan(at("Import a file"));
    expect(start).toContain("<SheetPlanUpload");
    expect(start).toContain("<AssignFromLibrary");
  });
  it("Describe it is open to begin with for a client with no plan; the old rule-generator form is gone", () => {
    expect(start).toContain('initialDoor ?? (openDescribe ? "atlas" : null)');
    const d = read("app/(dashboard)/clients/[id]/ClientDetail.tsx");
    expect(d).toContain("openDescribe");
    expect(d).toContain("{!noPlanNoSessions && <PlanStart");
    expect(d).toContain("<PlanStart");
    expect(d).not.toContain("<SheetPlanUpload");
    expect(() => read("components/coach/CoachPlanForm.tsx")).toThrow();
  });
  it("a draft that already exists is pointed to, not silently doubled", () => {
    const n = read("components/coach/DraftNotice.tsx");
    expect(n).toContain("You have a draft to review");
    expect(n).toContain("drafts to review");
    expect(n).not.toContain("bg-dusk-button"); // not a second primary beside Log session
    expect(read("app/(dashboard)/clients/[id]/ClientDetail.tsx")).toContain("<DraftNotice");
    expect(read("app/(dashboard)/clients/[id]/ClientDetail.tsx")).toContain('a.status === "PAUSED"');
    expect(read("components/coach/DescribeIt.tsx")).toContain("Write another draft");
  });
  it("?tab=build still opens Describe it", () => expect(initialDoor("build")).toBe("atlas"));
  it("the page starts the box from the goal and the latest intake note, on the server", () => {
    const p = read("app/(dashboard)/clients/[id]/(overview)/page.tsx");
    expect(p).toContain("draftPromptFor({ id: params.id, workspaceId })");
    expect(p).toContain("draftPrompt={draftPrompt}");
  });
});

describe("Describe it", () => {
  const d = read("components/coach/DescribeIt.tsx");
  it("sends the words to writeDraftPlan and opens the draft; the words stay on a failure", () => {
    expect(d).toContain("writeDraftPlan({ clientId, prompt: text.trim() })");
    expect(d).toContain("router.push(`/clients/${clientId}/programs/${res.assignmentId}`)");
    expect(d).toContain("setError({ message: res.error, cap: res.code === \"ai_cap\" })");
    expect(d).not.toMatch(/setText\(""\)/);
  });
  it("shows the server's error as written, and for the cap says the other two ways still work", () => {
    expect(d).toContain("<p>{error.message}</p>");
    expect(d).toContain("You can still use one of your programs.");
    expect(d).not.toContain("import a file");
  });
  it("is off for a demo or guest coach", () => {
    expect(d).toContain("Not available in the demo.");
    expect(d).toContain("disabled={!canWrite}");
  });
});

describe("the draft's page", () => {
  const t = read("components/coach/DraftTools.tsx");
  it("Regenerate keeps the old draft until the new one is written, then replaces the address; a failure changes nothing", () => {
    expect(t).toContain("regenerateDraftPlan({ clientId, assignmentId");
    expect(t).toContain("router.replace(`/clients/${clientId}/programs/${res.assignmentId}`)");
    expect(t).toContain("The current draft stays until the new one is written.");
    expect(t).toContain("readOnly={pending}");
  });
  it("Save to My programs is one tap, then Saved and disabled (a second tap would make a copy)", () => {
    expect(t).toContain("saveDraftToLibrary({ clientId, assignmentId })");
    expect(t).toContain("disabled={saving || saved}");
    expect(t).toContain("setSaved(false)"); // a new draft (after Regenerate) can be saved again
    expect(read("app/(dashboard)/clients/[id]/programs/[assignmentId]/page.tsx")).toContain("<DraftTools key={plan.id}");
    expect(t).toContain("Saved");
  });
  it("sits under Assign on a draft, with the words the draft was written from", () => {
    const p = read("app/(dashboard)/clients/[id]/programs/[assignmentId]/page.tsx");
    expect(p).toContain("<DraftTools");
    expect(p).toContain('prompt={plan.goalText ?? ""}');
  });
});

describe("intake: Write one for me", () => {
  const f = read("app/(dashboard)/intake/IntakeForm.tsx");
  it("builds the editable words from the goal and the notes, and the button says Save and write plan", () => {
    expect(f).toContain("intakePrompt(goalLabel, notes)");
    expect(f).toContain("Save and write plan");
    expect(f).toContain("Write one for me");
    expect(intakePrompt("Weight loss", "Bad left knee.")).toBe("Weight loss. Bad left knee.");
  });
  it("saves the intake first, then writes the draft and opens it; a failed write keeps the client and lands on their Plan tab", () => {
    expect(f.indexOf("saveIntake(")).toBeLessThan(f.indexOf("writeDraftPlan("));
    expect(f).toContain("/clients/${res.clientId}/programs/${draft.assignmentId}");
    expect(f).toContain("/clients/${res.clientId}?tab=build");
  });
  it("the program dropdown now opens a draft, and says so", () => {
    expect(f).toContain("It opens as a draft for you to review. Nothing is assigned, and nothing reaches them, until you assign it.");
  });
});
