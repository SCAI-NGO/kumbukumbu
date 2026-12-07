// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { AuthScreen } from "./form";

/** Since the page's start: a quicker start shows nothing, rather than a line that flashes. index.html waits as long. */
const delay = 300;

/**
 * The start screen, until the sign-in form or the notes are there; index.html shows the same before the app's first
 * render, so the hand-over doesn't show.
 */
export default function Opening() {
  const { t } = useTranslation();
  const [shown, setShown] = useState(() => performance.now() >= delay);
  useEffect(() => {
    if (shown) return;
    const timer = setTimeout(() => setShown(true), delay - performance.now());
    return () => clearTimeout(timer);
  }, [shown]);
  if (!shown) return null;
  return <AuthScreen lead={<span role="status">{t("components.opening.lead")}</span>} />;
}
