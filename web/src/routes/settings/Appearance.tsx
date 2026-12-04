// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Monitor, Moon, Sun, type LucideIcon } from "lucide-react";
import { useId, useState } from "react";
import { api, call } from "../../api/client";
import { errorText } from "../../api/error-text";
import ConfirmTyped from "../../components/ConfirmTyped";
import { FormError } from "../../components/form";
import { usePreferences } from "../../attachments/downloadFiles";
import { setAutoRefresh, storedAutoRefresh } from "../../note/autoRefresh";
import { applyTheme, useStoredTheme, type Mode } from "../../theme/apply";
import { schemes, type Scheme } from "../../theme/schemes";
import { segmentClass } from "../NewKeyDialog";
import { Section } from "./Section";

export default function Appearance() {
  return (
    <>
      <ThemeSection />
      <ElsewhereSection />
      <DownloadsSection />
    </>
  );
}

const modes: readonly { mode: Mode; label: string; icon: LucideIcon }[] = [
  { mode: "system", label: "Follow system", icon: Monitor },
  { mode: "dark", label: "Dark", icon: Moon },
  { mode: "light", label: "Light", icon: Sun },
];

/** Kept in this browser only (spec §11.2: a phone and a desktop often want different ones); there is no account setting for it. */
function ThemeSection() {
  const id = useId();
  // Read from the store, not kept here: the palette may choose one while this window is open.
  const theme = useStoredTheme();
  // Which slot the grid edits while following the system; Dark and Light edit their own.
  const [slot, setSlot] = useState<"night" | "day">("night");
  const editing = theme.mode === "system" ? slot : theme.mode === "dark" ? "night" : "day";
  const gridLabel = theme.mode === "system" ? (slot === "night" ? "Theme at night" : "Theme by day") : theme.mode === "dark" ? "Dark themes" : "Light themes";

  return (
    <Section title="Theme">
      <p className="-mt-2 text-sm text-muted">Applies at once. Kept on this device only.</p>
      <div role="radiogroup" aria-label="Mode" className="flex rounded-[10px] border border-line bg-surface-2 p-0.5">
        {modes.map(({ mode, label, icon: Icon }) => (
          <label key={mode} className={`${segmentClass} gap-2`}>
            <input type="radio" name={`${id}-mode`} checked={theme.mode === mode} onChange={() => applyTheme({ ...theme, mode })} className="sr-only" />
            <Icon aria-hidden className="size-4 shrink-0" />
            {label}
          </label>
        ))}
      </div>
      {theme.mode === "system" && (
        <div role="radiogroup" aria-label="Which theme to choose" className="grid grid-cols-2 gap-3">
          <Slot name={`${id}-slot`} title="At night" scheme={theme.night} chosen={slot === "night"} onChoose={() => setSlot("night")} />
          <Slot name={`${id}-slot`} title="By day" scheme={theme.day} chosen={slot === "day"} onChoose={() => setSlot("day")} />
        </div>
      )}
      <div role="radiogroup" aria-label={gridLabel} className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {schemes
          .filter((s) => s.light === (editing === "day"))
          .map((scheme) => (
            <ThemeCard
              key={scheme.id}
              name={`${id}-theme`}
              scheme={scheme}
              chosen={theme[editing] === scheme.id}
              onChoose={() => applyTheme({ ...theme, [editing]: scheme.id })}
            />
          ))}
      </div>
    </Section>
  );
}

// Chosen is a ring on a raised ground (§0.4, §0.9), hover a background alone; focus keeps the accent outline as the segments do.
const choiceClass =
  "flex cursor-pointer rounded-[10px] border border-line p-2 text-sm text-text-body hover:bg-surface-2 has-checked:bg-raised has-checked:font-medium has-checked:text-text has-checked:ring-2 has-checked:ring-text has-focus-visible:outline-2 has-focus-visible:outline-accent";

function Slot({ name, title, scheme, chosen, onChoose }: { name: string; title: string; scheme: string; chosen: boolean; onChoose: () => void }) {
  const { tokens, name: themeName } = schemes.find((s) => s.id === scheme)!;
  return (
    <label className={`${choiceClass} min-h-11 items-center gap-3`}>
      <input type="radio" name={name} checked={chosen} onChange={onChoose} className="sr-only" />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="font-mono text-xs uppercase tracking-[0.08em] text-muted">{title}</span>
        <span className="truncate text-text">{themeName}</span>
      </span>
      {/* The theme's ground, surface and accent. */}
      <span aria-hidden className="flex h-6 w-14 shrink-0 overflow-hidden rounded border border-line" data-testid={`swatch-${scheme}`}>
        <span className="flex-1" style={{ background: tokens.bg }} />
        <span className="flex-1" style={{ background: tokens.surface2 }} />
        <span className="flex-1" style={{ background: tokens.accent }} />
      </span>
    </label>
  );
}

