// SPDX-License-Identifier: AGPL-3.0-or-later
// A level's setting (more AI providers spec §4, §5): Auto by score, or pinned to a model and an effort; in a vault also
// Inherit. Shared by Settings › External › LLM, the studio's Levels tab and a vault's AI actions tab.
import { useId } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { errorText } from "../api/error-text";
import { vaultOf } from "../api/paths";
import { FormError, inputClass, secondaryButtonClass } from "../components/form";
import { Section } from "../routes/settings/Section";
import { levels, useAi, useAiVault, useSaveAiSettings, type AiInfo, type AiLevel, type AiModel, type LevelPin, type LevelOverride, type Resolved } from "./api";

/** An effort in the person's language where it is one of the usual three, else as the model names it. */
export const effortText = (t: TFunction, effort: string) => (["low", "medium", "high"].includes(effort) ? t(`ai.efforts.${effort as "low"}`) : effort);

/** "Claude Sonnet 5.5 via Anthropic · medium", or why nothing resolves. */
export function resolvedText(t: TFunction, r: Resolved): string {
  if (!r.name) return r.reason ?? "";
  return [r.upstreamName ? t("ai.via", { model: r.name, upstream: r.upstreamName }) : r.name, r.effort && effortText(t, r.effort)].filter(Boolean).join(" · ");
}

/**
 * What each level resolves to for a note at `path`: in its vault (its overrides, its adult filter) once the server has
 * said, the base configuration until then; and, for an adult vault while the server's adult mode is off, that no action
 * runs there at all (§6.1). With `vision`, among the models that read pictures, for an action on a file.
 */
export function useResolvedFor(path: string, vision = false): { resolved: Record<AiLevel, Resolved> | undefined; adultOff: boolean } {
  const info = useAi().data;
  const vault = useAiVault(vaultOf(path), !!info).data;
  const from = vault ?? info;
  return { resolved: (vision && from?.resolvedVision) || from?.resolved, adultOff: !!vault?.adult && info?.adultMode === false };
}

/** A level's setting: Inherit (vaults only), Auto, or a pin. */
export type LevelSetting = "inherit" | "auto" | LevelPin;

export const settingOf = (o: LevelOverride | undefined): LevelSetting => (o?.pin ? o.pin : o?.auto ? "auto" : "inherit");

/**
 * The effort a new pin starts with: the one the level had, where the model takes it; else the one the level resolves to
 * with that model; else the model's middle one. None for a model that takes none.
 */
function effortFor(model: AiModel, before: string | null, resolved: Resolved | undefined): string | null {
  if (model.efforts.length === 0) return null;
  if (before && model.efforts.includes(before)) return before;
  if (resolved?.model === model.id && resolved.effort && model.efforts.includes(resolved.effort)) return resolved.effort;
  return model.efforts[Math.floor(model.efforts.length / 2)];
}

/**
 * One level: a choice of Auto (Inherit too, in a vault) or a model to pin, the effort for a pinned model that takes
 * one, and below them what the level runs with now, or why it runs with nothing.
 */
export function LevelRow({
  level,
  setting,
  models,
  resolved,
  inherit = false,
  disabled = false,
  onChange,
}: {
  level: AiLevel;
  setting: LevelSetting;
  models: AiModel[];
  resolved: Resolved | undefined;
  inherit?: boolean;
  disabled?: boolean;
  onChange(next: LevelSetting): void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const name = t(`ai.levels.${level}`);
  const pin = typeof setting === "object" ? setting : null;
  const pinned = pin && models.find((m) => m.id === pin.model);
  const efforts = pin ? (pinned?.efforts ?? (pin.effort ? [pin.effort] : [])) : [];
  const value = pin ? `pin:${pin.model}` : setting;

  return (
    <div role="group" aria-labelledby={`${id}-name`} className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-3">
        <span id={`${id}-name`} className="w-24 flex-none font-medium text-text">
          {name}
        </span>
        <select
          aria-label={t("ai.settings.modelOf", { level: name })}
          aria-describedby={`${id}-now`}
          value={value as string}
          disabled={disabled}
          onChange={(e) => {
            const v = e.target.value;
            if (v === "inherit" || v === "auto") return onChange(v);
            const model = models.find((m) => `pin:${m.id}` === v)!;
            onChange({ model: model.id, effort: effortFor(model, pin?.effort ?? resolved?.effort ?? null, resolved) });
          }}
          className={`${inputClass} w-auto min-w-0 flex-1 basis-48`}
        >
          {inherit && <option value="inherit">{t("ai.settings.inherit")}</option>}
          <option value="auto">{t("ai.settings.auto")}</option>
          {pin && !pinned && <option value={value as string}>{pin.model}</option>}
          {models.map((m) => (
            <option key={m.id} value={`pin:${m.id}`}>
              {m.name}
            </option>
          ))}
        </select>
        {pin && efforts.length > 0 && (
          <select
            aria-label={t("ai.settings.effortOf", { level: name })}
            value={pin.effort ?? ""}
            disabled={disabled}
            onChange={(e) => onChange({ ...pin, effort: e.target.value })}
            className={`${inputClass} w-auto flex-none`}
          >
            {efforts.map((effort) => (
              <option key={effort} value={effort}>
                {effortText(t, effort)}
              </option>
            ))}
          </select>
        )}
      </div>
      <p id={`${id}-now`} className={`text-[0.875rem] sm:pl-27 ${resolved && !resolved.name ? "text-danger" : "text-text-body"}`}>
        {resolved && (resolved.name ? t("ai.settings.runsWith", { what: resolvedText(t, resolved) }) : resolved.reason)}
      </p>
    </div>
  );
}

/**
 * The base configuration's levels (§5): each Auto or pinned to one of the models the person's switched-on providers
 * offer. A change is saved at once; the button sets every level back to Auto.
 */
export function LevelsSection({ info }: { info: AiInfo }) {
  const { t } = useTranslation();
  const save = useSaveAiSettings();
  const change = (level: AiLevel, next: LevelSetting) => {
    const pins = { ...info.pins };
    if (typeof next === "object") pins[level] = next;
    else delete pins[level];
    save.mutate({ pins });
  };

  return (
    <Section title={t("ai.settings.levels")}>
      <p className="text-text-body">{t("ai.settings.levelsHint")}</p>
      {levels.map((level) => (
        <LevelRow key={level} level={level} setting={info.pins[level] ?? "auto"} models={info.models} resolved={info.resolved[level]} onChange={(next) => change(level, next)} />
      ))}
      {save.isError && <FormError>{errorText(save.error)}</FormError>}
      <button type="button" disabled={Object.keys(info.pins).length === 0 || save.isPending} onClick={() => save.mutate({ pins: {} })} className={`${secondaryButtonClass} self-start`}>
        {t("ai.settings.reset")}
      </button>
    </Section>
  );
}
