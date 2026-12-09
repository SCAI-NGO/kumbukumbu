// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { TFunction } from "i18next";
import { Download, EyeOff, Fingerprint, KeyRound, Lock, Monitor, ShieldAlert } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import { Link, useLocation } from "react-router-dom";
import { api, call } from "../../api/client";
import { errorText } from "../../api/error-text";
import { useVaults } from "../../api/notes";
import { usePreferences } from "../../attachments/downloadFiles";
import ConfirmTyped from "../../components/ConfirmTyped";
import { dangerButtonClass, dangerGhostButtonClass, FormError, primaryButtonClass, secondaryButtonClass } from "../../components/form";
import type { DataItem } from "../../components/list/items";
import { StatusPill } from "../../components/list/ListRow";
import ListView from "../../components/list/ListView";
import { PasswordField } from "../../components/PasswordField";
import { RecoveryKeyReveal } from "../../components/RecoveryKeyReveal";
import { useMarkDiscreet } from "../../discreet/api";
import SetPinDialog from "../../discreet/SetPinDialog";
import { useDiscreet } from "../../discreet/state";
import { formatLocale } from "../../i18n/i18n";
import { ago } from "../../note/AgentBanner";
import { date } from "../dates";
import ChangePasswordDialog from "./ChangePasswordDialog";
import { Confirm } from "./DeviceCopies";
import { mayHaveGoneThrough, useReencrypt } from "./reencrypt";
import { Row, rowButtonClass, RowDialog } from "./Row";
import { Done } from "./Section";
import { useStepUp } from "../../twoFactor/stepUp";

/** When the password was set and the recovery key made: dates, never either. */
const useCredentials = () => useQuery({ queryKey: ["credentials"], queryFn: () => call(api.GET("/api/account/credentials")) });

export function PasswordRow() {
  const { t } = useTranslation();
  const credentials = useCredentials();
  const [changing, setChanging] = useState(false);
  const changed = credentials.data?.passwordChangedAt;
  return (
    <Row
      icon={Lock}
      title={t("settings.password.title")}
      status={changed ? t("settings.password.changed", { date: date(changed) }) : undefined}
      action={
        <button type="button" onClick={() => setChanging(true)} className={rowButtonClass}>
          {t("settings.password.change")}
        </button>
      }
    >
      {changing && <ChangePasswordDialog onClose={() => setChanging(false)} />}
    </Row>
  );
}

export function PasskeysRow() {
  const { t } = useTranslation();
  return <Row icon={Fingerprint} title={t("settings.passkeys.title")} later status={t("settings.passkeys.status")} />;
}

/** A session within the last few minutes is in use now: its last use is kept to the minute. */
const ACTIVE_NOW_MS = 5 * 60_000;

const activeText = (t: TFunction, iso: string, now = Date.now()) =>
  now - Date.parse(iso) < ACTIVE_NOW_MS ? t("settings.sessions.activeNow") : t("settings.sessions.lastActive", { ago: ago(iso, now) });

/**
 * The signed-in sessions as rows (UX package spec §11.9): the device, when it was last active, "This device" for this
 * one, and "Sign out" for every other. This one signs out from the account menu, which asks about the copy here.
 */
