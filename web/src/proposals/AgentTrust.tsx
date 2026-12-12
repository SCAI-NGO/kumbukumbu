// SPDX-License-Identifier: AGPL-3.0-or-later
import { useId } from "react";
import { useTranslation } from "react-i18next";
import { errorText } from "../api/error-text";
import { FormError } from "../components/form";
import { useAgentTrust, useSetTrust, useSetTrustable } from "./api";

/**
 * Trusted shares (ADR 0171) on a shared vault's Agents tab: each person, owner included, lets her own agents write here
 * without asking, which holds for the people here now; and the owner decides whether anyone may. Nothing for a vault that
 * isn't shared, where agents write without asking anyway.
 */
export default function AgentTrust({ vault }: { vault: string }) {
  const { t } = useTranslation();
  const trust = useAgentTrust(vault);
  const setTrust = useSetTrust(vault);
  const setTrustable = useSetTrustable(vault);
  const view = trust.data;
  if (!view?.shared) return trust.isError ? <FormError>{errorText(trust.error)}</FormError> : null;
  const hint = !view.trustable
    ? view.owner
      ? t("proposals.trust.notTrustableOwn")
      : t("proposals.trust.notTrustable")
    : view.fellBack
      ? t("proposals.trust.fellBack")
      : view.trusted
        ? t("proposals.trust.trusted", { count: view.others })
        : t("proposals.trust.untrusted");
  const error = setTrust.error ?? setTrustable.error;
  return (
    <div className="flex flex-col gap-3 rounded-[12px] border border-line p-4">
      <Switch
        label={t("proposals.trust.label")}
        hint={`${hint} ${t("proposals.trust.skills")}`}
        checked={setTrust.isPending ? setTrust.variables : view.trusted && view.trustable}
        disabled={!view.trustable || setTrust.isPending}
        onChange={(on) => setTrust.mutate(on)}
      />
      {view.owner && (
        <Switch
          label={t("proposals.trust.trustable")}
          hint={t("proposals.trust.trustableHint")}
          checked={setTrustable.isPending ? setTrustable.variables : view.trustable}
          disabled={setTrustable.isPending}
          onChange={(on) => setTrustable.mutate(on)}
        />
      )}
      {error && <FormError>{errorText(error)}</FormError>}
    </div>
  );
}

function Switch({ label, hint, checked, disabled, onChange }: { label: string; hint: string; checked: boolean; disabled: boolean; onChange(on: boolean): void }) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1">
      <label className="flex min-h-11 items-center gap-3 text-text">
        <span className="min-w-0 flex-1 font-medium">{label}</span>
        <input
          type="checkbox"
          role="switch"
          aria-describedby={id}
          checked={checked}
          disabled={disabled}
          onChange={(e) => onChange(e.target.checked)}
          className="size-5 shrink-0 accent-accent disabled:opacity-40"
        />
      </label>
      <p id={id} className="text-[0.875rem] text-text-body">
        {hint}
      </p>
    </div>
  );
}
