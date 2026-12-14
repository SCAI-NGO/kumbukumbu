// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { useLocation, useNavigate } from "react-router-dom";
import { api, call } from "../api/client";
import { errorText } from "../api/error-text";
import type { components } from "../api/schema";
import { AuthScreen, FormError, primaryButtonClass, TextField } from "../components/form";
import { PasswordField } from "../components/PasswordField";
import LegalLinks from "../legal/LegalLinks";
import { RecoveryKeyReveal } from "../components/RecoveryKeyReveal";
import { useSession } from "../state/session";

type Joined = components["schemas"]["JoinedView"];

const unusable: Record<string, "routes.join.used" | "routes.join.expired" | "routes.join.revoked"> = {
  used: "routes.join.used",
  expired: "routes.join.expired",
  revoked: "routes.join.revoked",
};

/**
 * The page of an invitation link, `/join#{code}`. The code sits in the fragment so it never reaches the server's
 * or a proxy's logs; it is read once, kept in state, sent only in request bodies, and cleared from the address bar.
 */
export default function Join() {
  const { t } = useTranslation();
  const location = useLocation();
  const navigate = useNavigate();
  const [code] = useState(() => {
    try {
      return decodeURIComponent(location.hash.slice(1));
    } catch {
      // A garbled link (a cut-off escape such as `%E0`) holds no usable code.
      return "";
    }
  });

  useEffect(() => {
    if (location.hash) navigate({ pathname: "/join" }, { replace: true });
  }, [location.hash, navigate]);

  const peek = useQuery({
    queryKey: ["invitation", code],
    queryFn: () => call(api.POST("/api/invitations/peek", { body: { code } })),
    enabled: code !== "",
    // Don't keep the code around in the cache once the page is gone.
    gcTime: 0,
    // Look once. Joining uses the invitation up, so a second look (on returning to the tab, say, from storing the
    // recovery key elsewhere) would answer "used" and replace the form, and with it the key, by that sentence.
    staleTime: Infinity,
  });

  if (!code) return <Unusable text={t("routes.join.noCode")} />;
  if (peek.isPending) return <AuthScreen title={t("routes.auth.join")} lead={t("routes.join.checking")} />;
  if (peek.isError) return <Unusable text={errorText(peek.error)} />;
  if (!peek.data.valid) return <Unusable text={t(unusable[peek.data.reason ?? ""] ?? "routes.join.unusable")} />;
  return <JoinForm code={code} role={peek.data.role} />;
}

function Unusable({ text }: { text: string }) {
  const { t } = useTranslation();
  return <AuthScreen title={t("routes.auth.join")} lead={text} />;
}

function JoinForm({ code, role }: { code: string; role: string }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const signedIn = useSession((s) => s.signedIn);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [joined, setJoined] = useState<Joined | null>(null);

  const join = useMutation({
    mutationFn: () => call(api.POST("/api/join", { body: { code, username, password } })),
    // The result carries the recovery key: it goes into component state, not the client-wide mutation cache.
    gcTime: 0,
    onSuccess: setJoined,
  });

  if (joined) {
    return (
      <AuthScreen title={t("routes.join.recoveryTitle")}>
        <RecoveryKeyReveal
          value={joined.recoveryKey}
          onContinue={() => {
            join.reset();
            const view = { user: joined.user, previousSignInAt: null };
            queryClient.setQueryData(["session"], view);
            signedIn(view);
            navigate("/", { replace: true });
          }}
        />
      </AuthScreen>
    );
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    join.mutate();
  }

  return (
    <AuthScreen
      title={t("routes.auth.join")}
      lead={role === "user" ? t("routes.join.leadUser") : t("routes.join.leadAdmin")}
    >
      <form onSubmit={submit} className="flex flex-col gap-4">
        <TextField label={t("routes.auth.username")} value={username} onChange={setUsername} autoComplete="username" />
        <PasswordField label={t("routes.auth.password")} value={password} onChange={setPassword} autoComplete="new-password" policy />
        {join.isError && <FormError>{errorText(join.error)}</FormError>}
        <button type="submit" disabled={join.isPending} className={primaryButtonClass}>
          {t("routes.join.submit")}
        </button>
      </form>
      <LegalLinks />
    </AuthScreen>
  );
}