export function SessionsList() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const sessions = useQuery({ queryKey: ["sessions"], queryFn: () => call(api.GET("/api/sessions")) });
  const [confirming, setConfirming] = useState(false);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["sessions"] });
  const endOne = useMutation({ mutationFn: (id: string) => call(api.POST("/api/sessions/{id}/end", { params: { path: { id } } })), onSettled: refresh });
  const endOthers = useMutation({
    mutationFn: () => call(api.POST("/api/sessions/end-others")),
    onSuccess: () => setConfirming(false),
    onSettled: refresh,
  });
  const others = sessions.data?.filter((s) => !s.current).length ?? 0;
  const items = (sessions.data ?? []).map(
    (s): DataItem => ({
      id: s.id,
      icon: Monitor,
      title: s.device ?? t("settings.sessions.aBrowser"),
      meta: activeText(t, s.lastActiveAt),
      // Not a status to filter by: there is one such session, and it is this one.
      badge: s.current ? <StatusPill label={t("settings.sessions.thisDevice")} tone="neutral" /> : undefined,
      primaryAction: s.current ? undefined : { label: t("settings.sessions.signOut"), disabled: endOne.isPending, onSelect: () => endOne.mutate(s.id) },
    }),
  );
  return (
    <>
      <ListView
        title={t("settings.sessions.title")}
        things={t("settings.sessions.things")}
        items={items}
        searchFrom={8}
        empty={sessions.data ? t("settings.sessions.empty") : ""}
        action={
          others > 0 && (
            <button type="button" onClick={() => (endOthers.reset(), setConfirming(true))} className={rowButtonClass}>
              {t("settings.sessions.signOutOthers")}
            </button>
          )
        }
      />
      {sessions.isError && <FormError>{errorText(sessions.error)}</FormError>}
      {endOne.isError && <FormError>{errorText(endOne.error)}</FormError>}
      {endOthers.isSuccess && (
        <Done>{t("settings.sessions.ended")}</Done>
      )}
      {confirming && (
        <Confirm
          title={t("settings.sessions.confirmTitle")}
          text={t("settings.sessions.confirmText")}
          action={t("settings.sessions.confirmAction", { count: others, n: others.toLocaleString(formatLocale()) })}
          busy={endOthers.isPending}
          error={endOthers.isError ? errorText(endOthers.error) : null}
          onConfirm={() => endOthers.mutate()}
          onClose={() => setConfirming(false)}
        />
      )}
    </>
  );
}

export function RecoveryRow() {
  const { t } = useTranslation();
  const credentials = useCredentials();
  const [making, setMaking] = useState(false);
  const [replaced, setReplaced] = useState(false);
  const made = credentials.data?.recoveryKeyMadeAt;
  return (
    <Row
      icon={KeyRound}
      title={t("settings.recovery.title")}
      status={made ? t("settings.recovery.statusMade", { date: date(made) }) : t("settings.recovery.status")}
      action={
        <button type="button" onClick={() => (setReplaced(false), setMaking(true))} className={rowButtonClass}>
          {t("settings.recovery.make")}
        </button>
      }
    >
      {replaced && <Done>{t("settings.recovery.replaced")}</Done>}
      {making && (
        <RecoveryKeyDialog
          onClose={() => setMaking(false)}
          onDone={() => {
            setMaking(false);
            setReplaced(true);
          }}
        />
      )}
    </Row>
  );
}

function RecoveryKeyDialog({ onClose, onDone }: { onClose(): void; onDone(): void }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [password, setPassword] = useState("");
  // The new key lives here, in component state only, until the reveal is done.
  const [recoveryKey, setRecoveryKey] = useState<string | null>(null);
  const regenerate = useMutation({
    mutationFn: () => call(api.POST("/api/recovery-key", { body: { currentPassword: password } })),
    // The result carries the recovery key: it goes into component state, not the client-wide mutation cache.
    gcTime: 0,
    onSuccess: (view) => {
      setPassword("");
      setRecoveryKey(view.recoveryKey);
      void queryClient.invalidateQueries({ queryKey: ["credentials"] });
    },
  });
  if (recoveryKey)
    return (
      // Shown once: neither Esc nor Cancel closes the dialog before it is stored.
      <RowDialog title={t("settings.recovery.newKey")} onSubmit={() => {}}>
        <RecoveryKeyReveal
          value={recoveryKey}
          onContinue={() => {
            regenerate.reset();
            setRecoveryKey(null);
            onDone();
          }}
        />
      </RowDialog>
    );
  return (
    <RowDialog title={t("settings.recovery.dialogTitle")} onSubmit={() => password && !regenerate.isPending && regenerate.mutate()} onClose={onClose} busy={regenerate.isPending}>
      <p className="text-text-body">{t("settings.recovery.explain")}</p>
      <PasswordField label={t("settings.currentPassword")} value={password} onChange={setPassword} autoComplete="current-password" />
      {regenerate.isError && <FormError>{errorText(regenerate.error)}</FormError>}
      <div className="flex gap-3">
        <button type="button" onClick={onClose} className={`${secondaryButtonClass} flex-1`}>
          {t("common.cancel")}
        </button>
        <button type="submit" disabled={regenerate.isPending || !password} className={`${primaryButtonClass} flex-1`}>
          {t("settings.recovery.makeButton")}
        </button>
      </div>
    </RowDialog>
  );
}

