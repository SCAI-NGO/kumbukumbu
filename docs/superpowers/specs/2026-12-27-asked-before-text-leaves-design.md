# Asked before text leaves the server

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decided by:** Chris (one notice per provider; semantic search asks first)
- **Records:** [0228](../../adr/0228-text-goes-to-an-outside-provider-only-after-the-person-was-asked.md)
- **Changes:** [External providers](2026-12-13-external-providers-admin-design.md) §4 (vaults that never chose) and the
  notes on privacy in Settings › Services

## 1. What the person sees

| Where | When | What is said |
|---|---|---|
| An AI action (the bee, the studio, a picture's description, notes from a PDF) | the first time it would go to a provider on the server's key | "This goes to Mistral": what goes, that its terms decide what it keeps and what for, "Send to Mistral" or "Not now" |
| Reading aloud, dictation | the first time, on the server's ElevenLabs key | the same, with what goes: the text read aloud, or what is said into the microphone |
| Saving a key of one's own | in the key dialog | one line: what goes there, under the person's own contract; that is the notice, nothing asks again |
| Semantic search | in a vault whose owner never chose, while the server's default is an outside provider | "Better search by meaning is ready", what is sent, "Send to Mistral" or "Keep on this server" |
| A new access for an agent | in its dialog | one line: what an agent reads goes to the company behind its AI |

"Outside" is every provider but the admin's own Ollama, which runs on the operator's machines as Kumbu² does.

## 2. AI actions and voice

- **Per person and provider, once.** The list of providers she was told of is among her account's settings (ADR 0191), so
  it holds on every device. A provider is told of as a whole: an action's yes to Mistral holds for the next action too.
  Not per vault and not per action, as what is asked every time is clicked away unread.
- **The server holds it back.** `AiCalls.RouteAsync`, through which every action goes, answers 409 with the code
  `ai-provider-untold` and the provider's id (`type`) while it isn't on the list and the key is the server's. The web app
  shows the notice and, after the yes, starts the same thing again. Minting a dictation token and reading a block aloud do
  the same with `voice-provider-untold`; the app knows beforehand (`askRead`, `askDictate` of `GET /api/voice`) and asks at
  the press, since a browser starts audio only in answer to one. Listening to a sample or listing voices sends nothing of
  hers and asks nothing.
- **A key of her own** is her yes: she made the account and chose the company. The key dialogs say in one line what goes
  there.
- **A PDF's job in the background** whose next page would go to a provider she wasn't told of (hers was switched off
  meanwhile) pauses; "Go on" asks. *(Claude's call: failing the job would throw away the pages read.)*
- **Written with** `PATCH /api/account/settings` `{ "providersTold": ["mistral"] }`, which adds, as `discoveriesSeen` does.
  Nothing takes a provider off the list: switching off or limiting providers is another setting (ADR 0214).

## 3. Semantic search

- A vault whose owner never chose, while the default is an outside provider, runs on the server's own model. Its owner is
  asked in the vault, above the notes; the yes and the no are both stored as the vault's choice, by the existing
  `PUT /api/vaults/{vault}/embeddings`, so nothing asks again. Members of a shared vault are then told as for any change
  (collab design §8.5).
- **A vault that is there already stays there.** One that never chose and holds vectors of that provider was sent there
  under the old rule. Moving it back would embed all of it anew and make nothing unsent. Its owner is told once: "All
  right" or "Use this server instead". *(Claude's call: existing installations go on working as they are.)*
- The vectors are the evidence, not a date or a flag: they are what shows where a vault's text has been. So a default that
  changes to another provider asks again, as it is another company.
- A vault without an owner (the dev token's) follows the default as before: there is nobody to ask, and only the operator
  has it. A discreet vault is never offered an outside provider while the page decides, as before.
- Resolved when the vault is unlocked, created or its settings change, as the default was. `GET /api/vaults` answers
  `embeddingsOffer`, the provider the owner is asked about, to the owner only.

## 4. Texts that were wrong

The note on privacy in Settings › Services said that nothing but the note, its vault's glossary and the prompt goes to the
provider. The linked notes a person takes along, pictures, a PDF's pages and the personal glossary go too, where the action
needs them. Corrected in all twelve languages.

## 5. Not done

- No notice for agents' own reading: an agent sends what it reads by itself, and Kumbu² can't see where to. The line in the
  access dialog says so.
- No list of the providers' terms: they change, and Kumbu² can't check them.
