// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { api, call, HttpError } from "../api/client";
import { errorText } from "../api/error-text";
import { AuthScreen, FormError, primaryButtonClass, secondaryButtonClass, TextField } from "../components/form";
import { PasswordField } from "../components/PasswordField";
import LegalLinks from "../legal/LegalLinks";
import { NEUTRAL } from "../discreet/neutralWindow";
import { openCopy, useOfflineMode } from "../offline/mode";
import { endPendingSignOut, sweepRemovedCopies, unlockOffline } from "../offline/unlock";
import { useEditor } from "../state/editor";
import { useSession } from "../state/session";
import { rememberSignIn } from "../offline/turnOn";
import { CodeField } from "../twoFactor/CodeField";
import { date } from "./dates";

/**
 * Where to go after signing in: `next` only if it is a path on this site. "//host" and "/\host" are
 * protocol-relative to browsers, so the second character must be neither slash nor backslash.
 */
export function safeNext(next: string | null): string {
  if (!next || !/^\/(?![/\\])/.test(next)) return "/";
  const url = new URL(next, window.location.origin);
  if (url.origin !== window.location.origin) return "/";
  // Dot segments and escapes can turn a harmless-looking input into "//host" once parsed, so the output is checked too.
  const result = url.pathname + url.search + url.hash;
  // A discreet view's address leads nowhere after a sign-in, which starts with the vaults hidden.
  if (url.pathname === NEUTRAL) return "/";
  return /^\/[/\\]/.test(result) ? "/" : result;
}

