"use client";

import { useEffect, useId, useState } from "react";
import { Check } from "lucide-react";
import { DurationStepper } from "@/components/athlete/DurationStepper";
import { UnsavedDot } from "@/components/logger/set-marks";
import type { BareUnit } from "@/lib/sessions/duration";
import { cn } from "@/lib/utils";
import { formatDistance, lastValues, levelNumber, parseDistance, parseLevel, type CardioInfo, type CardioLast, type CardioSetValues, type DistUnit } from "@/lib/athlete/cardio-fields";

// Text is 16px (fields, the tick) and 14px (labels, units, the "Last time" line), boldness 400 and 600.
const box = "flex h-12 min-w-0 flex-1 items-center rounded-xl border border-line-strong bg-dusk-raised focus-within:border-signal";
const inputCls = "tnum h-full min-w-0 flex-1 bg-transparent px-3 text-[16px] text-ink outline-none placeholder:text-ink-mute";

/** One cardio set: time (the one thing a tick needs), then distance and, on a machine, level or incline. It has no load field. */
export function CardioSetRow({
  setNumber,
  cardio,
  value,
  done,
  onChange,
  onToggleDone,
  unit,
  onUnitChange,
  showLevel = false,
  bare = "min",
  settled = () => true,
  unsaved = false,
  className,
}: {
  setNumber: number;
  cardio: CardioInfo;
  value: CardioSetValues;
  done: boolean;
  /** One field changed; the rest of the set is as it was. */
  onChange: (patch: Partial<CardioSetValues>) => void;
  onToggleDone: () => void;
  /** The distance unit. "m" (a rower, a ski erg) has no switch; "mi" and "km" switch with a tap. */
  unit: DistUnit;
  onUnitChange?: (unit: DistUnit) => void;
  /** Hidden by default: the level field is drawn only when this is true (W1 turns it on once the level column exists). */
  showLevel?: boolean;
  /** What a bare number typed into the time means: minutes (steady cardio, the default) or seconds (intervals). */
  bare?: BareUnit;
  /** False just after cards fold, open or move: a − or + tapped then was meant for what was there. */
  settled?: () => boolean;
  /** The set's save failed or is waiting for a connection: the logger's small amber dot on the tick. */
  unsaved?: boolean;
  className?: string;
}) {
  const level = showLevel && cardio.machine && cardio.levelLabel ? cardio.levelLabel : null;
  const canTick = value.seconds != null && value.seconds > 0;
  return (
    <div className={className}>
      <div className="flex items-center gap-1.5">
        <span className={cn("tnum w-4 shrink-0 text-center text-[16px] font-semibold", done ? "text-signal" : "text-ink-mute")}>{setNumber}</span>
        <DurationStepper value={value.seconds} bare={bare} label={`Set ${setNumber} time`} dim={done} settled={settled} showButtons onArm={() => {}} onChange={(seconds) => onChange({ seconds })} />
        <button
          type="button"
          onClick={onToggleDone}
          disabled={!canTick && !done}
          aria-pressed={done}
          aria-label={done ? `Set ${setNumber} done, tap to undo` : canTick ? `Mark set ${setNumber} done` : `Set ${setNumber}: enter a time to mark it done`}
          className={cn(
            "press relative flex h-[52px] w-[52px] shrink-0 items-center justify-center rounded-2xl border disabled:opacity-40",
            done ? "border-signal bg-signal text-bone" : "border-line bg-paper text-ink-mute"
          )}
        >
          <Check className="h-6 w-6" strokeWidth={3} />
          <UnsavedDot show={unsaved} />
        </button>
      </div>
      <div className="ml-[22px] mt-2 flex gap-2">
        <DistanceField setNumber={setNumber} metres={value.distanceM} unit={unit} onUnitChange={onUnitChange} onChange={(distanceM) => onChange({ distanceM })} />
        {level && <LevelField setNumber={setNumber} label={level} value={value.level} onChange={(l) => onChange({ level: l })} />}
      </div>
    </div>
  );
}

