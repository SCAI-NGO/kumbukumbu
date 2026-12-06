// SPDX-License-Identifier: AGPL-3.0-or-later
import { Check } from "lucide-react";
import { useEffect, useId, useMemo, useState, type KeyboardEvent } from "react";
import { errorText } from "../api/error-text";
import { FormError, inputClass, labelClass } from "../components/form";
import { Section } from "../routes/settings/Section";
import { dayShade } from "./dayLevels";
import { browserZone, defaultDays, knownZones, useCalendarPreferences, useSetDays, useSetZone, utcOffset, type DayLevel } from "./preferences";

const shown = 8;

const WEEKDAYS: [string, string][] = [
  ["Monday", "Mon"],
  ["Tuesday", "Tue"],
  ["Wednesday", "Wed"],
  ["Thursday", "Thu"],
  ["Friday", "Fri"],
  ["Saturday", "Sat"],
  ["Sunday", "Sun"],
];
const LEVELS: [DayLevel, string][] = [
  ["workday", "Workday"],
  ["lighter", "Lighter day"],
  ["off", "Day off"],
];
const word = Object.fromEntries(LEVELS) as Record<DayLevel, string>;
/** A click moves a day on: Workday → Lighter day → Day off → Workday. */
const next: Record<DayLevel, DayLevel> = { workday: "lighter", lighter: "off", off: "workday" };
/**
 * A tile and its swatch take the calendar's shade, and the page's colour only on a workday: with both classes on one
 * element the stylesheet's order decides, and there bg-bg comes after the shade (found in 0.9.0-pre.1).
 */
const tileShade: Record<DayLevel, string> = { ...dayShade, workday: "bg-bg" };

const w: DayLevel = "workday";
const PRESETS: [string, DayLevel[]][] = [
  ["Mon–Fri", [w, w, w, w, w, "off", "off"]],
  ["Mon–Sat", [w, w, w, w, w, w, "off"]],
  ["Short Friday", [w, w, w, w, "lighter", "off", "off"]],
];

// Chosen is raised and neutral (UX package spec §0.9).
const chipClass = (on: boolean) =>
  `min-h-11 rounded-full border border-line px-4 text-sm focus-visible:outline-2 focus-visible:outline-accent ${
    on ? "bg-raised font-medium text-text" : "text-text-body hover:bg-surface-2"
  }`;
const linkButtonClass = "min-h-11 text-sm text-accent-text underline underline-offset-[3px] focus-visible:outline-2 focus-visible:outline-accent";

/** "new york" finds America/New_York: case and underscores don't matter. */
const plain = (text: string) => text.toLowerCase().replace(/_/g, " ");

/**
 * Settings › Calendar (UX package spec §11.7): the zone the calendar's times are in, searched from the browser's list
 * where it has one, and the person's week. Every choice is saved as it is made; the tick in the title's line says so.
 */
export default function CalendarSection() {
  const [saved, setSaved] = useState(false);
  return (
    <Section
      title="Calendar"
      aside={
        saved && (
          <p role="status" className="ml-auto flex items-center gap-1 text-sm text-muted">
            <Check aria-hidden="true" className="size-4 text-success" />
            Saved
          </p>
        )
      }
    >
      <div className="flex flex-col gap-6">
        <ZoneField onChange={() => setSaved(false)} onSaved={() => setSaved(true)} />
        <YourWeek onChange={() => setSaved(false)} onSaved={() => setSaved(true)} />
      </div>
    </Section>
  );
}

type Saving = { onChange(): void; onSaved(): void };

/**
 * The zone as a combobox: typing lists the matching zones, a choice (a click, or ↑↓ and Enter) is saved at once. Enter
 * on what was typed sends it as it is, so the server's sentence says why a name isn't a zone. Without the browser's list,
 * a plain field saved on Enter or on leaving it.
 */
