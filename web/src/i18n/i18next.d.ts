// SPDX-License-Identifier: AGPL-3.0-or-later
import "i18next";
import type en from "./locales/en";

// Keys and their {{values}} checked by the compiler against English, the source.
declare module "i18next" {
  interface CustomTypeOptions {
    defaultNS: "translation";
    resources: { translation: typeof en };
    returnNull: false;
  }
}
