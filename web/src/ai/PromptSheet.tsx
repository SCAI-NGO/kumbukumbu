// SPDX-License-Identifier: AGPL-3.0-or-later
import { useQueryClient } from "@tanstack/react-query";
import { Search } from "lucide-react";
import { Fragment, useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { api, call, HttpError } from "../api/client";
import { errorText } from "../api/error-text";
import { useRestoreNote } from "../api/history";
import { moveNote, readNote, useDeleteNote, useVaults, type NoteView } from "../api/notes";
import { inVault, vaultOf } from "../api/paths";
import { FormError, inputClass, labelClass, primaryButtonClass, secondaryButtonClass } from "../components/form";
import { Sheet } from "../components/Sheet";
import { showToast } from "../components/Toast";
import { useOpenNote } from "../shell/openInPane";
import { acceptPrompt, connectedOn, levels, modes, promptKey, promptLevelOf, readAcceptance, savedPrompt, unaccepted, useAi, usePrompts, useSaveAiSettings, type AiInfo, type AiLevel, type AiMode, type AiPrompt } from "./api";
import { LevelChip, PreviewBadge, useBlocked } from "./BeeMenu";
import { useResolvedFor } from "./Levels";
import { OnSelection } from "./OnSelection";
import { freeName, homeVault, nameTaken, PROMPTS, promptName, promptNote, promptPath } from "./prompts";
import { closePrompts, openAcceptance, useAiRun, useRun } from "./run";

const searchKey = "kumbu.ai.promptSearch";
const rowButtonClass = "min-h-11 flex-none rounded-[10px] border border-line px-3 text-sm text-text hover:bg-raised disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-accent";
const buttonClass = `${secondaryButtonClass} flex-none`;

function storedSearch(): boolean {
  try {
    return localStorage.getItem(searchKey) === "open";
  } catch {
    return false;
  }
}

/** The Custom prompt sheet of the note it was opened for, rendered once by the shell. */
export default function PromptHost() {
  const prompting = useAiRun((s) => s.prompting);
  return prompting ? <PromptSheet key={prompting.path} path={prompting.path} load={prompting.prompt} /> : null;
}

interface Draft {
  /** The saved prompt loaded, by its path; null for a new one. */
  selected: string | null;
  /** The version loaded, which Save writes on: a newer one is never replaced unseen. */
  version: string | null;
  name: string;
  text: string;
  mode: AiMode;
  level: AiLevel;
}

const blank: Draft = { selected: null, version: null, name: "", text: "", mode: "new", level: "balanced" };
const draftOf = (prompt: AiPrompt): Draft => ({ selected: prompt.path, version: prompt.version, name: prompt.name, text: prompt.text, mode: prompt.mode, level: prompt.level });

/**
 * The Custom prompt sheet (AI actions spec §6.3), a Preview: the saved prompts, each with its own Run, a search folded
 * away; below, the editor. Save writes the prompt's note in `Prompts/` (an ordinary edit, or a new note), Save as copy a
 * copy beside it, Run runs the prompt as it stands (a saved one unchanged as itself, else once, unsaved), Delete moves
 * its note to the trash with Undo. The prompts of vaults shared with the person follow in a group of their own; one of
 * those is changed in its note, not here. A prompt others can change is accepted before it is loaded (deepened AI
 * actions spec §2.2), as the editor shows neither its properties nor hidden characters.
 */
function PromptSheet({ path, load }: { path: string; load: string | null }) {
  const { t } = useTranslation();
  const info = useAi().data;
  const prompts = usePrompts(vaultOf(path));
  return (
    <Sheet title={t("ai.prompts.title")} onClose={closePrompts}>
      <p className="-mt-2">
        <PreviewBadge />
      </p>
      <OnSelection path={path} />
      {info && prompts.data ? (
        <PromptEditor path={path} info={info} prompts={prompts.data} reread={async () => (await prompts.refetch()).data ?? []} load={load} />
      ) : prompts.isError ? (
        <FormError>{errorText(prompts.error)}</FormError>
      ) : null}
    </Sheet>
  );
}

function PromptEditor({ path, info, prompts, reread, load }: { path: string; info: AiInfo; prompts: AiPrompt[]; reread(): Promise<AiPrompt[]>; load: string | null }) {
  const { t } = useTranslation();
  const id = useId();
  const queryClient = useQueryClient();
  const run = useRun();
  const openNote = useOpenNote();
  const forget = useSaveAiSettings();
  const remove = useDeleteNote();
  const restore = useRestoreNote();
  const vaults = useVaults().data ?? [];
  const blocked = useBlocked(path);
  const [draft, setDraft] = useState<Draft>(() => {
    const loaded = prompts.find((p) => p.path === load);
    return loaded && !unaccepted(loaded) ? draftOf(loaded) : blank;
  });
  const select = (prompt: AiPrompt) => {
    if (!unaccepted(prompt)) return setDraft(draftOf(prompt));
    // Its text comes with the list only once it is accepted.
    openAcceptance(prompt.path, async () => {
      const accepted = (await reread()).find((p) => p.path === prompt.path);
      if (accepted && !unaccepted(accepted)) setDraft(draftOf(accepted));
    });
  };
  const [searching, setSearching] = useState(storedSearch);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => setProblem(null), [draft.selected]);
  // Asked for from the studio, but not accepted yet.
  useEffect(() => {
    const loaded = prompts.find((p) => p.path === load);
    if (loaded && unaccepted(loaded)) select(loaded);
    // Once, for what the sheet was opened with.
  }, []);

  const keyed = connectedOn(info);
  const { resolved } = useResolvedFor(path);
  /** Why a run of `prompt` at `level` can't start here, if nothing resolves to it (more AI providers spec §4); a saved one, edited or not, brings its vault's rules. */
  const unresolved = (level: AiLevel, prompt: AiPrompt | null) => {
    const at = prompt?.resolved ?? resolved;
    return at && !at[level].name ? (at[level].reason ?? "") : null;
  };
  const saved = prompts.find((p) => p.path === draft.selected) ?? null;
  const vault = saved && !saved.shared ? vaultOf(saved.path) : homeVault(vaults, vaultOf(path), info.recentPrompts ?? []);
  const name = promptName(draft.name);
  const unchanged = !!saved && name === saved.name && draft.text.trim() === saved.text && draft.mode === saved.mode;
  const words = query.trim().toLowerCase();
  const shown = words ? prompts.filter((p) => p.name.toLowerCase().includes(words) || p.text.toLowerCase().includes(words)) : prompts;
  const set = (change: Partial<Draft>) => setDraft({ ...draft, ...change });

  const toggleSearch = () => {
    const next = !searching;
    setSearching(next);
    if (!next) setQuery("");
    try {
      if (next) localStorage.setItem(searchKey, "open");
      else localStorage.removeItem(searchKey);
    } catch {
      // Kept for this page only.
    }
  };

  const runSaved = (prompt: AiPrompt, level = promptLevelOf(info, prompt)) =>
    run(path, { action: "prompt", level, prompt: savedPrompt(prompt) });
  const runDraft = () =>
    saved && unchanged
      ? runSaved(saved, draft.level)
      : run(path, { action: "prompt", level: draft.level, prompt: { ref: { ...(draft.selected !== null && { path: draft.selected }), text: draft.text.trim(), mode: draft.mode }, name: t("ai.prompts.unsaved"), mode: draft.mode } });

  const refresh = (at: string) => {
    void queryClient.invalidateQueries({ queryKey: ["aiPrompts"] });
    void queryClient.invalidateQueries({ queryKey: ["tree", vaultOf(at)] });
  };
  const taken = (at: string, wanted: string) => showToast(t("ai.prompts.taken", { name: wanted, vault: at }));

  /** What she saved is what she accepts, where others can change it: the text accepted before, with her own edits. */
  const acceptSaved = (at: string, content: string) =>
    acceptPrompt(at, content).catch((e: unknown) => {
      // Changed by someone else right after: the next run asks. Not for AI: it doesn't run at all.
      if (!(e instanceof HttpError && (e.status === 409 || e.status === 403))) throw e;
    });

  /** The version of what was just written; none where the answer already holds someone else's write, so the next Save asks. */
  const versionOf = (written: NoteView, content: string) => (written.content === content ? written.version : null);
  /** Someone else's change was found: the list is read again, so the sheet opened anew has it. */
  const changed = () => {
    void queryClient.invalidateQueries({ queryKey: ["aiPrompts"] });
    setProblem(t("ai.prompts.changed"));
  };

  /** Writes a new prompt's note; false where the name turned out to be taken. */
  const create = async (at: string, wanted: string) => {
    const to = promptPath(at, wanted);
    const content = promptNote(draft.text, draft.mode, draft.level);
    let written: NoteView;
    try {
      // Without a version the write only creates: a 409 is a note of that name.
      written = await call(api.PUT("/api/notes/{vault}/{path}", { params: { path: { vault: at, path: inVault(to) } }, body: { content } }));
    } catch (e) {
      if (e instanceof HttpError && e.status === 409) return false;
      throw e;
    }
    // Written, whatever becomes of the acceptance.
    setDraft({ ...draft, selected: to, version: versionOf(written, content), name: wanted });
    try {
      await acceptSaved(to, content);
    } finally {
      refresh(to);
    }
    return true;
  };

  const save = async (copy: boolean) => {
    if (!vault || !name) return;
    setBusy(true);
    setProblem(null);
    try {
      if (!saved || copy) {
        const wanted = copy ? freeName(prompts, vault, saved && name === saved.name ? t("ai.prompts.copyName", { name }) : name) : name;
        if (nameTaken(prompts, vault, wanted) || !(await create(vault, wanted))) taken(vault, wanted);
        return;
      }
      if (name !== saved.name && nameTaken(prompts, vault, name, saved.path)) return taken(vault, name);
      // An ordinary edit on top of the version loaded: other properties of the note stay.
      const current = await readNote(saved.path);
      if (current.version !== draft.version) return changed();
      // Where others can change it, a version is too short to go by (ADR 0213): the text kept from the note, its
      // properties, has to be the one she accepted, which the server compares whole.
      let accepts = saved.acceptance !== null;
      if (accepts) {
        try {
          const accepted = await readAcceptance(saved.path);
          if (accepted.acceptance !== "accepted" || accepted.text !== current.content) return changed();
        } catch (e) {
          // Not for AI by now: an ordinary note to edit, which is neither run nor accepted.
          if (!(e instanceof HttpError && e.status === 403)) throw e;
          accepts = false;
        }
      }
      const content = promptNote(draft.text, draft.mode, draft.level, current.content);
      let written: NoteView;
      try {
        written = await call(
          api.PUT("/api/notes/{vault}/{path}", {
            params: { path: { vault, path: inVault(saved.path) } },
            body: { content, version: current.version },
          }),
        );
      } catch (e) {
        if (e instanceof HttpError && e.status === 409) return changed();
        throw e;
      }
      const version = versionOf(written, content);
      setDraft({ ...draft, version, name });
      let at = saved.path;
      try {
        // Before the rename, which can be refused: what is stored now is hers. Only she could ever change the others: they need none.
        if (accepts) await acceptSaved(at, content);
        if (name !== saved.name) {
          const to = promptPath(vault, name);
          await moveNote(queryClient, saved.path, to);
          at = to;
          setDraft({ ...draft, selected: at, version, name });
          if (accepts) await acceptSaved(at, content);
        }
      } finally {
        refresh(at);
      }
      // The saved level counts again (§6.3).
      await forget.mutateAsync({ forget: [promptKey(saved.path)] });
    } catch (e) {
      setProblem(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const trash = async () => {
    if (!saved) return;
    setBusy(true);
    try {
      await remove.mutateAsync(saved.path);
    } catch (e) {
      setProblem(errorText(e));
      return;
    } finally {
      setBusy(false);
    }
    refresh(saved.path);
    setDraft(blank);
    showToast(t("shell.moveToTrash.moved", { title: saved.name }), [
      {
        label: t("common.undo"),
        run: async () => {
          await restore.mutateAsync({ path: saved.path });
          refresh(saved.path);
        },
      },
    ]);
  };

  return (
    <>
      <div className="flex items-center gap-2">
        <h3 className="min-w-0 flex-1 font-medium text-text">{t("ai.prompts.list")}</h3>
        <button
          type="button"
          aria-label={t("ai.prompts.search")}
          title={t("ai.prompts.search")}
          aria-expanded={searching}
          onClick={toggleSearch}
          className="flex size-11 flex-none items-center justify-center rounded-[8px] text-muted hover:text-text focus-visible:outline-2 focus-visible:outline-accent"
        >
          <Search size={18} strokeWidth={1.8} aria-hidden />
        </button>
      </div>
      {searching && <input type="search" aria-label={t("ai.prompts.search")} value={query} onChange={(e) => setQuery(e.target.value)} className={inputClass} />}
      {prompts.length === 0 ? (
        <p className="text-sm text-text-body">{t("ai.prompts.none")}</p>
      ) : shown.length === 0 ? (
        <p className="text-sm text-text-body">{t("ai.prompts.noMatch")}</p>
      ) : (
        <ul aria-label={t("ai.prompts.list")} className="flex max-h-[33dvh] flex-none flex-col gap-1 overflow-y-auto">
          {shown.map((prompt, i) => (
            <Fragment key={prompt.path}>
              {prompt.shared && !shown[i - 1]?.shared && (
                <li className="px-3 pt-2 font-mono text-[0.6875rem] tracking-[0.08em] text-muted uppercase">{t("ai.menu.shared")}</li>
              )}
              <li title={prompt.problem ?? undefined} className={`flex items-center gap-2 rounded-[10px] ${prompt.path === draft.selected ? "bg-raised" : ""}`}>
                <button
                  type="button"
                  aria-pressed={prompt.path === draft.selected}
                  onClick={() => select(prompt)}
                  className={`flex min-h-11 min-w-0 flex-1 flex-col items-start justify-center rounded-[10px] px-3 py-1 text-left hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-accent ${prompt.problem ? "opacity-50" : ""}`}
                >
                  <span className="w-full truncate text-text">{prompt.name}</span>
                  <span className="text-[0.8125rem] text-muted">{prompt.problem ?? `${t(`ai.prompts.modes.${prompt.mode}`)} · ${vaultOf(prompt.path)}`}</span>
                  {prompt.changedBy && (
                    <span className="text-[0.8125rem] text-muted">
                      {t("ai.accept.changedBy", { name: prompt.changedBy })}
                      {prompt.acceptance === "changed" ? ` · ${t("ai.accept.changedSince")}` : prompt.acceptance === "new" ? ` · ${t("ai.accept.unread")}` : ""}
                    </span>
                  )}
                </button>
                {!prompt.problem && <LevelChip level={promptLevelOf(info, prompt)} resolved={(prompt.resolved ?? resolved)?.[promptLevelOf(info, prompt)]} />}
                <button
                  type="button"
                  aria-label={t("ai.prompts.runNamed", { name: prompt.name })}
                  disabled={!keyed || blocked !== null || prompt.problem !== null || unresolved(promptLevelOf(info, prompt), prompt) !== null}
                  title={blocked ?? prompt.problem ?? unresolved(promptLevelOf(info, prompt), prompt) ?? undefined}
                  onClick={() => runSaved(prompt)}
                  className={rowButtonClass}
                >
                  {t("ai.prompts.run")}
                </button>
              </li>
            </Fragment>
          ))}
        </ul>
      )}

      <form
        onSubmit={(e) => {
          e.preventDefault();
          runDraft();
        }}
        className="flex flex-col gap-3 border-t border-line pt-3"
      >
        <h3 className="font-medium text-text">
          {saved ? t("ai.prompts.editing", { name: `${saved.shared ? `${vaultOf(saved.path)}/` : ""}${PROMPTS}/${saved.name}.md` }) : vault ? t("ai.prompts.newIn", { vault }) : t("ai.prompts.noVault")}
        </h3>
        {saved?.problem && unchanged && <FormError>{saved.problem}</FormError>}
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-name`} className={labelClass}>
            {t("ai.prompts.name")}
          </label>
          <input id={`${id}-name`} value={draft.name} maxLength={120} onChange={(e) => set({ name: e.target.value })} className={inputClass} />
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-text`} className={labelClass}>
            {t("ai.prompts.text")}
          </label>
          <textarea id={`${id}-text`} value={draft.text} rows={5} maxLength={20_000} onChange={(e) => set({ text: e.target.value })} className={`${inputClass} min-h-28 py-2`} />
        </div>
        <div className="flex flex-wrap gap-3">
          <div className="flex min-w-40 flex-1 flex-col gap-1.5">
            <label htmlFor={`${id}-mode`} className={labelClass}>
              {t("ai.prompts.mode")}
            </label>
            <select id={`${id}-mode`} value={draft.mode} onChange={(e) => set({ mode: e.target.value as AiMode })} className={inputClass}>
              {modes.map((m) => (
                <option key={m} value={m}>
                  {t(`ai.prompts.modes.${m}`)}
                </option>
              ))}
            </select>
          </div>
          <div className="flex min-w-40 flex-1 flex-col gap-1.5">
            <label htmlFor={`${id}-level`} className={labelClass}>
              {t("ai.prompts.level")}
            </label>
            <select id={`${id}-level`} value={draft.level} onChange={(e) => set({ level: e.target.value as AiLevel })} className={inputClass}>
              {levels.map((l) => (
                <option key={l} value={l}>
                  {t(`ai.levels.${l}`)}
                </option>
              ))}
            </select>
          </div>
        </div>
        <p className="text-sm text-muted">{t("ai.prompts.note")}</p>
        {!keyed && <p className="text-sm text-text-body">{t("ai.menu.noKey")}</p>}
        {problem && <FormError>{problem}</FormError>}
        <button
          type="submit"
          disabled={!keyed || blocked !== null || unresolved(draft.level, saved) !== null || !draft.text.trim() || (unchanged && saved?.problem != null)}
          title={blocked ?? unresolved(draft.level, saved) ?? undefined}
          className={primaryButtonClass}
        >
          {t("ai.prompts.run")}
        </button>
        <div className="flex flex-wrap gap-2">
          {!saved?.shared && (
            <button type="button" disabled={busy || !vault || !name || !draft.text.trim()} onClick={() => void save(false)} className={buttonClass}>
              {t("ai.prompts.save")}
            </button>
          )}
          {saved && (
            <button type="button" disabled={busy || !vault || !name || !draft.text.trim()} onClick={() => void save(true)} className={buttonClass}>
              {t("ai.prompts.saveCopy")}
            </button>
          )}
          {saved &&
            (saved.shared ? (
              <button
                type="button"
                onClick={() => {
                  closePrompts();
                  openNote(saved.path);
                }}
                className={buttonClass}
              >
                {t("ai.accept.open")}
              </button>
            ) : (
              <button type="button" disabled={busy} onClick={() => void trash()} className={buttonClass}>
                {t("ai.prompts.delete")}
              </button>
            ))}
          <span className="flex-1" />
          <button type="button" onClick={() => setDraft(blank)} className={buttonClass}>
            {t("ai.prompts.new")}
          </button>
        </div>
      </form>
    </>
  );
}
