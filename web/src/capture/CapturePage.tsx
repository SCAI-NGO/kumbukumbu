// SPDX-License-Identifier: AGPL-3.0-or-later
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useLocation } from "react-router-dom";
import { errorText } from "../api/error-text";
import { atLeast, levelOf, useVaults } from "../api/notes";
import { callerZone } from "../calendar/preferences";
import { sizeText } from "../components/Sheet";
import { FormError, inputClass, labelClass, primaryButtonClass, secondaryButtonClass } from "../components/form";
import { formatLocale } from "../i18n/i18n";
import { useOpenNote } from "../shell/openInPane";
import { keepsChoices } from "../state/deviceChoices";
import WindowFrame from "../windows/WindowFrame";
import { CAPTURE_CACHE, CAPTURE_VAULT as KEY, dropShare, fileOf, MAX_SHARE_BYTES, MAX_SHARES, sharesIn, type Shared } from "./shares";
import { saveShare } from "./save";
import { recentTargets, rememberTarget, type Target } from "./targets";
import TargetPicker, { offeredTargets, targetName, useVaultTree } from "./TargetPicker";

const remembered = (): string | null => {
  try {
    const raw = localStorage.getItem(KEY);
    return raw === null ? null : (JSON.parse(raw) as string);
  } catch {
    return null;
  }
};

/** Not a discreet vault, whose name never goes into storage: chosen, it holds for the page. */
const remember = (vault: string) => {
  if (!keepsChoices(vault)) return;
  try {
    localStorage.setItem(KEY, JSON.stringify(vault));
  } catch {
    // A private window: asked again next time.
  }
};

type State = { kind: "loading" } | { kind: "waiting"; shares: Shared[] } | { kind: "saving"; shares: Shared[] } | { kind: "saved"; vault: string; path: string } | { kind: "failed"; shares: Shared[]; error: unknown } | { kind: "discarded" };

/**
 * `/capture` (ADR 0124, 0162): what another app shared to Kumbu² through the share target, kept by the worker until
 * here. It shows what came and saves only when she presses Save, into the vault she picks of those she may write (the
 * one chosen last preselected) and the note there she picks (ADR 0169; the one used last preselected, else Inbox.md):
 * text and links as a line at its end, files into Inbox/. Saving on a tap alone keeps a form another site posts here
 * from writing into her vault.
 */
