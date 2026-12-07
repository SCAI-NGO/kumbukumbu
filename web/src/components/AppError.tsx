// SPDX-License-Identifier: AGPL-3.0-or-later
import { Component, useEffect, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useRouteError } from "react-router-dom";
import { keepUseAcrossReload } from "../api/use";
import { forgetLastNote } from "../shell/lastNote";
import { useSession } from "../state/session";
import { AuthScreen, primaryButtonClass, secondaryButtonClass } from "./form";

/** Indirect, so tests can watch it: jsdom's `location.reload` can't be replaced. */
export const page = { reload: () => window.location.reload(), open: (url: string) => window.location.assign(url) };

/**
 * Set for the one automatic reload after an update, so a chunk that is still missing afterwards shows the page
 * instead of reloading forever. A flag only, nothing of the app's content. Cleared by the next navigation that works.
 */
export const RELOADED = "kumbu.reloaded";

export function forgetReload() {
  try {
    sessionStorage.removeItem(RELOADED);
  } catch {
    // Storage blocked: there is no flag to forget.
  }
}

/** The browsers' words for a lazy chunk that isn't there (Chrome, Firefox, Safari): after a redeploy, typically. */
const chunkMissing = /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed/i;

function isChunkMissing(error: unknown) {
  return error instanceof Error && chunkMissing.test(error.message);
}

/** Answers whether to reload on its own now, and notes that it did; without storage, never (no loop). */
function reloadOnce() {
  try {
    if (sessionStorage.getItem(RELOADED)) return false;
    sessionStorage.setItem(RELOADED, "1");
    return true;
  } catch {
    return false;
  }
}

/** The route error page: a part of the app that failed to load (an old chunk after an update) or to render. */
export function RouteError() {
  const { t } = useTranslation();
  const error = useRouteError();

  useEffect(() => {
    if (isChunkMissing(error) && reloadOnce()) {
      keepUseAcrossReload();
      page.reload();
    }
  }, [error]);

  // A page that failed to render may be the note the app starts in: the way out starts at the vaults, without it.
  const userId = useSession((s) => s.user?.id ?? null);
  const openVaults = async () => {
    await forgetLastNote(userId);
    page.open("/");
  };

  return (
    <AuthScreen title={t("components.appError.pageTitle")} lead={t("components.appError.updated")}>
      <div className="flex flex-col gap-2.5">
        <button type="button" onClick={page.reload} className={primaryButtonClass}>
          {t("components.appError.reload")}
        </button>
        {userId && !isChunkMissing(error) && (
          <button type="button" onClick={() => void openVaults()} className={secondaryButtonClass}>
            {t("components.appError.openVaults")}
          </button>
        )}
      </div>
    </AuthScreen>
  );
}

/** For a part loaded with React.lazy inside a page: its failure shows `fallback` in its place, not a blank. */
export class LoadBoundary extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

/**
 * A part of a page that failed to render: `fallback` takes its place, and the rest of the page stays. Note text decides
 * what renders, and text a reader can't change mustn't take their app away. It renders again once `retry` changes
 * (the text it shows was edited).
 */
export class RenderBoundary extends Component<
  { fallback: ReactNode; retry?: unknown; onError?(error: unknown): void; children: ReactNode },
  { failed: boolean; retry: unknown }
> {
  state = { failed: false, retry: this.props.retry };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  static getDerivedStateFromProps(props: { retry?: unknown }, state: { failed: boolean; retry: unknown }) {
    return props.retry === state.retry ? null : { failed: false, retry: props.retry };
  }

  componentDidCatch(error: unknown) {
    console.error("Kumbu² render:", error);
    this.props.onError?.(error);
  }

  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

/** In a block's place when it failed to render. */
export function BlockFailed() {
  const { t } = useTranslation();
  return (
    <p role="note" className="my-3 rounded-[10px] border border-line bg-surface px-3.5 py-3 text-[0.875rem] text-muted">
      {t("components.appError.blockFailed")}
    </p>
  );
}

/** A sheet that failed to load, with the text open in the editor underneath kept: reloading is the user's call. */
export function LoadFailedSheet({ onClose }: { onClose(): void }) {
  const { t } = useTranslation();
  return (
    <div className="absolute inset-0 z-30 flex items-end justify-center bg-black/55 p-3 sm:items-center">
      <div role="alertdialog" aria-labelledby="load-failed-title" className="k-sheet flex w-full max-w-md flex-col gap-3 rounded-[16px] border border-line bg-surface p-[1.125rem]">
        <h2 id="load-failed-title" className="text-[1.25rem] font-bold text-text">
          {t("components.appError.loadTitle")}
        </h2>
        <p className="text-text-body">{t("components.appError.updated")}</p>
        <div className="mt-1 flex gap-2.5">
          <button type="button" onClick={onClose} className={`${secondaryButtonClass} flex-1`}>
            {t("common.close")}
          </button>
          <button type="button" onClick={page.reload} className={`${primaryButtonClass} flex-1`}>
            {t("components.appError.reload")}
          </button>
        </div>
      </div>
    </div>
  );
}
