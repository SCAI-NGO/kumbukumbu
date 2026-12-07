// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/fetches";

export default {
  title: "Дневник на извличанията",
  titleAll: "Дневник на извличанията, всички хранилища",
  needsConnection: "Дневникът на извличанията изисква връзка. Ще се върне, когато сте отново онлайн.",
  period: "Период",
  days_one: "{{n}} ден",
  days_other: "{{n}} дни",
  loading: "Зареждане…",
  none_one: "Няма извличания през последния ден.",
  none_other: "Няма извличания през последните {{n}} дни.",
  summaryCaption: "Извличания по човек, приложение и източник",
  entriesCaption: "Извличания, най-новите първи",
  columns: {
    fetches: "Извличания",
    person: "Човек",
    app: "Приложение",
    source: "Източник",
    last: "Последно",
    time: "Час",
    status: "Състояние",
    size: "Размер",
    target: "Цел",
  },
  older: "Показване на по-стари извличания",
  urlAsIs: "URL адресът е даден както е",
  noneCell: "няма",
} satisfies Messages<typeof en>;