/** A small picture of the theme in its own colours, so the choice is visible before it is made. */
function ThemeCard({ name, scheme, chosen, onChoose }: { name: string; scheme: Scheme; chosen: boolean; onChoose: () => void }) {
  const { tokens } = scheme;
  return (
    <label className={`${choiceClass} flex-col gap-2`}>
      <input type="radio" name={name} checked={chosen} onChange={onChoose} className="sr-only" />
      <span aria-hidden data-testid={`preview-${scheme.id}`} className="flex h-16 overflow-hidden rounded-[6px] border border-line" style={{ background: tokens.bg }}>
        <span className="w-1/4" style={{ background: tokens.surface }} />
        <span className="flex flex-1 flex-col gap-1.5 p-2">
          <span className="h-1.5 w-3/4 rounded-full" style={{ background: tokens.text }} />
          <span className="h-1.5 w-1/2 rounded-full" style={{ background: tokens.muted }} />
          <span className="mt-auto h-2 w-1/3 rounded-full" style={{ background: tokens.accent }} />
        </span>
      </span>
      {scheme.name}
    </label>
  );
}

/** Kept in this browser only, like the theme: Write mode is never refreshed by itself, whatever is chosen here. */
function ElsewhereSection() {
  const id = useId();
  const [on, setOn] = useState(storedAutoRefresh);
  return (
    <Section title="Changes made elsewhere">
      <label className="flex min-h-11 cursor-pointer items-start gap-3 text-text">
        <input
          type="checkbox"
          checked={on}
          aria-describedby={`${id}-what`}
          onChange={(e) => {
            setOn(e.target.checked);
            setAutoRefresh(e.target.checked);
          }}
          className="mt-0.5 size-5 shrink-0 accent-accent"
        />
        Refresh Read mode automatically
      </label>
      <p id={`${id}-what`} className="text-sm text-text-body">
        When the note you are reading is changed by an agent, another tab or another device, it is shown at once, with what changed tinted. Off, a bar
        says so and you refresh when you are ready. Write mode never replaces your text by itself. Kept on this device only.
      </p>
    </Section>
  );
}

/**
 * Whether several files downloaded at once (the gallery's ZIP) need the password, as an export does. On by default;
 * turning it off takes the password (a stolen session alone can't), turning it back on none. One file never needs it.
 */
function DownloadsSection() {
  const id = useId();
  const queryClient = useQueryClient();
  const preferences = usePreferences();
  const [asking, setAsking] = useState(false);
  // Read through the closure, not passed as the mutation's variables, which the mutation cache would keep.
  const [password, setPassword] = useState("");
  const set = useMutation({
    mutationFn: (ask: boolean) =>
      call(api.PUT("/api/account/preferences", { body: ask ? { askPasswordForDownloads: true } : { askPasswordForDownloads: false, password } })),
    onSuccess: (view) => {
      queryClient.setQueryData(["preferences"], view);
      setPassword("");
      setAsking(false);
    },
  });
  const on = preferences.data?.askPasswordForDownloads ?? true;
  const close = () => {
    set.reset();
    setPassword("");
    setAsking(false);
  };

  return (
    <Section title="Downloads">
      <label className="flex min-h-11 cursor-pointer items-start gap-3 text-text">
        <input
          type="checkbox"
          checked={on}
          disabled={!preferences.data || set.isPending}
          aria-describedby={`${id}-what`}
          onChange={(e) => (e.target.checked ? set.mutate(true) : setAsking(true))}
          className="mt-0.5 size-5 shrink-0 accent-accent"
        />
        Ask for my password when downloading several files
      </label>
      <p id={`${id}-what`} className="text-sm text-text-body">
        Several images or PDFs from the gallery come as one ZIP, outside Kumbu²'s encryption. A single file never asks.
      </p>
      {preferences.isError && <FormError>{errorText(preferences.error)}</FormError>}
      {set.isError && !asking && <FormError>{errorText(set.error)}</FormError>}
      {asking && (
        <ConfirmTyped
          title="Download several files without the password?"
          text="Anyone with this session could then take many files at once. Your password confirms it."
          action="Turn off"
          pending={set.isPending}
          error={set.isError ? errorText(set.error) : null}
          password={password}
          onPasswordChange={setPassword}
          onConfirm={() => set.mutate(false)}
          onClose={close}
        />
      )}
    </Section>
  );
}
