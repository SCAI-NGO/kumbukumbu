// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMutation } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { api, call, HttpError } from "../api/client";
import { errorText } from "../api/error-text";
import { AuthScreen, FormError, primaryButtonClass, TextField } from "../components/form";
import { PasswordField } from "../components/PasswordField";
import { RecoveryKeyReveal } from "../components/RecoveryKeyReveal";

export default function ForgotPassword() {
  const { t } = useTranslation();
  const [username, setUsername] = useState("");
  const [recoveryKey, setRecoveryKey] = useState("");
  const [newPassword, setNewPassword] = useState("");
  // The recovery key that replaces the used one lives here, in component state only, until the reveal is done.
  const [newKey, setNewKey] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const recover = useMutation({
    mutationFn: () => call(api.POST("/api/recover", { body: { username, recoveryKey, newPassword } })),
    // The result carries the new recovery key: it goes into component state, not the client-wide mutation cache.
    gcTime: 0,
    onSuccess: (view) => {
      // The used key was typed in once; it doesn't stay in memory longer than needed.
      setRecoveryKey("");
      setNewPassword("");
      setNewKey(view.recoveryKey);
    },
  });

  if (newKey) {
    return (
      <AuthScreen
        title={t("routes.forgot.newKeyTitle")}
        lead={t("routes.forgot.newKeyLead")}
      >
        <RecoveryKeyReveal
          value={newKey}
          onContinue={() => {
            recover.reset();
            setNewKey(null);
            setDone(true);
          }}
        />
      </AuthScreen>
    );
  }

  if (done) {
    return (
      <AuthScreen title={t("routes.forgot.setTitle")} lead={t("routes.forgot.setLead")}>
        <Link to="/signin" className={`${primaryButtonClass} flex items-center justify-center`}>
          {t("routes.auth.signIn")}
        </Link>
      </AuthScreen>
    );
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    recover.mutate();
  }

  return (
    <AuthScreen title={t("routes.forgot.title")} lead={t("routes.forgot.lead")}>
      <form onSubmit={submit} className="flex flex-col gap-4">
        <TextField label={t("routes.auth.username")} value={username} onChange={setUsername} autoComplete="username" />
        <TextField label={t("routes.forgot.recoveryKey")} value={recoveryKey} onChange={setRecoveryKey} autoComplete="off" mono />
        <PasswordField label={t("routes.forgot.newPassword")} value={newPassword} onChange={setNewPassword} autoComplete="new-password" policy />
        {recover.isError && (
          <FormError>
            {errorText(recover.error)}
            {/* A refusal (wrong key, weak password, too many tries) changed nothing. A fault or a lost connection
                may have come after the server set the new password, with the new recovery key lost on the way. */}
            {!(recover.error instanceof HttpError && recover.error.status < 500) &&
              ` ${t("routes.forgot.mayHaveWorked")}`}
          </FormError>
        )}
        <button type="submit" disabled={recover.isPending} className={primaryButtonClass}>
          {t("routes.forgot.submit")}
        </button>
      </form>
      <Link to="/signin" className="flex min-h-11 items-center self-start text-accent-text underline-offset-4 hover:underline">
        {t("routes.forgot.back")}
      </Link>
    </AuthScreen>
  );
}