/** Distance as typed, in the unit shown; the value kept is metres. */
function DistanceField({ setNumber, metres, unit, onUnitChange, onChange }: { setNumber: number; metres: number | null; unit: DistUnit; onUnitChange?: (u: DistUnit) => void; onChange: (metres: number | null) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  // A change from outside (or a unit switch) shows the new number.
  useEffect(() => setDraft(null), [metres, unit]);
  const name = unit === "mi" ? "miles" : unit === "km" ? "kilometres" : "metres";
  const switchable = unit !== "m" && onUnitChange;
  return (
    <div className={box}>
      <input
        type="text"
        inputMode="decimal"
        autoComplete="off"
        enterKeyHint="done"
        value={draft ?? formatDistance(metres, unit)}
        placeholder="Distance"
        aria-label={`Set ${setNumber} distance in ${name}`}
        onChange={(e) => {
          setDraft(e.target.value);
          if (e.target.value.trim() === "") onChange(null);
          else {
            const m = parseDistance(e.target.value, unit);
            if (m != null) onChange(m);
          }
        }}
        onBlur={() => setDraft(null)}
        onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
        className={inputCls}
      />
      {switchable ? (
        <button type="button" onClick={() => onUnitChange(unit === "mi" ? "km" : "mi")} aria-label={`Distance is in ${name}. Tap to switch to ${unit === "mi" ? "kilometres" : "miles"}`} className="press flex h-full min-w-11 shrink-0 items-center justify-center rounded-r-xl px-2 text-[14px] font-semibold text-ink-soft">
          {unit}
        </button>
      ) : (
        <span className="flex h-full min-w-11 shrink-0 items-center justify-center px-2 text-[14px] font-semibold text-ink-mute">{unit}</span>
      )}
    </div>
  );
}

/** Level or incline: a number, one decimal. */
function LevelField({ setNumber, label, value, onChange }: { setNumber: number; label: string; value: number | null; onChange: (v: number | null) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  useEffect(() => setDraft(null), [value]);
  return (
    <div className={box}>
      <input
        type="text"
        inputMode="decimal"
        autoComplete="off"
        enterKeyHint="done"
        value={draft ?? levelNumber(value)}
        placeholder={label}
        aria-label={`Set ${setNumber} ${label.toLowerCase()}`}
        onChange={(e) => {
          setDraft(e.target.value);
          if (e.target.value.trim() === "") onChange(null);
          else {
            const v = parseLevel(e.target.value);
            if (v != null) onChange(v);
          }
        }}
        onBlur={() => setDraft(null)}
        onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
        className={inputCls}
      />
      {/* The label stays beside the number once one is typed ("8  Level"), as the distance keeps its unit. */}
      {value != null && <span className="flex h-full shrink-0 items-center px-3 text-[14px] font-semibold text-ink-mute">{label}</span>}
    </div>
  );
}

/** One note per exercise per session, on any exercise (strength too). Folded to "Add a note" until there is one or it is opened. */
export function ExerciseNote({ value, onChange, onCommit, className }: { value: string; onChange: (v: string) => void; /** The field lost focus: save it. */ onCommit?: (v: string) => void; className?: string }) {
  // Open once tapped, or whenever there is a note (one put back after a reload arrives after the first render).
  const [opened, setOpen] = useState(false);
  const open = opened || value.trim() !== "";
  const id = useId();
  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className={cn("press flex min-h-11 items-center text-[14px] font-semibold text-ink-soft", className)}>
        Add a note
      </button>
    );
  }
  return (
    <div className={className}>
      <label htmlFor={id} className="block text-[14px] font-semibold text-ink-soft">Note</label>
      <textarea
        id={id}
        rows={2}
        maxLength={500}
        autoFocus={value.trim() === ""}
        value={value}
        placeholder="How it felt, what to change next time"
        onChange={(e) => onChange(e.target.value)}
        onFocus={() => setOpen(true)}
        onBlur={(e) => onCommit?.(e.target.value)}
        className="mt-1 block w-full min-w-0 resize-none rounded-xl border border-line-strong bg-dusk-raised px-3 py-2.5 text-[16px] leading-snug text-ink outline-none placeholder:text-ink-mute focus:border-signal"
      />
    </div>
  );
}

/** "Last time 20:00 · 3.1 mi · Level 8" and the note under it. Nothing when the last session had neither. */
export function LastTimeLine({ last, unit, levelLabel, className }: { last: CardioLast; unit: DistUnit; levelLabel: CardioInfo["levelLabel"]; className?: string }) {
  const values = lastValues(last, unit, levelLabel);
  const note = last?.note?.trim() ?? "";
  if (!values && !note) return null;
  return (
    <div className={cn("text-[14px] leading-snug text-ink-mute", className)}>
      {values && (
        <p className="tnum">
          Last time <span className="font-semibold text-ink-soft">{values}</span>
        </p>
      )}
      {note && <p className="mt-0.5 break-words text-ink-soft">&ldquo;{note}&rdquo;</p>}
    </div>
  );
}
