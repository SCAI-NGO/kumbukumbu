// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/jupyter";

export default {
  openAsNote: "Fungua kama dokezo",
  opening: "Inafungua…",
  hint: "Daftari la Jupyter. Lifungue kama dokezo kando yake ili ulisome na kuliendesha hapa; daftari linabaki kama lilivyo.",
  notJson: "Faili hii si daftari ambalo Kumbu² inaweza kusoma.",
  notNotebook: "Faili hii si daftari la Jupyter.",
  version: "Daftari hili liko katika muundo wa zamani kuliko nbformat 4. Lifungue na ulihifadhi katika Jupyter kwanza.",
  tooLarge: "Daftari hili ni kubwa mno kwa dokezo: dokezo linaweza kubeba maandishi ya MiB 1 tu.",
} satisfies Messages<typeof en>;
