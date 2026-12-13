// SPDX-License-Identifier: AGPL-3.0-or-later
import { Monitor, Moon, Sun, type LucideIcon } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { secondaryButtonClass } from "../../components/form";
import { flags } from "../../i18n/flags";
import { applyLanguage, browserLanguage, languages, useStoredLanguage } from "../../i18n/i18n";
import { applyTheme, useStoredTheme, type Mode } from "../../theme/apply";
import { schemes, type Scheme } from "../../theme/schemes";
import { applyTextSize, defaultTextSize, readerSizes, useStoredTextSize, writeSizes, zooms } from "../../theme/textSize";
import { segmentClass } from "../accessForm";
import { Section } from "./Section";

/**
 * How Kumbu² looks on this device (UX package spec §11.2, i18n and text size design §3): its language, theme and text
 * size. Changes made elsewhere are Editor's, downloads Account › Privacy's.
 */
export default function Appearance() {
  return (
    <>
      <LanguageSection />
      <ThemeSection />
      <TextSizeSection />
    </>
  );
}

/**
 * The person's on every device, with its copy in this browser so it applies before sign-in (settings/account.ts): the
 * language of the browser is the default (design §2). Each language beside its flag, so a language to try is found at a
 * glance (ADR 0150).
 */
function LanguageSection() {
  const { t } = useTranslation();
  const id = useId();
  const choice = useStoredLanguage();
  const following = languages.find((l) => l.code === browserLanguage())!.name;
  return (
    <Section title={t("appearance.language.title")}>
      <div className="flex flex-col gap-1.5">
        <span id={`${id}-label`} className="text-text">
          {t("appearance.language.label")}
        </span>
        <div role="radiogroup" aria-labelledby={`${id}-label`} className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          <label className={`${choiceClass} col-span-2 min-h-11 items-center gap-2.5 sm:col-span-3`}>
            <input type="radio" name={id} checked={choice === "system"} onChange={() => void applyLanguage("system")} className="sr-only" />
            <Monitor aria-hidden className="size-4 shrink-0 text-muted" />
            {t("appearance.language.browser", { language: following })}
          </label>
          {languages.map((l) => (
            <label key={l.code} className={`${choiceClass} min-h-11 min-w-0 items-center gap-2.5`}>
              <input type="radio" name={id} checked={choice === l.code} onChange={() => void applyLanguage(l.code)} className="sr-only" />
              <img src={flags[l.code]} alt="" width={20} height={15} className="h-[15px] w-5 shrink-0 rounded-[2px] object-cover ring-1 ring-line" />
              <span lang={l.code} className="min-w-0 leading-tight break-keep">
                {l.name}
              </span>
            </label>
          ))}
        </div>
      </div>
      <p className="text-sm text-muted">{t("appearance.language.notes")}</p>
    </Section>
  );
}

const modes: readonly { mode: Mode; label: "followSystem" | "dark" | "light"; icon: LucideIcon }[] = [
  { mode: "system", label: "followSystem", icon: Monitor },
  { mode: "dark", label: "dark", icon: Moon },
  { mode: "light", label: "light", icon: Sun },
];