export default function SignIn() {
  const { t } = useTranslation();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const notice = useSession((s) => s.notice);
  const signedIn = useSession((s) => s.signedIn);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [remember, setRemember] = useState(false);
  // The second round of a sign-in with two-factor sign-in (ADR 0135): the password stays in this page's state, and
  // goes again with the code, as nothing is kept on the server between the two.
  const [asksCode, setAsksCode] = useState(false);
  const [code, setCode] = useState("");
  // An admin removed the second factor: said once, before the app opens.
  const [removed, setRemoved] = useState<{ at: string; next: string } | null>(null);
  // Whether strangers may ask for an account here (KUMBU_ALLOW_ACCESS_REQUEST); while it is unknown, no link.
  const accessRequests = useQuery({ queryKey: ["access-requests"], queryFn: () => call(api.GET("/api/access-requests")), retry: false });

  // After a sign-out, nothing of the session stays cached. Cleared here, once the signed-in pages are gone: cleared
  // while they were still shown, they would ask again (for the session too) before the way here was in.
  useEffect(() => {
    if (useSession.getState().signedOut) queryClient.clear();
  }, [queryClient]);

  const offline = useOfflineMode((s) => s.offline);
  // Only while Kumbu² can't be reached does the form open the copy; back, with changes waiting, it signs in with the
  // server, after which they upload.
  const away = useOfflineMode((s) => s.phase === "offline");

  // Nobody is signed in here, which the mode learns from this page only.
  useEffect(() => {
    useOfflineMode.getState().signInShown(true);
    return () => useOfflineMode.getState().signInShown(false);
  }, []);

  // A copy whose slot is gone goes from this device now, not only once its owner signs in here again.
  useEffect(() => {
    if (!offline) void sweepRemovedCopies();
  }, [offline]);

  /** Offline the form opens the copy on this device instead (offline mode design §3a): "offline" when it did. */
  const openHere = async (): Promise<"offline"> => {
    if (await unlockOffline(username, password)) return "offline";
    throw new HttpError(401, t("routes.signIn.offlineRefused"));
  };

  const signIn = useMutation({
    mutationFn: async () => {
      if (away) return openHere();
      // A sign-out made offline ends its session first: afterwards it would end this new one.
      await endPendingSignOut();
      try {
        return await call(api.POST("/api/session", { body: { username, password, remember, ...(asksCode ? { code } : {}) } }));
      } catch (e) {
        // No answer at all: the copy on this device, if there is one.
        if (e instanceof TypeError) return openHere();
        throw e;
      }
    },
    onSuccess: (view) => {
      // Nothing cached from an earlier session (maybe another user's) outlives this sign-in.
      queryClient.clear();
      let next = safeNext(params.get("next"));
      // Someone else than the user whose session ended here: their notes, unsaved text and paths (content too) go.
      // Offline the name is as typed; usernames don't differ by case alone.
      const previous = useSession.getState().previousUser;
      const who = view === "offline" ? username : view.user.username;
      if (previous && previous.toLowerCase() !== who.toLowerCase()) {
        useEditor.getState().reset();
        if (next.startsWith("/notes/") || next.startsWith("/n/")) next = "/";
      }
      if (view === "offline") {
        // Who signed in is all this device knows offline; the session view comes once it is back online.
        signedIn({ user: { id: "", username, display: username, role: "user" }, previousSignInAt: null });
        navigate(next, { replace: true });
        return;
      }
      queryClient.setQueryData(["session"], view);
      // The offline copy's idle limit follows it (offline mode design §3a).
      rememberSignIn(remember);
      signedIn(view);
      // The contact at sign-in: the offline copy on this device opens, wrapped again under this password (design §4.2).
      void openCopy(view.user.id, { username, password, remember });
      if (view.twoFactorRemovedAt) setRemoved({ at: view.twoFactorRemovedAt, next });
      else navigate(next, { replace: true });
    },
    onError: (e) => {
      if (e instanceof HttpError && e.type === "two-factor-required") {
        signIn.reset();
        setAsksCode(true);
      }
    },
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    signIn.mutate();
  }

  if (removed)
    return (
      <AuthScreen title={t("routes.signIn.title")}>
        <p role="status" className="rounded-[10px] border border-line bg-surface-2 px-3 py-2 text-text">
          {t("twoFactor.signIn.removed", { date: date(removed.at) })}
        </p>
        <button type="button" onClick={() => navigate(removed.next, { replace: true })} className={primaryButtonClass}>
          {t("common.continue")}
        </button>
      </AuthScreen>
    );

  if (asksCode)
    return (
      <AuthScreen title={t("routes.signIn.title")} lead={t("twoFactor.signIn.lead")}>
        <form onSubmit={submit} className="flex flex-col gap-4">
          <CodeField value={code} onChange={setCode} recovery autoFocus />
          {signIn.isError && <FormError>{errorText(signIn.error)}</FormError>}
          <button type="submit" disabled={signIn.isPending || code.trim() === ""} className={primaryButtonClass}>
            {t("twoFactor.signIn.submit")}
          </button>
          <button
            type="button"
            onClick={() => {
              signIn.reset();
              setCode("");
              setAsksCode(false);
            }}
            className={secondaryButtonClass}
          >
            {t("twoFactor.signIn.back")}
          </button>
        </form>
      </AuthScreen>
    );

  return (
    <AuthScreen title={t("routes.signIn.title")}>
      {notice && (
        <p role="status" className="rounded-[10px] border border-line bg-surface-2 px-3 py-2 text-text">
          {notice}
        </p>
      )}
      {away && (
        <p role="status" className="rounded-[10px] border border-line bg-surface-2 px-3 py-2 text-text">
          {t("routes.signIn.offline")}
        </p>
      )}
      <form onSubmit={submit} className="flex flex-col gap-4">
        <TextField label={t("routes.auth.username")} value={username} onChange={setUsername} autoComplete="username" />
        <PasswordField label={t("routes.auth.password")} value={password} onChange={setPassword} autoComplete="current-password" />
        {/* Offline it would do nothing: the copy keeps the idle limit of the last sign-in online. */}
        {!away && (
          <label className="flex min-h-11 items-center gap-3 text-text">
            <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} className="size-5 accent-accent" />
            {t("routes.signIn.remember")}
          </label>
        )}
        {remember && !away && (
          <p role="note" className="rounded-[10px] bg-red-700 px-3 py-2 text-white">
            {t("routes.signIn.rememberWarning")}
          </p>
        )}
        {signIn.isError && <FormError>{errorText(signIn.error)}</FormError>}
        <button type="submit" disabled={signIn.isPending} className={primaryButtonClass}>
          {t("routes.signIn.submit")}
        </button>
      </form>
      <Link to="/forgot" className="flex min-h-11 items-center self-start text-accent-text underline-offset-4 hover:underline">
        {t("routes.signIn.forgot")}
      </Link>
      {accessRequests.data?.enabled && !away && (
        <p className="text-text-body">
          {t("routes.signIn.noAccount")}{" "}
          <Link to="/request-access" className="text-accent-text underline-offset-4 hover:underline">
            {t("routes.signIn.requestAccess")}
          </Link>
        </p>
      )}
      <LegalLinks />
    </AuthScreen>
  );
}
