// SPDX-License-Identifier: AGPL-3.0-or-later
import { useQueryClient } from "@tanstack/react-query";
import type { Conflict } from "eidolon-core/mode/mode";
import { REMEMBERED_IDLE_MS } from "eidolon-core/store/mirror";
import { CloudOff } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { api, call } from "../api/client";
import { errorText } from "../api/error-text";
import { useVaults } from "../api/notes";
import { noteUrl } from "../api/paths";
import ConfirmTyped from "../components/ConfirmTyped";
import { formatLocale, i18n } from "../i18n/i18n";
import { BarButton, useTimeout } from "../note/ChangedElsewhere";
import { useSession } from "../state/session";
import { useShellNavigate } from "../windows/context";
import { useOfflineCopy } from "./copy";
import { enginesRetry } from "./engines";
import { signedInAgain, useOfflineMode } from "./mode";
import { endPendingSignOut } from "./unlock";

export const OFFLINE_SETTINGS = "/settings/this-device/overview";

const barClass = "flex min-h-11 flex-none flex-wrap items-center gap-x-1 border-b border-line bg-surface pr-1.5 pl-4 text-[0.8125rem] text-text";
const Dot = () => <span aria-hidden className="size-2 flex-none rounded-full bg-accent" />;

/** The count for a plural sentence: which form, and the number as the interface's language writes it. */
const counted = (n: number) => ({ count: n, n: n.toLocaleString(formatLocale()) });

/** The bar's sentence while the app is in offline mode (offline mode design §3a, "The bar and the mark"); called while it renders. */
export function offlineSentence(phase: "offline" | "uploading" | "signIn", waiting: number, hasCopy: boolean): string {
  if (phase === "signIn") return i18n.t("offline.bar.signIn", counted(waiting));
  if (phase === "uploading") return waiting > 0 ? i18n.t("offline.bar.uploading", counted(waiting)) : i18n.t("offline.bar.back");
  if (!hasCopy) return i18n.t("offline.bar.noCopy");
  if (waiting > 0) return i18n.t("offline.bar.waiting", counted(waiting));
  return i18n.t("offline.bar.ready");
}

/** The note's name as the tree shows it: its file name without ".md". */
const noteName = (path: string) => path.slice(path.lastIndexOf("/") + 1).replace(/\.md$/, "");

/** What one came-back note says: why a note the person or someone else trashed is there again. */
function cameBackSentence(c: Conflict): string {
  return c.came === "trashed-here"
    ? i18n.t("offline.bar.trashedHere", { name: noteName(c.copy) })
    : i18n.t("offline.bar.trashedElsewhere", { name: noteName(c.copy) });
}

/** The conflicts line: it stays until opened or dismissed, unlike the done line. `only`: the one conflict, if one. */
export function conflictSentence(uploaded: number | null, conflicts: number, only?: Conflict): string {
  const what = conflicts !== 1 ? i18n.t("offline.bar.conflicts", counted(conflicts))
    : only?.came !== undefined ? cameBackSentence(only)
    : i18n.t("offline.bar.oneConflict");
  return uploaded === null ? what : i18n.t("offline.bar.uploaded", { ...counted(uploaded), what });
}

/**
 * The offline mode's line, in the page's flow under the top bar like the update bar: always there while offline and
 * never dismissable; it leads to Settings, This device. After it, the done line for four seconds, the conflicts until
 * seen, a purge's notice, and a vault's sync paused at a 404. The conflicts name notes: only the signed-in shell
 * (`inShell`) lists them, never the sign-in page or another page outside it.
 */
export default function OfflineBar({ inShell = false }: { inShell?: boolean }) {
  const { t } = useTranslation();
  const offline = useOfflineMode((s) => s.offline);
  const phase = useOfflineMode((s) => s.phase);
  const waiting = useOfflineMode((s) => s.waiting);
  const done = useOfflineMode((s) => s.done);
  const conflicts = useOfflineMode((s) => s.conflicts);
  const purged = useOfflineMode((s) => s.purged);
  const paused = useOfflineMode((s) => s.paused);
  const hasCopy = useOfflineCopy((s) => s.header !== null || s.stored);
  // Signing in again over the app keeps a known person's place; with nobody signed in the sign-in form is the way in.
  const known = useSession((s) => s.user !== null);
  const [signingIn, setSigningIn] = useState(false);
  useTimeout(!offline && done !== null && conflicts.length === 0, 4_000, () => useOfflineMode.getState().seen());

  if (offline && phase !== "online") {
    return (
      <div role="status" aria-label={t("offline.bar.offline")} className={barClass}>
        <Dot />
        <Link to={OFFLINE_SETTINGS} className="min-w-0 flex-1 py-2 pl-1.5 underline-offset-4 hover:underline">
          {offlineSentence(phase, waiting, hasCopy)}
        </Link>
        {phase === "signIn" && known && <BarButton onClick={() => setSigningIn(true)}>{t("offline.bar.signIn")}</BarButton>}
        {signingIn && known && <SignInAgain onClose={() => setSigningIn(false)} />}
      </div>
    );
  }

  if (inShell && conflicts.length > 0) return <ConflictsLine uploaded={done?.uploaded ?? null} />;

  if (done !== null) {
    return (
      <p role="status" aria-label={t("offline.bar.uploadedLabel")} className={`${barClass} py-2`}>
        <Dot />
        <span className="pl-1.5">{t("offline.bar.allUploaded")}</span>
      </p>
    );
  }

  if (purged !== null) {
    return (
      <div role="status" aria-label={t("offline.bar.copy")} className={barClass}>
        <Dot />
        <span className="min-w-0 flex-1 py-2 pl-1.5">{purged.lost > 0 ? t("offline.bar.purgedLost", counted(purged.lost)) : t("offline.bar.purged")}</span>
        <BarButton onClick={() => useOfflineMode.getState().dismissPurged()}>{t("offline.bar.dismiss")}</BarButton>
      </div>
    );
  }

  if (paused) {
    return (
      <div role="status" aria-label={t("offline.bar.pausedLabel")} className={barClass}>
        <Dot />
        <span className="min-w-0 flex-1 py-2 pl-1.5">{t("offline.bar.paused")}</span>
        <BarButton onClick={enginesRetry}>{t("common.tryAgain")}</BarButton>
      </div>
    );
  }
  return null;
}

