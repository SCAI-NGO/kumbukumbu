// SPDX-License-Identifier: AGPL-3.0-or-later
import { useId } from "react";
import { useTranslation } from "react-i18next";
import { errorText } from "../api/error-text";
import { FormError } from "../components/form";
import { levels, useAiVault, useSaveAiVault, type AiInfo, type AiLevel, type Overrides } from "./api";
import { LevelRow, settingOf, type LevelSetting } from "./Levels";

/**
 * A vault's AI actions tab (more AI providers spec §5, §6): the adult mark, for its owner while the server's adult mode
 * is on, and the person's own levels here, each Inherit, Auto or a pin, with what it resolves to in this vault. The
 * overrides are theirs alone: another member's bee in the same vault keeps its own.
 */
export default function VaultAi({ vault, info }: { vault: string; info: AiInfo }) {
  const { t } = useTranslation();
  const view = useAiVault(vault);
  const save = useSaveAiVault(vault);
  if (view.isError) return <FormError>{errorText(view.error)}</FormError>;
  if (!view.data) return null;
  const { adult, canMarkAdult, overrides, resolved } = view.data;
  const change = (level: AiLevel, next: LevelSetting) => {
    const whole: Overrides = { ...overrides };
    if (next === "inherit") delete whole[level];
    else whole[level] = next === "auto" ? { auto: true } : { pin: next };
    save.mutate({ overrides: whole });
  };

  return (
    <>
      {canMarkAdult && info.adultMode ? (
        <AdultSwitch vault={vault} adult={adult} />
      ) : (
        adult && <p className="rounded-[12px] border border-line p-4 text-[0.875rem] text-text-body">{info.adultMode ? t("ai.vault.adultByOwner") : t("ai.menu.adultOff")}</p>
      )}
      <section aria-label={t("ai.vault.levels")} className="flex flex-col gap-4 rounded-[12px] border border-line p-4">
        <h3 className="font-medium text-text">{t("ai.vault.levels")}</h3>
        <p className="text-[0.875rem] text-text-body">{t("ai.vault.levelsHint")}</p>
        {levels.map((level) => (
          <LevelRow
            key={level}
            level={level}
            inherit
            setting={settingOf(overrides[level])}
            models={info.models}
            resolved={resolved[level]}
            disabled={save.isPending}
            onChange={(next) => change(level, next)}
          />
        ))}
        {save.isError && <FormError>{errorText(save.error)}</FormError>}
      </section>
    </>
  );
}

/** The owner's adult mark (§6.1), which holds for everyone in the vault: it describes the content, not a taste. */
function AdultSwitch({ vault, adult }: { vault: string; adult: boolean }) {
  const { t } = useTranslation();
  const id = useId();
  const save = useSaveAiVault(vault);
  return (
    <div className="flex flex-col gap-1 rounded-[12px] border border-line p-4">
      <label className="flex min-h-11 items-center gap-3 text-text">
        <span className="min-w-0 flex-1 font-medium">{t("ai.vault.adult")}</span>
        <input
          type="checkbox"
          role="switch"
          aria-describedby={id}
          checked={save.isPending ? !!save.variables?.adult : adult}
          disabled={save.isPending}
          onChange={(e) => save.mutate({ adult: e.target.checked })}
          className="size-5 shrink-0 accent-accent disabled:opacity-40"
        />
      </label>
      <p id={id} className="text-[0.875rem] text-text-body">
        {t("ai.vault.adultHint")}
      </p>
      {save.isError && <FormError>{errorText(save.error)}</FormError>}
    </div>
  );
}
