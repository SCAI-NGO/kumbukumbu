// SPDX-License-Identifier: AGPL-3.0-or-later
// Custom prompts as notes (AI actions spec §6): where one is kept, under which name, and the note that holds it.
import type { VaultView } from "../api/notes";
import { vaultOf } from "../api/paths";
import type { AiLevel, AiMode, AiPrompt } from "./api";
import { noteParts } from "./compose";

export const PROMPTS = "Prompts";

/** A prompt's name as a file name: `/` and `\` become `-` (§6.3). */
export const promptName = (name: string) => name.trim().replace(/[/\\]/g, "-");

export const promptPath = (vault: string, name: string) => `/${vault}/${PROMPTS}/${name}.md`;

/** Whether `vault`'s `Prompts/` holds a prompt of that name, case aside, other than the one at `except`. */
export const nameTaken = (prompts: AiPrompt[], vault: string, name: string, except: string | null = null) =>
  prompts.some((p) => p.path !== except && p.path.toLowerCase() === promptPath(vault, name).toLowerCase());

/** The first of `name`, `name 2`, `name 3`… not taken in `vault`: a copy's name. */
export function freeName(prompts: AiPrompt[], vault: string, name: string): string {
  for (let n = 1; ; n++) {
    const candidate = n === 1 ? name : `${name} ${n}`;
    if (!nameTaken(prompts, vault, candidate)) return candidate;
  }
}

/** The person's own vaults a prompt can be written to. */
const ownVaults = (vaults: VaultView[]) => vaults.filter((v) => v.owner == null && v.canWrite && v.kind !== "wikipedia" && v.kind !== "skills");

/**
 * Where a new prompt is saved (§6.3): the note's vault if it is the person's own; from a shared vault, the own vault of
 * the prompt last used, else the first own vault. Null where she has none to write to.
 */
export function homeVault(vaults: VaultView[], current: string, recent: string[]): string | null {
  const own = ownVaults(vaults).map((v) => v.name);
  if (own.includes(current)) return current;
  const last = recent[0] && vaultOf(recent[0]);
  return last && own.includes(last) ? last : (own[0] ?? null);
}

/**
 * A prompt's note (§6.1): `kumbu-prompt: 1`, its mode and level in the frontmatter, the prompt as the body. Saved over
 * an existing note, that note's other properties stay.
 */
export function promptNote(text: string, mode: AiMode, level: AiLevel, existing: string | null = null): string {
  const head = existing ? noteParts(existing).head : "";
  const kept = head
    .split("\n")
    .slice(1, -2)
    .filter((line) => !/^(kumbu-prompt|mode|level):/.test(line));
  return ["---", "kumbu-prompt: 1", `mode: ${mode}`, `level: ${level}`, ...kept, "---", text.trim(), ""].join("\n");
}
