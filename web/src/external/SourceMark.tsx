// SPDX-License-Identifier: AGPL-3.0-or-later
import { useTranslation } from "react-i18next";

/**
 * An external note's mark, wherever a note is listed or linked (external notes design §6): an article's W in the
 * sources' colour, a plain W in our own type, never Wikipedia's logo. It says what it is in words, so colour isn't the
 * only sign. A source type this version doesn't know has none. `hidden`: where words beside it say the same, it isn't
 * said twice to assistive technology.
 */
export default function SourceMark({ type, size = 14, hidden = false }: { type: string; size?: number; hidden?: boolean }) {
  const { t } = useTranslation();
  if (type !== "wikipedia") return null;
  return (
    <span
      {...(hidden ? { "aria-hidden": true } : { role: "img", "aria-label": t("wikipedia.article.label") })}
      data-source={type}
      style={{ width: size + 2, height: size + 2, fontSize: size * 0.7 }}
      className="inline-flex flex-none items-center justify-center rounded-[5px] border-[1.5px] border-current leading-none font-bold text-kind-source"
    >
      W
    </span>
  );
}
