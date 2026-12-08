// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/fetches";

export default {
  title: "Rekodi ya upakuaji",
  titleAll: "Rekodi ya upakuaji, maghala yote",
  needsConnection: "Rekodi ya upakuaji inahitaji muunganisho. Itarudi utakapounganishwa tena.",
  period: "Kipindi",
  days_one: "siku {{n}}",
  days_other: "siku {{n}}",
  loading: "Inapakia …",
  none_one: "Hakuna upakuaji katika siku iliyopita.",
  none_other: "Hakuna upakuaji katika siku {{n}} zilizopita.",
  summaryCaption: "Upakuaji kwa mtu, programu na chanzo",
  entriesCaption: "Upakuaji, wa karibuni kwanza",
  columns: {
    fetches: "Upakuaji",
    person: "Mtu",
    app: "Programu",
    source: "Chanzo",
    last: "Wa mwisho",
    time: "Saa",
    status: "Hali",
    size: "Ukubwa",
    target: "Lengo",
  },
  older: "Onyesha upakuaji wa zamani zaidi",
  urlAsIs: "URL kama ilivyotolewa",
  noneCell: "hakuna",
} satisfies Messages<typeof en>;
