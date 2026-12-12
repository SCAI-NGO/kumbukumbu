# AI actions, block 1: plan

Spec: [AI actions, block 1](../specs/2026-12-12-ai-actions-design.md). Two pull requests into `development/1.1.0`; this
plan covers both, tests first where the scope warrants them.

## Pull request 1: actions

### Server (`src/Kumbu.Server/Ai/`, pure parts in `src/Kumbu.Core/Ai/`)

1. **Glossary and prompts (Core, pure).** `Glossary.Parse` (tables and lists, lenient, with parse problems),
   `Translations.Parse`, the merge with the personal glossary (vault wins, 300 terms), `ActionPrompts.Build` (built-in
   prompts, rule block, glossary block, fixed translations for a target, the custom-prompt line). xUnit tests first.
2. **Provider layer.** `ILlmProvider`, `LlmModel`, `LlmCall`, `LlmEvent`; `AnthropicProvider` on the `Anthropic`
   NuGet package: curated models, `CheckKeyAsync` (the models list), `StreamAsync` (Messages API streaming, effort in
   `output_config`, error kinds mapped from the SDK's typed exceptions). A fake provider for the tests.
3. **Keys and settings.** `LlmKeys` (sealed per provider on the user document, `last4`), `AiSettings` (levels,
   remembered levels, Translate targets, personal glossary; sealed), both sealed again in `UserKeyRotation` and gone
   with the account. Tests for seal/open, rotation and the conditional write.
4. **Options.** `Kumbu:AiActions:Enabled` (`KUMBU_AI_ACTIONS`), level defaults validated against the curated models at
   start.
5. **API.** `GET /api/ai` (offered, providers with models, the person's keys as last4, settings), `PUT` / `DELETE
   /api/ai/keys/{provider}`, `PUT /api/ai/settings`, `POST /api/ai/run` (NDJSON). Session only, 404 when off. The run
   reads the note at the given version, refuses Not for AI (vault, own mark, file mark), applies the limits (2 per
   person, 20 per server, 400,000 characters), remembers the level, records a Translate target, and logs only
   provider, model, effort, tokens, duration and error kind. Integration tests with the fake provider.

### Web (`web/src/ai/`)

6. **API and stream.** Hooks for `/api/ai`, the NDJSON reader for a run, with abort.
7. **Settings › External › LLM.** Providers (Add provider dialog, Replace key, Remove), Levels, Personal glossary.
8. **The bee.** The bumblebee icon (static and animated), the bee menu in the note bar replacing the robot where AI
   actions are offered (Hand to agent moves into it), Not for AI and no-key states, Translate's language picker.
9. **The result view.** Desktop panel beside the note, phone Note | Result tabs; Rendered / Source / Changes; Run again;
   Accept per mode (body only, base version = the run's), Copy, Stop, Discard; errors.
10. **Strings** in every UI language.

Vitest tests for the menu states, the stream reader, Accept per mode and the settings forms.

## Pull request 2: custom prompts and the studio

11. Prompts from `Prompts/` of the person's own vaults (server: list with mode, level, problems; run by path or by text).
12. The bee menu's "Your prompts" (3 last used) and Custom prompt…; the Custom prompt sheet (§6.3).
13. The studio (§7): Actions, Levels, Glossary tabs.

## After each merge

The version's changelog in Kumbu² (`/SWE/Kumbu/Versions/1.1.0.md`), a hand-test list in `/SWE/Kumbu/Tests/`.
