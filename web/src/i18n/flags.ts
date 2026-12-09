// SPDX-License-Identifier: AGPL-3.0-or-later
// The flags beside the languages in Settings › Appearance (ADR 0150), from flag-icons (MIT) and served by Kumbu²
// itself: emoji flags show as two letters on Windows, and a CDN would tell a third party who opened the settings.
import br from "flag-icons/flags/4x3/br.svg?url";
import bg from "flag-icons/flags/4x3/bg.svg?url";
import de from "flag-icons/flags/4x3/de.svg?url";
import es from "flag-icons/flags/4x3/es.svg?url";
import fr from "flag-icons/flags/4x3/fr.svg?url";
import gb from "flag-icons/flags/4x3/gb.svg?url";
import it from "flag-icons/flags/4x3/it.svg?url";
import jp from "flag-icons/flags/4x3/jp.svg?url";
import ke from "flag-icons/flags/4x3/ke.svg?url";
import kr from "flag-icons/flags/4x3/kr.svg?url";
import tw from "flag-icons/flags/4x3/tw.svg?url";
import ua from "flag-icons/flags/4x3/ua.svg?url";
import type { Language } from "./i18n";

/** Each language's flag: that of its locale's country, so English has the United Kingdom's (en-GB). */
export const flags: Record<Language, string> = {
  en: gb,
  de,
  fr,
  es,
  it,
  uk: ua,
  bg,
  ja: jp,
  "pt-BR": br,
  ko: kr,
  "zh-TW": tw,
  sw: ke,
};
