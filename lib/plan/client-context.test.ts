import { describe, expect, it } from "vitest";
import { CONTEXT_MAX, HISTORY_LINES, NOTE_MAX, PROMPT_MAX, clientContext, daysFromText, equipmentFromText, goalLabel, intakePrompt, scrubPersonal, type ClientFacts } from "./client-context";
import { outlineUserMessage } from "./custom-goal";
import { DEFAULT_PREFS } from "./generator";

const facts = (over: Partial<ClientFacts> = {}): ClientFacts => ({
  fullName: "Jordan Avery",
  primaryGoal: "weight_loss",
  athletePrefs: null,
  intakeNote: null,
  redFlags: [],
  history: [],
  ...over,
});

const lifts = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `Lift ${i + 1}`, sessions: 20 - i, last: { weight: 100 + i, reps: 8, distanceM: null } }));

describe("scrubPersonal", () => {
  it("takes out the client's names, emails and phone numbers", () => {
    const t = scrubPersonal("Jordan Avery (jordan.a@example.com, +1 (555) 201-3344) says Jordan's knee hurts; call 555 201 3344. AVERY trains 4x a week.", "Jordan Avery");
    expect(t).not.toMatch(/jordan|avery|example\.com|555/i);
    expect(t).toContain("the client's knee");
    expect(t).toContain("[email]");
    expect(t).toContain("[phone]");
    expect(t).toContain("4x a week");
  });

  it("keeps numbers that aren't phone numbers, and names inside other words", () => {
    expect(scrubPersonal("3x8-10, 2026-11-02, 185 lb", "Al Lee")).toBe("3x8-10, 2026-11-02, 185 lb");
    expect(scrubPersonal("Leeds, ALready, Al", "Al Lee")).toBe("Leeds, ALready, the client");
  });
});

describe("daysFromText / equipmentFromText", () => {
  it.each([
    ["4 days a week, fat loss, bad left knee", 4],
    ["train three times per week", 3],
    ["5x/week", 5],
    ["a 2-day split", 2],
    ["six sessions a week", 6],
    ["lose 10 lb", null],
    ["", null],
  ])("%s → %s", (t, d) => expect(daysFromText(t)).toBe(d));

  it("reads home and no-equipment training", () => {
    expect(equipmentFromText("trains at home with dumbbells")).toBe("dumbbells");
    expect(equipmentFromText("no equipment, travels a lot")).toBe("bodyweight");
    expect(equipmentFromText("4 days a week")).toBeNull();
  });
});

