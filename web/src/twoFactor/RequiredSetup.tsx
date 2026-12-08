// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { api } from "../api/client";
import { AuthScreen, FormError, primaryButtonClass, secondaryButtonClass } from "../components/form";
import { useSession } from "../state/session";
import SetupDialog from "./SetupDialog";

/**
 * The server asks every account for a second factor (KUMBU_REQUIRE_TWO_FACTOR) and this one has none: the app waits
 * here until it is set up, as the server refuses everything else meanwhile.
 */
export default function RequiredSetup() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [setting, setSetting] = useState(false);
  const signOut = useMutation({
    mutationFn: async () => {
      const { response } = await api.DELETE("/api/session");
      // A 401: the session had ended already, which is what was asked for.
      if (!response.ok && response.status !== 401) throw new Error("sign-out failed");
    },
    onSuccess: () => {
      useSession.getState().signOut();
      navigate("/signin", { replace: true });
    },
  });
  return (
    <AuthScreen title={t("twoFactor.required.title")} lead={t("twoFactor.required.lead")}>
      <button type="button" onClick={() => setSetting(true)} className={primaryButtonClass}>
        {t("twoFactor.required.start")}
      </button>
      <button type="button" disabled={signOut.isPending} onClick={() => signOut.mutate()} className={secondaryButtonClass}>
        {t("twoFactor.required.signOut")}
      </button>
      {signOut.isError && <FormError>{t("twoFactor.required.signOutFailed")}</FormError>}
      {setting && (
        <SetupDialog
          onClose={() => setSetting(false)}
          onDone={() => {
            setSetting(false);
            void queryClient.invalidateQueries({ queryKey: ["session"] });
          }}
        />
      )}
    </AuthScreen>
  );
}