/** Conflict copies the uploads made: Open goes to the copy, or lists them when there are several. */
function ConflictsLine({ uploaded }: { uploaded: number | null }) {
  const { t } = useTranslation();
  const conflicts = useOfflineMode((s) => s.conflicts);
  const [listing, setListing] = useState(false);
  const vaults = useVaults();
  const navigate = useShellNavigate();
  const open = (c: (typeof conflicts)[number]) => {
    const name = vaults.data?.find((v) => v.id === c.vault)?.name;
    if (name !== undefined) navigate(noteUrl(`/${name}/${c.copy}`));
    useOfflineMode.getState().seen();
  };
  return (
    <div role="status" aria-label={t("offline.bar.changedElsewhere")} className={barClass}>
      <Dot />
      <span className="min-w-0 flex-1 py-2 pl-1.5">{conflictSentence(uploaded, conflicts.length, conflicts[0])}</span>
      <BarButton onClick={() => (conflicts.length === 1 ? open(conflicts[0]!) : setListing(!listing))}>{t("common.open")}</BarButton>
      <BarButton onClick={() => useOfflineMode.getState().seen()}>{t("offline.bar.dismiss")}</BarButton>
      {listing && (
        <ul className="basis-full pb-2 pl-3.5">
          {conflicts.map((c) => (
            <li key={`${c.vault}\n${c.copy}`}>
              <button type="button" onClick={() => open(c)} className="min-h-11 text-left text-accent-text underline-offset-4 hover:underline">
                {c.copy}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * Sign in again over the app (§3a): the note, the place and the unlocked copy stay, and the upload starts at once.
 * The sign-in page's password field, the username known and given to password managers as a hidden field.
 */
function SignInAgain({ onClose }: { onClose(): void }) {
  const { t } = useTranslation();
  // Shown only while the person is known (the bar's rule): their own name.
  const username = useSession((s) => s.user?.username ?? "");
  const queryClient = useQueryClient();
  const [password, setPassword] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <ConfirmTyped
      onTop
      title={t("offline.bar.signInAgain")}
      text={t("offline.bar.sessionEnded", { username })}
      action={t("offline.bar.signIn")}
      pending={pending}
      error={error}
      password={password}
      onPasswordChange={setPassword}
      onConfirm={async () => {
        setPending(true);
        setError(null);
        try {
          await endPendingSignOut();
          // The session lasts as the copy's last sign-in here chose.
          const remember = useOfflineCopy.getState().header?.idleMs === REMEMBERED_IDLE_MS;
          const view = await call(api.POST("/api/session", { body: { username, password, remember } }));
          queryClient.setQueryData(["session"], view);
          useSession.getState().signedIn(view);
          useOfflineMode.getState().signedIn();
          void signedInAgain(username, password);
          onClose();
        } catch (e) {
          setError(errorText(e));
          setPending(false);
        }
      }}
      onClose={onClose}
    >
      <input type="text" name="username" autoComplete="username" value={username} readOnly hidden />
    </ConfirmTyped>
  );
}

/** The sidebar's mark beside the vault name while offline: one tap to Settings, This device. */
export function OfflineMark() {
  const { t } = useTranslation();
  const offline = useOfflineMode((s) => s.offline);
  if (!offline) return null;
  return (
    <Link
      to={OFFLINE_SETTINGS}
      aria-label={t("offline.bar.markLabel")}
      title={t("offline.bar.markTitle")}
      className="flex size-11 flex-none items-center justify-center rounded-[10px] text-muted hover:text-text focus-visible:outline-2 focus-visible:outline-accent"
    >
      <CloudOff size={18} aria-hidden />
    </Link>
  );
}
