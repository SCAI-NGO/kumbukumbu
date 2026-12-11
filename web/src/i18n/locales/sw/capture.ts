// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/capture";

export default {
  title: "Imeshirikiwa kwa Kumbu²",
  goesTo: "Vitu vilivyoshirikiwa vinaenda kwenye",
  note: "Dokezo",
  inbox: "Inbox",
  choose: "Chagua dokezo jingine…",
  newNote: "Dokezo jipya…",
  back: "Rudi",
  name: "Jina",
  folder: "Folda",
  topLevel: "{{vault}} (ngazi ya juu)",
  useName: "Tumia jina hili",
  exists: "Tayari kuna dokezo linaloitwa {{name}}.",
  badName: "Jina hilo haliwezi kutumika: haliwezi kuwa tupu, kuanza na nukta, kuwa na / \\ : * ? \" < > | au herufi zisizoonekana, kuwa jina ambalo Windows imehifadhi (kama CON) wala kuzidi baiti 255.",
  empty: "Hakuna madokezo hapa.",
  gone: "Dokezo hilo halipo tena.",
  saveTo: "Hifadhi kwenye {{vault}} › {{note}}",
  retry: "Jaribu tena",
  discard: "Tupa",
  saved: "Imehifadhiwa kwenye {{vault}} › {{name}}",
  open: "Fungua",
  nothing: "Hakuna kinachosubiri kuhifadhiwa. Shiriki maandishi, kiungo au faili kwa Kumbu² kutoka programu nyingine: kwenye Android, na kwenye Chrome au Edge kwenye kompyuta, baada ya kusakinisha Kumbu² kama programu.",
  noVault: "Hakuna ghala unaloruhusiwa kuandika ndani yake ili kuhifadhi hiki.",
  full: "Kilichoshirikiwa hakikuhifadhiwa: kwenye kifaa hiki vinaweza kusubiri vitu {{count}} na {{size}} kwa jumla, si zaidi. Hifadhi au tupa vinavyosubiri, kisha shiriki tena.",
} satisfies Messages<typeof en>;
