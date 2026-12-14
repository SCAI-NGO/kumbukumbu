// SPDX-License-Identifier: AGPL-3.0-or-later
import { useTranslation } from "react-i18next";
import { useVoiceReady } from "../voice/api";
import WindowFrame from "../windows/WindowFrame";
import { keysOf, shortcuts } from "./registry";

const groups = [...new Set(shortcuts.map((s) => s.group))];

/** `/shortcuts`: every keyboard shortcut, by where it works, the keys as this device writes them. A manual comes later. */
export default function ShortcutsPage() {
  const { t } = useTranslation();
  const reading = useVoiceReady("read");
  const dictating = useVoiceReady("dictate");
  const voice = !!(reading || dictating);
  return (
    <WindowFrame kind="light" title={t("shortcuts.title")}>
      <div className="mx-auto flex max-w-2xl flex-col gap-5 px-3 py-3 lg:px-4">
        {groups.map((group) => (
          <section key={group} aria-labelledby={`shortcuts-${group}`} className="flex flex-col gap-1">
            <h3 id={`shortcuts-${group}`} className="font-mono text-[0.6875rem] tracking-[0.08em] text-dim uppercase">
              {t(`shortcuts.groups.${group}`)}
            </h3>
            <table className="w-full text-sm">
              <tbody>
                {shortcuts
                  .filter((s) => s.group === group && (!s.voice || voice))
                  .map((s) => (
                    <tr key={s.id} className="border-b border-line last:border-b-0">
                      <td className="py-2 pr-3 text-text-body">{t(`shortcuts.does.${s.id}`)}</td>
                      <td className="py-2 text-right whitespace-nowrap">
                        {keysOf(s.id).map((k, i) => (
                          <span key={i}>
                            {i > 0 && <span className="px-0.5 text-muted">+</span>}
                            <kbd className="rounded-[6px] border border-line bg-surface-2 px-1.5 py-0.5 font-mono text-[0.75rem] text-text">{k}</kbd>
                          </span>
                        ))}
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </section>
        ))}
      </div>
    </WindowFrame>
  );
}