export function ReencryptRow() {
  const { t } = useTranslation();
  const [asking, setAsking] = useState(false);
  const [done, setDone] = useState(false);
  return (
    <Row
      icon={ShieldAlert}
      title={t("settings.reencrypt.title")}
      danger
      status={<Trans i18nKey="settings.reencrypt.status" components={{ page: <Link to="/settings/vaults" className="text-accent-text underline underline-offset-2" /> }} />}
      action={
        <button type="button" onClick={() => (setDone(false), setAsking(true))} className={dangerGhostButtonClass}>
          {t("settings.reencrypt.button")}
        </button>
      }
    >
      {done && <Done>{t("settings.reencrypt.done")}</Done>}
      {asking && (
        <ReencryptDialog
          onClose={() => setAsking(false)}
          onDone={() => {
            setAsking(false);
            setDone(true);
          }}
        />
      )}
    </Row>
  );
}

function ReencryptDialog({ onClose, onDone }: { onClose(): void; onDone(): void }) {
  const { t } = useTranslation();
  const [password, setPassword] = useState("");
  // As for a new recovery key: the key lives in component state only, until the reveal is done.
  const [recoveryKey, setRecoveryKey] = useState<string | null>(null);
  const { reencrypt, letSessionGo } = useReencrypt((key) => {
    setPassword("");
    setRecoveryKey(key);
  });
  if (recoveryKey)
    return (
      <RowDialog title={t("settings.reencrypt.newKeys")} onSubmit={() => {}}>
        <RecoveryKeyReveal
          value={recoveryKey}
          onContinue={() => {
            reencrypt.reset();
            setRecoveryKey(null);
            letSessionGo();
            onDone();
          }}
        />
      </RowDialog>
    );
  return (
    <RowDialog
      title={t("settings.reencrypt.ask")}
      alert
      onSubmit={() => password && !reencrypt.isPending && reencrypt.mutate(password)}
      onClose={reencrypt.isPending ? undefined : onClose}
      busy={reencrypt.isPending}
    >
      <p className="text-text-body">
        {t("settings.reencrypt.explain")}
      </p>
      <PasswordField label={t("settings.currentPassword")} value={password} onChange={setPassword} autoComplete="current-password" />
      {reencrypt.isError && (
        <FormError>
          {errorText(reencrypt.error)}
          {mayHaveGoneThrough(reencrypt.error) && ` ${t("settings.reencrypt.goneThrough")}`}
        </FormError>
      )}
      <div className="flex gap-3">
        <button type="button" disabled={reencrypt.isPending} onClick={onClose} className={`${secondaryButtonClass} flex-1`}>
          {t("common.cancel")}
        </button>
        <button type="submit" disabled={reencrypt.isPending || !password} className={`${dangerButtonClass} flex-1`}>
          {reencrypt.isPending ? t("settings.reencrypt.busy") : t("settings.reencrypt.title")}
        </button>
      </div>
    </RowDialog>
  );
}

/**
 * The same for everyone (discreet spec §3.1), so that it tells nobody whether a PIN or discreet vaults exist: the way
 * to set or change the PIN, and no "PIN set" pill. Only while the discreet vaults are shown, a switch per vault marks
 * it, the vault Skills excepted.
 */