export default function CapturePage() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const openNote = useOpenNote();
  const vaults = useVaults();
  const id = useId();
  const writable = (vaults.data ?? []).filter((v) => !v.pending && atLeast(levelOf(v), "write")).map((v) => v.name);
  const [state, setState] = useState<State>({ kind: "loading" });
  const [chosen, setChosen] = useState<string | null>(remembered);
  const vault = chosen && writable.includes(chosen) ? chosen : (writable[0] ?? null);
  // Her pick holds for the vault it was made in; until then the vault's last target still there, else its Inbox.
  const [picked, setPicked] = useState<{ vault: string; target: Target } | null>(null);
  const root = useVaultTree(vault);
  const last = vault && root ? offeredTargets(vault, root)[0] : undefined;
  const target: Target = picked && picked.vault === vault ? picked.target : last ? { kind: "note", path: last } : { kind: "inbox" };
  // Until the vault's remembered notes are checked against its tree, the preselection could change under her thumb.
  const checking = !!vault && !root && recentTargets(vault).length > 0;
  const started = useRef(false);
  const full = new URLSearchParams(useLocation().search).has("full");

  const save = async (shares: Shared[], to: string, into: Target) => {
    setState({ kind: "saving", shares });
    const origin = window.location.origin;
    try {
      const cache = await caches.open(CAPTURE_CACHE);
      const zone = await callerZone(queryClient);
      let path = `/${to}`;
      for (const share of shares) {
        path = await saveShare(share, to, into, (i) => fileOf(cache, share.id, i, origin), new Date(), zone);
        // Made by this share, the new note is the next one's, and Try again's, to add to, under the path the server
        // answered. A share of files alone made none.
        if (into.kind === "new" && path.toLowerCase() === `/${to}/${into.path}`.toLowerCase()) {
          into = { kind: "note", path: path.slice(to.length + 2) };
          setPicked({ vault: to, target: into });
        }
        await dropShare(cache, share, origin);
      }
      remember(to);
      if (into.kind !== "inbox") rememberTarget(to, into.path);
      void queryClient.invalidateQueries({ queryKey: ["tree", to] });
      setState({ kind: "saved", vault: to, path });
    } catch (error) {
      // What is saved is gone from the cache; the rest waits for Try again.
      // A note picked that is gone, or a name taken meanwhile, shows in the rows as the vault has it now.
      void queryClient.invalidateQueries({ queryKey: ["tree", to] });
      const left = await caches.open(CAPTURE_CACHE).then((c) => sharesIn(c, window.location.origin)).catch(() => shares);
      setState({ kind: "failed", shares: left, error });
    }
  };

  // Once, with the vaults known: what waits, shown until she saves or discards it.
  useEffect(() => {
    if (started.current || !vaults.data) return;
    started.current = true;
    void caches
      .open(CAPTURE_CACHE)
      .then((c) => sharesIn(c, window.location.origin))
      .catch(() => [])
      .then((shares) => setState({ kind: "waiting", shares }));
  }, [vaults.data]);

  const shares = state.kind === "waiting" || state.kind === "saving" || state.kind === "failed" ? state.shares : [];
  const choice = (
    <div className="flex flex-col gap-1">
      <label htmlFor={`${id}-vault`} className={labelClass}>
        {t("capture.goesTo")}
      </label>
      <select
        id={`${id}-vault`}
        value={vault ?? ""}
        onChange={(e) => {
          setChosen(e.target.value);
          setPicked(null);
          if (state.kind === "saved") remember(e.target.value);
        }}
        className={inputClass}
      >
        {writable.map((name) => (
          <option key={name} value={name}>
            {name}
          </option>
        ))}
      </select>
    </div>
  );

  return (
    <WindowFrame kind="light" title={t("capture.title")}>
      <div className="mx-auto flex max-w-xl flex-col gap-4 px-3 py-3 lg:px-4">
        {full && state.kind !== "saved" && state.kind !== "discarded" && <FormError>{t("capture.full", { count: MAX_SHARES, size: `${(MAX_SHARE_BYTES / 1024 / 1024).toLocaleString(formatLocale())} MB` })}</FormError>}
        {state.kind === "loading" ? (
          <p className="text-muted">{t("common.loading")}</p>
        ) : state.kind === "saved" ? (
          <>
            <p role="status" className="text-text">
              {t("capture.saved", { vault: state.vault, name: state.path.split("/").slice(2).join("/") })}
            </p>
            <button type="button" onClick={() => openNote(state.path)} className={primaryButtonClass}>
              {t("capture.open")}
            </button>
            {writable.length > 1 && choice}
          </>
        ) : shares.length === 0 ? (
          <p className="text-text-body">{t("capture.nothing")}</p>
        ) : (
          <>
            <ul className="flex flex-col gap-2">
              {shares.map((s) => (
                <li key={s.id} className="rounded-[12px] border border-line bg-surface-2 px-3 py-2 text-sm">
                  {s.title && <p className="font-medium text-text">{s.title}</p>}
                  {s.text && <p className="break-words whitespace-pre-wrap text-text-body">{s.text}</p>}
                  {s.url && <p className="truncate font-mono text-[0.75rem] text-muted">{s.url}</p>}
                  {s.files.map((f, i) => (
                    <p key={i} className="truncate font-mono text-[0.75rem] text-muted">
                      {`${f.name} · ${sizeText(f.size)}`}
                    </p>
                  ))}
                </li>
              ))}
            </ul>
            {writable.length === 0 ? (
              <FormError>{t("capture.noVault")}</FormError>
            ) : (
              <>
                {choice}
                {vault && <TargetPicker key={vault} vault={vault} value={target} onChange={(next) => setPicked({ vault, target: next })} />}
                {state.kind === "failed" && <FormError>{errorText(state.error)}</FormError>}
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      void caches
                        .open(CAPTURE_CACHE)
                        .then((c) => Promise.all(shares.map((s) => dropShare(c, s, window.location.origin))))
                        .finally(() => setState({ kind: "discarded" }))
                    }
                    disabled={state.kind === "saving"}
                    className={secondaryButtonClass}
                  >
                    {t("capture.discard")}
                  </button>
                  <button
                    type="button"
                    onClick={() => vault && void save(shares, vault, target)}
                    disabled={state.kind === "saving" || !vault || checking}
                    className={primaryButtonClass}
                  >
                    {state.kind === "failed" ? t("capture.retry") : t("capture.saveTo", { vault, note: targetName(target, t("capture.inbox")) })}
                  </button>
                </div>
              </>
            )}
          </>
        )}
      </div>
    </WindowFrame>
  );
}
