// SPDX-License-Identifier: AGPL-3.0-or-later
import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import { api, call } from "../api/client";
import { errorText } from "../api/error-text";
import { atLeast, levelOf, useVaults } from "../api/notes";
import type { components } from "../api/schema";
import { FormError, labelClass, primaryButtonClass, secondaryButtonClass } from "../components/form";
import { timeText } from "../components/Sheet";
import { CopyButton } from "../components/shownOnce";
import { useDialog } from "../hooks/useDialog";
import { ExpiryPicker } from "../routes/accessForm";
import RevokeDialog from "../routes/RevokeDialog";
import { maintainSentence } from "../routes/rights";

/** What to add in BRAT; when the plugin is in Obsidian's community directory, the dialog says to search for it there. */
export const pluginRepo = "SCAI-NGO/kumbu-obsidian";

const copyClass = "min-h-11 flex-none rounded-[10px] border border-line px-3 text-sm font-medium text-text-body focus-visible:outline-2 focus-visible:outline-accent";

type ApiKey = components["schemas"]["ApiKeyView"];

/** "9:41": minutes and seconds left, never below 0:00. */
function left(ms: number) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

/**
 * Pairing a vault with Obsidian (sync spec §3): the plugin and the server to type in, how long the device's key
 * lasts, and a code valid once for ten minutes, which the plugin exchanges for that key. The code lives in this
 * component only; a new one is asked for on opening, on "New code" and when the expiry changes. Requests go one at a
 * time, and only the newest answer is shown: each code replaces the one before, so an older answer is dead already.
 * The countdown runs from when the answer came, by the seconds the server gave, not by this browser's clock.
 */