export function DiscreetRow() {
  const { t } = useTranslation();
  const [setting, setSetting] = useState(false);
  const [set, setSet] = useState(false);
  const revealed = useDiscreet((s) => s.revealed);
  const { hash } = useLocation();
  const row = useRef<HTMLDivElement>(null);
  // More vaults… links here (`/settings/account/privacy#discreet-vaults`), as the install hint does to its section.
  useEffect(() => {
    if (hash === "#discreet-vaults") row.current?.scrollIntoView?.({ block: "start" });
  }, [hash]);
  return (
    <div ref={row}>
      <Row
        icon={EyeOff}
        title={t("settings.discreet.title")}
        anchor="discreet-vaults"
        status={t("settings.discreet.status")}
        action={
          <button
            type="button"
            onClick={() => {
              setSet(false);
              setSetting(true);
            }}
            className={rowButtonClass}
          >
            {t("settings.discreet.setPin")}
          </button>
        }
      >
        {revealed && <DiscreetSwitches />}
        {set && <Done>{t("settings.discreet.pinSet")}</Done>}
        {setting && (
          <SetPinDialog
            onDone={() => {
              setSetting(false);
              setSet(true);
            }}
            onClose={() => setSetting(false)}
          />
        )}
      </Row>
    </div>
  );
}

/** A switch per vault, while the mode is on; a vault marked now stays shown until it ends. */
function DiscreetSwitches() {
  const { t } = useTranslation();
  const vaults = useVaults();
  const mark = useMarkDiscreet();
  const listed = vaults.data?.filter((v) => v.kind !== "skills") ?? [];
  return (
    <>
      <p className="text-text-body">{t("settings.discreet.marked")}</p>
      {listed.length > 0 && (
        <ul aria-label={t("settings.discreet.title")} className="flex flex-col gap-1">
          {listed.map((vault) => (
            <li key={vault.name}>
              <label className="flex min-h-11 items-center gap-3 text-text">
                <span className="min-w-0 flex-1 break-words">{vault.name}</span>
                <span className="text-sm text-muted" aria-hidden>
                  {t("settings.discreet.discreet")}
                </span>
                <input
                  type="checkbox"
                  role="switch"
                  aria-label={t("settings.discreet.switch", { vault: vault.name })}
                  checked={!!vault.discreet}
                  disabled={mark.isPending}
                  onChange={(e) => mark.mutate({ vault: vault.name, discreet: e.target.checked })}
                  className="size-5 shrink-0 accent-discreet"
                />
              </label>
            </li>
          ))}
        </ul>
      )}
      {mark.isError && <FormError>{errorText(mark.error)}</FormError>}
    </>
  );
}

/**
 * Whether several files downloaded at once (the gallery's ZIP) need the password, as an export does. On by default;
 * turning it off takes the password (a stolen session alone can't), turning it back on none. One file never needs it.
 */
export function DownloadsRow() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const preferences = usePreferences();
  const [asking, setAsking] = useState(false);
  // Read through the closure, not passed as the mutation's variables, which the mutation cache would keep.
  const stepUp = useStepUp();
  const set = useMutation({
    mutationFn: (ask: boolean) =>
      call(api.PUT("/api/account/preferences", { body: ask ? { askPasswordForDownloads: true } : { askPasswordForDownloads: false, ...stepUp.body } })),
    onSuccess: (view) => {
      queryClient.setQueryData(["preferences"], view);
      stepUp.setValue("");
      setAsking(false);
    },
  });
  const on = preferences.data?.askPasswordForDownloads ?? true;
  const close = () => {
    set.reset();
    stepUp.setValue("");
    setAsking(false);
  };

  return (
    <Row
      icon={Download}
      title={t("settings.downloads.title")}
      status={t("settings.downloads.status")}
      action={
        <input
          type="checkbox"
          role="switch"
          aria-label={t("settings.downloads.title")}
          checked={on}
          disabled={!preferences.data || set.isPending}
          onChange={(e) => (e.target.checked ? set.mutate(true) : setAsking(true))}
          className="size-5 flex-none accent-accent"
        />
      }
    >
      {preferences.isError && <FormError>{errorText(preferences.error)}</FormError>}
      {set.isError && !asking && <FormError>{errorText(set.error)}</FormError>}
      {asking && (
        <ConfirmTyped
          title={t("settings.downloads.confirmTitle")}
          text={t("settings.downloads.confirmText")}
          action={t("settings.downloads.turnOff")}
          pending={set.isPending}
          error={set.isError ? errorText(set.error) : null}
          stepUp={stepUp}
          onConfirm={() => set.mutate(false)}
          onClose={close}
        />
      )}
    </Row>
  );
}
