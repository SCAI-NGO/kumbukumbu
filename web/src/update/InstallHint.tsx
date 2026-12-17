// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { BarButton } from "../note/ChangedElsewhere";

const storageKey = "kumbu.installHint";

const matches = (query: string) => {
  try {
    return window.matchMedia?.(query).matches ?? false;
  } catch {
    return false;
  }
};

/** Running as an installed app: Chrome's and Edge's standalone window, or a Home Screen app on iOS. */
export function isStandalone(): boolean {
  return matches("(display-mode: standalone)") || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

/** A touch screen as the main pointer: a phone or a tablet, where an app icon is what people look for. */
export function isPhone(): boolean {
  return matches("(pointer: coarse)");
}

function dismissed(): boolean {
  try {
    return localStorage.getItem(storageKey) === "dismissed";
  } catch {
    // Storage blocked: the hint would come back on every visit, so it stays away.
    return true;
  }
}

function dismiss(): void {
  try {
    localStorage.setItem(storageKey, "dismissed");
  } catch {
    // Not kept: gone for this visit only.
  }
}

/**
 * Chrome's own install banner is held back (`listenForInstall`) and Safari has none: once, on a phone that hasn't
 * installed Kumbu², a short hint leads to Settings › About, with its button or the steps. It is not shown again on this device, answered or not.
 */
export default function InstallHint() {
  const { t } = useTranslation();
  const [shown, setShown] = useState(() => isPhone() && !isStandalone() && !dismissed());
  const navigate = useNavigate();
  // Once means once: shown on this visit, not on the next, whether or not it was answered.
  useEffect(() => {
    if (shown) dismiss();
  }, [shown]);
  if (!shown) return null;

  const close = () => {
    dismiss();
    setShown(false);
  };
  return (
    <section
      aria-label={t("update.installHint.label")}
      className="flex min-h-11 flex-none flex-wrap items-center gap-x-1 border-b border-line bg-surface pr-1.5 pl-4 text-[0.8125rem] text-muted"
    >
      <span aria-hidden className="size-2 flex-none rounded-full bg-accent" />
      <span className="min-w-0 flex-1 py-2 pl-1.5 text-text">{t("update.installHint.label")}</span>
      <BarButton
        onClick={() => {
          close();
          navigate("/settings/about/kumbu#install");
        }}
      >
        {t("update.installHint.how")}
      </BarButton>
      <BarButton onClick={close}>{t("update.installHint.notNow")}</BarButton>
    </section>
  );
}
