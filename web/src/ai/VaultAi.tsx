// SPDX-License-Identifier: AGPL-3.0-or-later
import { useId, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { errorText } from "../api/error-text";
import { FormError } from "../components/form";
import { levels, useAiVault, useSaveAiVault, type AiInfo, type AiLevel, type AiPolicy, type AiVault, type Choice, type Overrides } from "./api";
import { LevelRow, settingOf, type LevelSetting } from "./Levels";

/**
 * A vault's AI actions tab (more AI providers spec §5, §6): the adult mark, for its owner while the server's adult mode
 * is on, the providers and makers its owner allows (ADR 0214), and the person's own levels here, each Inherit, Auto or a pin, with what it resolves to in this vault. The
 * overrides are theirs alone: another member's bee in the same vault keeps its own.
 */
export default function VaultAi({ vault, info }: { vault: string; info: AiInfo }) {
  const { t } = useTranslation();
  const view = useAiVault(vault);
  const save = useSaveAiVault(vault);
  if (view.isError) return <FormError>{errorText(view.error)}</FormError>;
  if (!view.data) return null;
  const { adult, canMarkAdult, overrides, resolved, policy } = view.data;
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
      {canMarkAdult ? <PolicyForm vault={vault} view={view.data} /> : policy && <PolicyText view={view.data} policy={policy} />}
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

/** A provider's or maker's name; the admin's endpoints are one provider, whatever each is called. */
function useChoiceName() {
  const { t } = useTranslation();
  return (choices: Choice[], id: string) => (id === "ollama" ? t("ai.vault.policy.own") : (choices.find((c) => c.id === id)?.name ?? id));
}

function PolicyBox({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3 rounded-[12px] border border-line p-4">
      <h3 id={id} className="font-medium text-text">
        {t("ai.vault.policy.title")}
      </h3>
      {children}
      <p className="text-[0.875rem] text-text-body">{t("ai.vault.policy.scope")}</p>
    </section>
  );
}

/** What the owner allows, as a member sees it. */
function PolicyText({ view, policy }: { view: AiVault; policy: AiPolicy }) {
  const { t } = useTranslation();
  const name = useChoiceName();
  const names = (choices: Choice[], ids: string[]) => ids.map((id) => name(choices, id)).join(", ");
  return (
    <PolicyBox>
      <p className="text-[0.875rem] text-text-body">{t("ai.vault.policy.byOwner")}</p>
      {policy.providers && <p className="text-text">{t("ai.vault.policy.onlyProviders", { names: names(view.providers, policy.providers) })}</p>}
      {policy.makers && <p className="text-text">{t("ai.vault.policy.onlyMakers", { names: names(view.makers, policy.makers) })}</p>}
    </PolicyBox>
  );
}

/**
 * The owner's limits (ADR 0214): switched on, a limit starts with everything there is today ticked, and what a later
 * version adds stays out until it is ticked. The last one can't be unticked: no AI at all is what Not for AI is for.
 */
function PolicyForm({ vault, view }: { vault: string; view: AiVault }) {
  const { t } = useTranslation();
  const save = useSaveAiVault(vault);
  const name = useChoiceName();
  const { policy } = view;
  const set = (change: AiPolicy) => save.mutate({ policy: { providers: policy?.providers ?? null, makers: policy?.makers ?? null, ...change, was: policy } });
  const limit = (kind: "providers" | "makers", hint?: string) => {
    const allowed = policy?.[kind] ?? null;
    const choices = view[kind];
    // One allowed before may be gone from the choices; it stays to be seen and unticked.
    const ids = [...choices.map((c) => c.id), ...(allowed ?? []).filter((id) => choices.every((c) => c.id !== id))];
    return (
      <div className="flex flex-col gap-1">
        <label className="flex min-h-11 items-center gap-3 text-text">
          <span className="min-w-0 flex-1">{t(`ai.vault.policy.${kind}`)}</span>
          <input
            type="checkbox"
            role="switch"
            checked={allowed !== null}
            disabled={save.isPending}
            onChange={(e) => set({ [kind]: e.target.checked ? choices.map((c) => c.id) : null })}
            className="size-5 shrink-0 accent-accent disabled:opacity-40"
          />
        </label>
        {allowed && (
          <div role="group" aria-label={t(`ai.vault.policy.${kind}Allowed`)} className="flex flex-col">
            {ids.map((id) => {
              const on = allowed.includes(id);
              return (
                <label key={id} className="flex min-h-11 items-center gap-3 text-text">
                  <input
                    type="checkbox"
                    checked={on}
                    disabled={save.isPending || (on && allowed.length === 1)}
                    onChange={() => set({ [kind]: on ? allowed.filter((a) => a !== id) : [...allowed, id] })}
                    className="size-5 shrink-0 accent-accent disabled:opacity-40"
                  />
                  {name(choices, id)}
                </label>
              );
            })}
            {hint && <p className="text-[0.875rem] text-text-body">{hint}</p>}
          </div>
        )}
      </div>
    );
  };
  return (
    <PolicyBox>
      {limit("providers")}
      {limit("makers", t("ai.vault.policy.unknown"))}
      {save.isError && <FormError>{errorText(save.error)}</FormError>}
    </PolicyBox>
  );
}
