// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMutation } from "@tanstack/react-query";
import { useId, useState } from "react";
import { api, call } from "../../api/client";
import { errorText } from "../../api/error-text";
import { dangerButtonClass, FormError, primaryButtonClass, secondaryButtonClass } from "../../components/form";
import { PasswordField } from "../../components/PasswordField";
import { RecoveryKeyReveal } from "../../components/RecoveryKeyReveal";
import { markPasswordChanged } from "../../offline/PasswordChangedCopies";
import { useSession } from "../../state/session";
import { goneThroughText, mayHaveGoneThrough, useReencrypt } from "./reencrypt";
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
      if (signedOut) useSession.getState().end("Your password is changed and every session has ended. Sign in with the new one.");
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
      <RowDialog title="Your vaults have new keys" onSubmit={() => {}}>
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
    <RowDialog title="Change password" onSubmit={submit} onClose={busy ? undefined : onClose} busy={busy}>
      <fieldset className="flex flex-col gap-1">
        <legend className="mb-1 font-medium text-text">Why?</legend>
        {(
          [
            ["routine", "Routine change"],
            ["leaked", "I think it leaked"],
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
          Revoke all API keys and WebDAV shares, disconnect apps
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
          Re-encrypt all my vaults
        </label>
        <p id={`${id}-rekey`} className="pl-8 text-sm text-text-body">
          {rekeyed ? "Done: your vaults have new keys, and your new recovery key is in place." : "New keys for every vault, and a new recovery key, shown once."}
        </p>
      </div>
      <PasswordField label="Current password" value={current} onChange={setCurrent} autoComplete="current-password" />
      <PasswordField label="New password" value={next} onChange={setNext} autoComplete="new-password" policy />
      <p className="text-text-body">
        Every session ends, this one too; an offline copy on another device opens with the old password until that device signs in again, and then you can
        remove it.
      </p>
      {reencrypt.isError && (
        <FormError>
          {errorText(reencrypt.error)}
          {mayHaveGoneThrough(reencrypt.error) && goneThroughText}
        </FormError>
      )}
      {change.isError && <FormError>{errorText(change.error)}</FormError>}
      <div className="flex gap-3">
        <button type="button" disabled={busy} onClick={onClose} className={`${secondaryButtonClass} flex-1`}>
          Cancel
        </button>
        <button type="submit" disabled={busy || !ready} className={`${cutting ? dangerButtonClass : primaryButtonClass} flex-1`}>
          {cutting ? "Change password and cut off access" : "Change password"}
        </button>
      </div>
    </RowDialog>
  );
}
