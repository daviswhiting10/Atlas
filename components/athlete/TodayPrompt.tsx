"use client";

import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { WorkoutPromptBox } from "@/components/athlete/WorkoutPromptBox";
import { logParsedWorkout } from "@/lib/actions/prompt-log";
import { parseWorkoutPrompt } from "@/lib/workout-prompt/client";
import { HANDOFF_URL, saveForEdit } from "@/lib/workout-prompt/handoff";

const dayOf = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** The prompt box on Today, wired: the route to parse, the action to save, QuickLog to edit. Not shown in the demo. */
export function TodayPrompt({ className }: { className?: string }) {
  const router = useRouter();
  return (
    <WorkoutPromptBox
      className={className}
      parse={parseWorkoutPrompt}
      onStart={async (workout) => {
        const res = await logParsedWorkout(workout, dayOf(new Date()));
        if (!res.ok) throw new Error(res.error);
        toast.success(`${workout.title} logged`);
        router.refresh();
      }}
      onEdit={(workout) => {
        try {
          saveForEdit(workout, window.sessionStorage);
        } catch {
          /* storage blocked: QuickLog opens empty and they add it by hand */
        }
        router.push(HANDOFF_URL);
      }}
    />
  );
}