/** Kept in this browser only (spec §11.2: a phone and a desktop often want different ones); there is no account setting for it. */
function ThemeSection() {
  const { t } = useTranslation();
  const id = useId();
  // Read from the store, not kept here: the palette may choose one while this window is open.
  const theme = useStoredTheme();
  // Which slot the grid edits while following the system; Dark and Light edit their own.
  const [slot, setSlot] = useState<"night" | "day">("night");
  const editing = theme.mode === "system" ? slot : theme.mode === "dark" ? "night" : "day";
  const gridLabel = t(
    theme.mode === "system" ? (slot === "night" ? "appearance.theme.atNightGrid" : "appearance.theme.byDayGrid") : theme.mode === "dark" ? "appearance.theme.darkGrid" : "appearance.theme.lightGrid",
  );

  return (
    <Section title={t("appearance.theme.title")}>
      <p className="-mt-2 text-sm text-muted">{t("appearance.thisDevice")}</p>
      <div role="radiogroup" aria-label={t("appearance.theme.mode")} className="flex rounded-[10px] border border-line bg-surface-2 p-0.5">
        {modes.map(({ mode, label, icon: Icon }) => (
          <label key={mode} className={`${segmentClass} gap-2`}>
            <input type="radio" name={`${id}-mode`} checked={theme.mode === mode} onChange={() => applyTheme({ ...theme, mode })} className="sr-only" />
            <Icon aria-hidden className="size-4 shrink-0" />
            {t(`appearance.theme.${label}`)}
          </label>
        ))}
      </div>
      {theme.mode === "system" && (
        <div role="radiogroup" aria-label={t("appearance.theme.whichSlot")} className="grid grid-cols-2 gap-3">
          <Slot name={`${id}-slot`} title={t("appearance.theme.atNight")} scheme={theme.night} chosen={slot === "night"} onChoose={() => setSlot("night")} />
          <Slot name={`${id}-slot`} title={t("appearance.theme.byDay")} scheme={theme.day} chosen={slot === "day"} onChoose={() => setSlot("day")} />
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

const percent = (zoom: number) => Math.round(zoom * 100);

/** The interface's zoom and the text of Read and Write mode, each shown as it changes (design §4). */
function TextSizeSection() {
  const { t } = useTranslation();
  const id = useId();
  const size = useStoredTextSize();
  const changed = size.zoom !== defaultTextSize.zoom || size.reader !== defaultTextSize.reader || size.write !== defaultTextSize.write;
  return (
    <Section title={t("appearance.textSize.title")}>
      <p className="-mt-2 text-sm text-muted">{t("appearance.thisDevice")}</p>
      <Slider
        id={`${id}-zoom`}
        label={t("appearance.textSize.zoom")}
        value={zooms.indexOf(size.zoom as (typeof zooms)[number])}
        min={0}
        max={zooms.length - 1}
        shown={t("appearance.textSize.percent", { value: percent(size.zoom) })}
        onChange={(i) => applyTextSize({ ...size, zoom: zooms[i] })}
      />
      <Slider
        id={`${id}-reader`}
        label={t("appearance.textSize.reader")}
        value={size.reader}
        {...readerSizes}
        shown={t("appearance.textSize.pixels", { value: size.reader })}
        onChange={(reader) => applyTextSize({ ...size, reader })}
      >
        <p className="rounded-[10px] border border-line bg-bg px-3.5 py-2.5 text-(length:--reader-size) leading-[1.6] text-text-body">{t("appearance.textSize.readerSample")}</p>
      </Slider>
      <Slider
        id={`${id}-write`}
        label={t("appearance.textSize.write")}
        value={size.write}
        {...writeSizes}
        shown={t("appearance.textSize.pixels", { value: size.write })}
        onChange={(write) => applyTextSize({ ...size, write })}
      >
        <p className="rounded-[10px] border border-line bg-bg px-3.5 py-2.5 font-mono text-(length:--write-size) leading-[1.65] text-text-body">{t("appearance.textSize.writeSample")}</p>
      </Slider>
      <button type="button" disabled={!changed} onClick={() => applyTextSize(defaultTextSize)} className={`${secondaryButtonClass} self-start`}>
        {t("appearance.textSize.reset")}
      </button>
    </Section>
  );
}

function Slider({
  id,
  label,
  value,
  min,
  max,
  shown,
  onChange,
  children,
}: {
  id: string;
  label: string;
  value: number;
  min: number;
  max: number;
  shown: string;
  onChange: (value: number) => void;
  children?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-baseline justify-between gap-3">
        <label htmlFor={id} className="text-text">
          {label}
        </label>
        <output htmlFor={id} className="font-mono text-sm text-muted tabular-nums">
          {shown}
        </output>
      </div>
      <input id={id} type="range" min={min} max={max} step={1} value={value} aria-valuetext={shown} onChange={(e) => onChange(Number(e.target.value))} className="h-11 w-full accent-accent" />
      {children}
    </div>
  );
}
