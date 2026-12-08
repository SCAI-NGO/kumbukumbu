// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/api";

export default {
  error: {
    passwordRequired: "Hili linahitaji nenosiri lako, kwa hiyo hakuna kilichofanyika.",
    unreachable: "Seva haipatikani kwa sasa. Jaribu tena baada ya muda mfupi.",
    unexpected: "Kuna hitilafu imetokea. Jaribu tena.",
    server: "Kuna hitilafu imetokea kwenye seva. Jaribu tena baada ya muda mfupi.",
    fault: "Kuna hitilafu imetokea kwenye seva (hitilafu {{fault}}). Jaribu tena; ikiendelea kutokea, mpe msimamizi wako namba hii ya hitilafu.",
  },
  storage: {
    free: "Safisha tupio au omba nafasi zaidi kwa msimamizi wako.",
    freeWithArchive: "Safisha tupio au kumbukumbu, au omba nafasi zaidi kwa msimamizi wako.",
    full: "Nafasi yako ya kuhifadhi imejaa. {{free}}",
    fullOf: "Nafasi yako ya kuhifadhi imejaa ({{limit}}). {{free}}",
  },
  writer: {
    you: "Wewe",
    device: "Wewe kwenye Obsidian ({{device}})",
    agent: "Wakala {{writer}}",
    agentOfAnother: "Wakala wa mtumiaji mwingine",
    agentOfFormer: "Wakala wa mwanachama wa zamani",
  },
  counts: {
    changed_one: "{{count}} kimebadilishwa",
    changed_other: "{{count}} vimebadilishwa",
    added_one: "{{count}} kimeongezwa",
    added_other: "{{count}} vimeongezwa",
    renamed_one: "{{count}} kimepewa jina jipya",
    renamed_other: "{{count}} vimepewa majina mapya",
    deleted_one: "{{count}} kimefutwa",
    deleted_other: "{{count}} vimefutwa",
    restored_one: "{{count}} kimerejeshwa",
    restored_other: "{{count}} vimerejeshwa",
    folders_one: "folda {{count}}",
    folders_other: "folda {{count}}",
  },
  publications: {
    changed: "Kuna kilichobadilika kwenye ghala: angalia orodha tena.",
  },
  refusal: {
    closing: "Ghala {{vault}} ni la kusoma tu: mmiliki wake amefuta akaunti yake, na ghala linafungwa.",
    ownerInactive: "Ghala {{vault}} ni la kusoma tu wakati akaunti ya mmiliki wake imesimamishwa.",
    readOnly: "Unaweza kusoma ghala {{vault}} tu.",
    structural: "Ni wale tu wanaoruhusiwa kutunza ghala {{vault}} wanaoweza kubadilisha safu wima za ubao wake.",
    protected: "{{name}} ni ya kusoma tu.",
  },
  protection: {
    readOnly: "Kusoma tu",
    byYou: "Kusoma tu, na wewe",
    byOwner: "Kusoma tu, na mmiliki wake",
    vaultByYou: "{{vault}} ni ya kusoma tu, na wewe",
    vaultByOwner: "{{vault}} ni ya kusoma tu, na mmiliki wake",
    marked: "Imewekwa kusoma tu",
    cleared: "Si ya kusoma tu tena",
    notForAi: {
      label: "Si kwa AI",
      byYou: "Si kwa AI, na wewe: imefichwa kwa mawakala wako",
      byYouAll: "Si kwa AI, na wewe: imefichwa kwa mawakala wote",
      byOwner: "Si kwa AI, na mmiliki wake: imefichwa kwa mawakala wote",
      hint: "Ficha kwa mawakala: hawaioni wala hawaibadilishi",
      marked: "Imefichwa kwa mawakala",
      cleared: "Mawakala wanaiona tena",
    },
  },
  owner: {
    gone: "Mmiliki",
  },
  duplicate: {
    tooMany: "Tayari kuna nakala 99 za {{name}}; badilisha jina la mojawapo kisha ujaribu tena.",
  },
} satisfies Messages<typeof en>;