describe("clientContext", () => {
  it("days: the prompt, else the intake note, else their own plan's setting, else 3", () => {
    expect(clientContext("4 days a week", facts({ intakeNote: "can do 2 days a week" })).daysPerWeek).toBe(4);
    expect(clientContext("fat loss", facts({ intakeNote: "can do 2 days a week" })).daysPerWeek).toBe(2);
    expect(clientContext("fat loss", facts({ athletePrefs: { daysPerWeek: 5 } })).daysPerWeek).toBe(5);
    expect(clientContext("fat loss", facts()).daysPerWeek).toBe(3);
  });

  it("equipment: the words, else their own setting, else a full gym", () => {
    expect(clientContext("fat loss", facts()).equipment).toBe("gym");
    expect(clientContext("fat loss", facts({ athletePrefs: { equipment: "dumbbells" } })).equipment).toBe("dumbbells");
    expect(clientContext("fat loss, no equipment", facts({ athletePrefs: { equipment: "gym" } })).equipment).toBe("bodyweight");
  });

  it("sends the goal, intake injuries and red flags, the note and the history; never the name, email or phone", () => {
    const { text } = clientContext("fat loss", facts({
      intakeNote: "Jordan hurt her left knee skiing (meniscus). Email jordan@example.com or 07700 900123. Avery prefers mornings.",
      redFlags: ["Jordan: high blood pressure, on medication"],
      history: lifts(3),
    }));
    expect(text).toContain("Goal: Weight loss");
    expect(text).toContain("Things to work around (from intake): knee pain; the client: high blood pressure, on medication");
    expect(text).toContain("Coach's intake note: \"the client hurt her left knee skiing (meniscus).");
    expect(text).toContain("- Lift 1: 20 sessions, last 100 lb x 8");
    expect(text).not.toMatch(/jordan|avery|example\.com|07700|900123/i);
  });

  it("at most 12 history lines, and the whole block within 3,000 characters", () => {
    const { text } = clientContext("fat loss", facts({ history: lifts(30) }));
    expect(text.split("\n").filter((l) => l.startsWith("- Lift"))).toHaveLength(HISTORY_LINES);
    const long = clientContext("fat loss", facts({ intakeNote: "word ".repeat(2000), redFlags: Array(10).fill("x".repeat(300)), history: lifts(30).map((l) => ({ ...l, name: "A very long exercise name ".repeat(4) })) }));
    expect(long.text.length).toBeLessThanOrEqual(CONTEXT_MAX);
    expect(long.text).toContain("Coach's intake note");
    expect(long.text.match(/Coach's intake note: "(.*)"/)![1].length).toBeLessThanOrEqual(NOTE_MAX);
  });

  it("doesn't repeat the note when the prompt already holds it (intake's Write one for me)", () => {
    const note = "Wants to lose 8 kg before June. Bad left knee, no jumping. 4 days a week.";
    const prompt = intakePrompt("Weight loss", note);
    const { text } = clientContext(prompt, facts({ intakeNote: note }));
    expect(text).not.toContain("Coach's intake note");
    // The knee is in the prompt itself, so outlineUserMessage sends it; not twice.
    expect(text).not.toContain("knee pain");
    expect(clientContext("something else", facts({ intakeNote: note })).text).toContain("Coach's intake note");
  });

  it("says when there's no history", () => {
    expect(clientContext("fat loss", facts()).text).toContain("No training history logged yet.");
  });

  it("is sent after the settings, with the coach's words", () => {
    const ctx = clientContext("4 days a week", facts());
    const m = outlineUserMessage({ ...DEFAULT_PREFS, daysPerWeek: ctx.daysPerWeek, goalText: "4 days a week" }, ctx.text);
    expect(m.startsWith('What their coach typed: "4 days a week"')).toBe(true);
    expect(m).toContain("Days per week setting: 4");
    expect(m.endsWith(ctx.text)).toBe(true);
    // The athlete's message is unchanged.
    expect(outlineUserMessage({ ...DEFAULT_PREFS, goalText: "x" })).toBe(outlineUserMessage({ ...DEFAULT_PREFS, goalText: "x" }, undefined));
    expect(outlineUserMessage({ ...DEFAULT_PREFS, goalText: "x" }).startsWith('What they typed: "x"')).toBe(true);
  });
});

describe("intakePrompt", () => {
  it("is the goal, then the notes", () => {
    expect(intakePrompt("Weight loss", "4 days a week, bad left knee")).toBe("Weight loss. 4 days a week, bad left knee");
    expect(intakePrompt(null, "  4 days a week ")).toBe("4 days a week");
    expect(intakePrompt("Muscle gain", "")).toBe("Muscle gain.");
    expect(intakePrompt(null, null)).toBe("");
  });

  it("fits the prompt box, ending at a whole sentence", () => {
    const p = intakePrompt("Strength", "Sentence here. ".repeat(300));
    expect(p.length).toBeLessThanOrEqual(PROMPT_MAX);
    expect(p.endsWith(".")).toBe(true);
  });

  it("labels the client's goal code", () => {
    expect(goalLabel("weight_loss")).toBe("Weight loss");
    expect(goalLabel("hypertrophy")).toBe("Muscle gain");
    expect(goalLabel("something_new")).toBe("Something new");
    expect(goalLabel(null)).toBeNull();
  });
});