export default function ConnectObsidianDialog({ vault, onClose }: { vault: string; onClose(): void }) {
  const { t } = useTranslation();
  const id = useId();
  const dialog = useDialog<HTMLDivElement>(onClose);
  // Others reach a shared vault, and a device there needs a plugin that knows them (collab design §10.2): the server
  // refuses an older one when it redeems, and the code stays usable. Until the list is in, no code is asked for.
  const vaults = useVaults();
  const entry = vaults.data?.find((v) => v.name === vault);
  const shared = entry?.shared === true || entry?.owner != null;
  const server = window.location.origin;
  const [expiresInDays, setExpiresInDays] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const [code, setCode] = useState<{ code: string; deadline: number } | null>(null);
  const [pending, setPending] = useState(0);
  const [error, setError] = useState<unknown>(null);
  const queue = useRef<Promise<void>>(Promise.resolve());
  // Pairing again leaves the old device's key in place; whether it was replaced only the person knows. Keys are listed
  // by the name the caller sees the vault under, as this dialog's vault is. Unreadable keys leave the list out.
  const keys = useQuery({ queryKey: ["keys"], queryFn: () => call(api.GET("/api/keys")) });
  const devices = (keys.data ?? []).filter(
    (k) => k.kind === "device" && Object.hasOwn(k.vaults, vault) && k.revokedAt === null && (k.expiresAt === null || new Date(k.expiresAt).getTime() > now),
  );
  const [revoking, setRevoking] = useState<ApiKey | null>(null);
  const latest = useRef(0);

  const mutate = useCallback(
    (days: number) => {
      const n = ++latest.current;
      setPending((p) => p + 1);
      queue.current = queue.current.then(async () => {
        try {
          const answer = await call(api.POST("/api/vaults/{vault}/pairing", { params: { path: { vault } }, body: { expiresInDays: days === 0 ? null : days } }));
          if (n !== latest.current) return;
          setError(null);
          setCode({ code: answer.code, deadline: Date.now() + Number(answer.expiresIn) * 1000 });
          setNow(Date.now());
        } catch (e) {
          if (n === latest.current) setError(e);
        } finally {
          setPending((p) => p - 1);
        }
      });
    },
    [vault],
  );

  const asking = !!entry;
  useEffect(() => {
    if (asking) mutate(expiresInDays);
  }, [asking, mutate, expiresInDays]);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const isPending = pending > 0;
  const remaining = code ? code.deadline - now : 0;
  const valid = code !== null && !isPending && remaining > 0;

  return (
    <div className="absolute inset-0 z-40 flex items-end justify-center bg-black/55 sm:items-center">
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        className="k-sheet flex max-h-full w-full max-w-md flex-col gap-4 overflow-y-auto rounded-t-[16px] border border-line bg-surface p-4 pb-[max(20px,env(safe-area-inset-bottom))] sm:rounded-[16px]"
      >
        <div>
          <h2 id={`${id}-title`} className="text-[1.375rem] font-bold break-words text-text">
            {t("shell.obsidian.title", { vault })}
          </h2>
          <p className="mt-1 text-text-body">{t("shell.obsidian.lead")}</p>
        </div>

        <ol className="flex flex-col gap-3 text-text-body">
          <li className="flex flex-col gap-1.5">
            <p>
              <Trans i18nKey="shell.obsidian.step1" components={{ n: <span className="font-medium text-text" /> }} />
            </p>
            <div className="flex items-center gap-2">
              <code className="min-w-0 flex-1 truncate rounded-[10px] border border-line bg-surface-2 px-3 py-2.5 font-mono text-sm text-text">{pluginRepo}</code>
              <CopyButton value={pluginRepo} label={t("common.copy")} name={t("shell.obsidian.copyPlugin")} className={copyClass} onResult={() => {}} />
            </div>
          </li>
          <li className="flex flex-col gap-1.5">
            <p>
              <Trans i18nKey="shell.obsidian.step2" components={{ n: <span className="font-medium text-text" /> }} />
            </p>
            <div className="flex items-center gap-2">
              <code className="min-w-0 flex-1 truncate rounded-[10px] border border-line bg-surface-2 px-3 py-2.5 font-mono text-sm text-text">{server}</code>
              <CopyButton value={server} label={t("common.copy")} name={t("shell.obsidian.copyServer")} className={copyClass} onResult={() => {}} />
            </div>
          </li>
          <li className="flex flex-col gap-1.5">
            <p>
              <Trans i18nKey="shell.obsidian.step3" components={{ n: <span className="font-medium text-text" /> }} />
            </p>
            <div className="flex flex-col items-center gap-1 rounded-[12px] border border-line bg-surface-2 p-4">
              {shared && (
                <p className="text-center text-sm text-text-body">
                  {t("shell.obsidian.shared", { vault })}
                </p>
              )}
              {valid ? (
                <>
                  <p className={labelClass}>{t("shell.obsidian.code")}</p>
                  <p className="font-mono text-[2rem] font-bold tracking-[0.12em] text-text">{code.code}</p>
                  <CopyButton value={code.code} label={t("common.copy")} name={t("shell.obsidian.copyCode")} className={copyClass} onResult={() => {}} />
                  <p className="text-sm text-muted">{t("shell.obsidian.validFor", { left: left(remaining) })}</p>
                </>
              ) : (
                isPending && <p className="text-sm text-muted">{t("shell.obsidian.asking")}</p>
              )}
              {error !== null && !isPending && <FormError>{errorText(error)}</FormError>}
              <button type="button" onClick={() => mutate(expiresInDays)} disabled={isPending || !asking} className={`${secondaryButtonClass} mt-1`}>
                {t("shell.obsidian.newCode")}
              </button>
            </div>
          </li>
        </ol>

        <ExpiryPicker value={expiresInDays} onChange={setExpiresInDays}>
          {t("shell.obsidian.expiry")}
        </ExpiryPicker>

        {/* A device is the person themself in Obsidian: the server pairs it as maintain. */}
        {entry && !atLeast(levelOf(entry), "maintain") ? (
          <p className="text-sm text-text-body">
            {t("shell.obsidian.role", { vault, role: t(`shell.obsidian.level.${levelOf(entry)}`) })}
          </p>
        ) : (
          <p className="text-sm text-warning">{t("shell.obsidian.maintain")} {maintainSentence}</p>
        )}

        {devices.length > 0 && (
          <div className="flex flex-col gap-2 text-sm text-text-body">
            <ul className="flex flex-col gap-2">
              {devices.map((key) => (
                <li key={key.id} className="flex items-center justify-between gap-3">
                  <p className="min-w-0 break-words">
                    <Trans
                      i18nKey={key.lastUsedAt ? "shell.obsidian.connectedUsed" : "shell.obsidian.connectedNever"}
                      values={{ name: key.name, when: key.lastUsedAt ? timeText(key.lastUsedAt) : "" }}
                      components={{ name: <span className="font-medium text-text" /> }}
                    />
                  </p>
                  <button type="button" onClick={() => setRevoking(key)} aria-label={t("shell.obsidian.revokeName", { name: key.name })} className={`${secondaryButtonClass} flex-none`}>
                    {t("shell.obsidian.revoke")}
                  </button>
                </li>
              ))}
            </ul>
            <p>{t("shell.obsidian.revokeOnly")}</p>
          </div>
        )}

        <p className="text-sm text-muted">
          {t("shell.obsidian.keys", { vault, device: `<${t("shell.obsidian.device")}>` })}
        </p>

        <button type="button" onClick={onClose} className={primaryButtonClass}>
          {t("common.done")}
        </button>
      </div>
      {revoking && <RevokeDialog apiKey={revoking} onClose={() => setRevoking(null)} />}
    </div>
  );
}
