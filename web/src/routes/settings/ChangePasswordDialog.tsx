// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMutation } from "@tanstack/react-query";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { api, call } from "../../api/client";
import { errorText } from "../../api/error-text";
import { dangerButtonClass, FormError, primaryButtonClass, secondaryButtonClass } from "../../components/form";
import { PasswordField } from "../../components/PasswordField";
import { RecoveryKeyReveal } from "../../components/RecoveryKeyReveal";
import { markPasswordChanged } from "../../offline/PasswordChangedCopies";
import { useSession } from "../../state/session";
import { mayHaveGoneThrough, useReencrypt } from "./reencrypt";
import { RowDialog } from "./Row";

type Why = "routine" | "leaked";

// The server's rule, its length part: checked before a re-encryption, which can't be taken back if the change then fails.
const MIN_LENGTH = 12;

/**
 * Change password (UX package spec §11.9): "Why?" first. A routine change cuts nothing off; "I think it leaked" ticks
 * revoking every key, share and app and re-encrypting every vault, and the button says so in red. The boxes stay
 * editable after the choice. With re-encrypting ticked, the vaults are re-encrypted first, under the current password,
 * and the new recovery key shown; only then is the password changed, which ends this session too.
 */
export default function ChangePasswordDialog({ onClose }: { onClose(): void }) {
  const { t } = useTranslation();
  const id = useId();
  const [why, setWhy] = useState<Why>("routine");
  const [revoke, setRevoke] = useState(false);
  const [rekey, setRekey] = useState(false);
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [recoveryKey, setRecoveryKey] = useState<string | null>(null);
  // Re-encrypted already: a refused password change after it doesn't re-encrypt again.
  const [rekeyed, setRekeyed] = useState(false);
  const { reencrypt, letSessionGo } = useReencrypt(setRecoveryKey);
  const change = useMutation({
    mutationFn: () => call(api.POST("/api/password", { body: { oldPassword: current, newPassword: next, revokeApiKeys: revoke } })),
    onSuccess: ({ signedOut }) => {
      setCurrent("");
      setNext("");
      letSessionGo();
      // Copies on other devices still open with the old password: the next visit lists them.
      markPasswordChanged();
      // The server ends every session, this one too: off to sign-in, the way back included.
      if (signedOut) useSession.getState().end(t("settings.changePassword.ended"));
    },
  });
  const choose = (to: Why) => {
    setWhy(to);
    setRevoke(to === "leaked");
    setRekey(to === "leaked");
  };
  const cutting = revoke || (rekey && !rekeyed);
  const busy = reencrypt.isPending || change.isPending;
  const ready = current !== "" && next !== "" && (!rekey || rekeyed || next.length >= MIN_LENGTH);
  const submit = () => {
    if (busy || !ready) return;
    change.reset();
    if (rekey && !rekeyed) reencrypt.mutate(current);
    else change.mutate();
  };

  if (recoveryKey)
    return (
      // The new key is shown once: neither Esc nor Cancel closes the dialog before it is stored.
      <RowDialog title={t("settings.reencrypt.newKeys")} onSubmit={() => {}}>
        <RecoveryKeyReveal
          value={recoveryKey}
          onContinue={() => {
            reencrypt.reset();
            setRecoveryKey(null);
            setRekeyed(true);
            change.mutate();
          }}
        />
      </RowDialog>
    );

  return (
    <RowDialog title={t("settings.changePassword.title")} onSubmit={submit} onClose={busy ? undefined : onClose} busy={busy}>
      <fieldset className="flex flex-col gap-1">
        <legend className="mb-1 font-medium text-text">{t("settings.changePassword.why")}</legend>
        {(
          [
            ["routine", t("settings.changePassword.routine")],
            ["leaked", t("settings.changePassword.leaked")],
          ] as const
        ).map(([value, label]) => (
          <label key={value} className="flex min-h-11 items-center gap-3 text-text">
            <input type="radio" name={`${id}-why`} checked={why === value} onChange={() => choose(value)} className="size-5 shrink-0 accent-accent" />
            {label}
          </label>
        ))}
      </fieldset>
      <div className="flex flex-col gap-1">
        <label className="flex min-h-11 items-center gap-3 text-text">
          <input type="checkbox" checked={revoke} onChange={(e) => setRevoke(e.target.checked)} className="size-5 shrink-0 accent-accent" />
          {t("settings.changePassword.revoke")}
        </label>
        <label className="flex min-h-11 items-center gap-3 text-text">
          <input
            type="checkbox"
            checked={rekey || rekeyed}
            disabled={rekeyed}
            onChange={(e) => setRekey(e.target.checked)}
            aria-describedby={`${id}-rekey`}
            className="size-5 shrink-0 accent-accent"
          />
          {t("settings.reencrypt.title")}
        </label>
        <p id={`${id}-rekey`} className="pl-8 text-sm text-text-body">
          {rekeyed ? t("settings.changePassword.rekeyed") : t("settings.changePassword.rekeyWhat")}
        </p>
      </div>
      <PasswordField label={t("settings.currentPassword")} value={current} onChange={setCurrent} autoComplete="current-password" />
      <PasswordField label={t("settings.changePassword.newPassword")} value={next} onChange={setNext} autoComplete="new-password" policy />
      <p className="text-text-body">
        {t("settings.changePassword.sessionsEnd")}
      </p>
      {reencrypt.isError && (
        <FormError>
          {errorText(reencrypt.error)}
          {mayHaveGoneThrough(reencrypt.error) && ` ${t("settings.reencrypt.goneThrough")}`}
        </FormError>
      )}
      {change.isError && <FormError>{errorText(change.error)}</FormError>}
      <div className="flex gap-3">
        <button type="button" disabled={busy} onClick={onClose} className={`${secondaryButtonClass} flex-1`}>
          {t("common.cancel")}
        </button>
        <button type="submit" disabled={busy || !ready} className={`${cutting ? dangerButtonClass : primaryButtonClass} flex-1`}>
          {cutting ? t("settings.changePassword.cutOff") : t("settings.changePassword.title")}
        </button>
      </div>
    </RowDialog>
  );
}