function ZoneField({ onChange, onSaved }: Saving) {
  const id = useId();
  const preferences = useCalendarPreferences();
  const set = useSetZone();
  const zones = useMemo(knownZones, []);
  const stored = preferences.data?.zone ?? null;
  const device = browserZone();
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);

  useEffect(() => {
    if (preferences.data) setText(preferences.data.zone ?? browserZone() ?? "");
  }, [preferences.data]);

  const query = plain(text.trim());
  const matches = zones && query && !zones.includes(text.trim()) ? zones.filter((z) => plain(z).includes(query)).slice(0, shown) : [];
  const expanded = open && matches.length > 0;
  const listId = `${id}-zones`;
  const optionId = (i: number) => `${id}-zone-${i}`;

  const save = (zone: string) => {
    if (!zone || zone === stored) return;
    onChange();
    set.mutate(zone, { onSuccess: onSaved });
  };
  const choose = (zone: string) => {
    setText(zone);
    setOpen(false);
    setActive(-1);
    save(zone);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (matches.length === 0) return;
      e.preventDefault();
      setOpen(true);
      setActive((i) => (e.key === "ArrowDown" ? Math.min(i + 1, matches.length - 1) : Math.max(i - 1, 0)));
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (expanded && active >= 0) choose(matches[active]);
      else save(text.trim());
    } else if (e.key === "Escape" && expanded) {
      // The list closes; the Settings window stays.
      e.stopPropagation();
      setOpen(false);
      setActive(-1);
    }
  };

  const offset = stored ? utcOffset(stored) : null;
  const hintId = `${id}-hint`;

  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={`${id}-zone`} className={labelClass}>
        Your time zone
      </label>
      <div className="relative">
        <input
          id={`${id}-zone`}
          type="text"
          {...(zones && {
            role: "combobox",
            "aria-autocomplete": "list" as const,
            "aria-expanded": expanded,
            "aria-controls": listId,
            "aria-activedescendant": expanded && active >= 0 ? optionId(active) : undefined,
          })}
          aria-describedby={offset ? hintId : undefined}
          value={text}
          disabled={!preferences.data}
          autoComplete="off"
          spellCheck={false}
          onChange={(e) => {
            setText(e.target.value);
            setOpen(true);
            setActive(-1);
            set.reset();
          }}
          onKeyDown={onKeyDown}
          onBlur={() => {
            setOpen(false);
            const typed = text.trim();
            if (!zones || zones.includes(typed)) save(typed);
          }}
          className={inputClass}
        />
        {zones && (
          <ul
            id={listId}
            role="listbox"
            aria-label="Time zones"
            hidden={!expanded}
            className="absolute inset-x-0 top-full z-10 mt-1 flex flex-col overflow-hidden rounded-[10px] border border-line bg-surface-2 py-1 shadow-lg"
          >
            {expanded &&
              matches.map((z, i) => (
                <li
                  key={z}
                  id={optionId(i)}
                  role="option"
                  aria-selected={i === active}
                  // Keeps the focus in the field, so leaving it doesn't close the list before the click lands.
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => choose(z)}
                  className={`flex min-h-11 cursor-pointer items-center px-3 text-text ${i === active ? "bg-raised" : "hover:bg-surface"}`}
                >
                  {z}
                </li>
              ))}
          </ul>
        )}
      </div>
      {offset && (
        <div className="flex flex-wrap items-center gap-x-2 text-sm text-muted">
          <p id={hintId}>{stored === device ? `${offset} · matches this device` : `${offset} · This device is on ${device}.`}</p>
          {stored !== device && device && (
            <button type="button" onClick={() => choose(device)} disabled={set.isPending} className={linkButtonClass}>
              Use it
            </button>
          )}
        </div>
      )}
      {preferences.isError && <FormError>{errorText(preferences.error)}</FormError>}
      {set.isError && <FormError>{errorText(set.error)}</FormError>}
    </div>
  );
}

/**
 * The week as one strip of seven tiles, shaded as the calendar shades them; a click moves a day on and is saved at once.
 * Until the first click, the browser's weekend is shown and nothing stored.
 */
function YourWeek({ onChange, onSaved }: Saving) {
  const id = useId();
  const preferences = useCalendarPreferences();
  const set = useSetDays();
  const stored = preferences.data?.days;
  // While a write is on its way, the strip shows what it sends: the next click builds on that, not on the stored week.
  const week = (set.isPending ? set.variables : undefined) ?? stored ?? defaultDays();
  const send = (days: DayLevel[] | null) => {
    onChange();
    set.mutate(days, { onSuccess: onSaved });
  };
  const same = (days: DayLevel[]) => days.every((l, i) => week[i] === l);

  return (
    <div role="group" aria-labelledby={`${id}-week`} className="flex flex-col gap-3">
      <h3 id={`${id}-week`} className={labelClass}>
        Your week
      </h3>
      <p className="text-text-body">Click a day to change it. Days off are shaded in your calendar, lighter days lightly.</p>
      <div className="grid grid-cols-7 gap-1">
        {WEEKDAYS.map(([name, short], i) => (
          <button
            key={name}
            type="button"
            aria-label={`${name}: ${word[week[i]]}. Click to change.`}
            disabled={!preferences.data}
            onClick={() => send(week.map((l, j) => (j === i ? next[l] : l)))}
            className={`flex min-h-16 min-w-0 flex-col items-center justify-center gap-0.5 rounded-[10px] border border-line px-1 text-text disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-accent ${tileShade[week[i]]}`}
          >
            <span className="text-sm font-medium">{short}</span>
            <span aria-hidden="true" className="hidden text-[0.6875rem] text-muted sm:block">
              {word[week[i]]}
            </span>
          </button>
        ))}
      </div>
      <ul aria-label="Legend" className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-text-body">
        {LEVELS.map(([level, label]) => (
          <li key={level} className="flex items-center gap-1.5">
            <span aria-hidden="true" className={`size-4 rounded-[4px] border border-line ${tileShade[level]}`} />
            {label}
          </li>
        ))}
      </ul>
      <div role="group" aria-label="Presets" className="flex flex-wrap gap-2">
        {PRESETS.map(([label, days]) => (
          <button key={label} type="button" aria-pressed={same(days)} disabled={!preferences.data} onClick={() => send(days)} className={chipClass(same(days))}>
            {label}
          </button>
        ))}
      </div>
      {stored && (
        <div>
          <button type="button" onClick={() => send(null)} disabled={set.isPending} className={linkButtonClass}>
            Use my browser's weekend
          </button>
        </div>
      )}
      {set.isError && <FormError>{errorText(set.error)}</FormError>}
    </div>
  );
}
