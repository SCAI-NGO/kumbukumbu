// SPDX-License-Identifier: AGPL-3.0-or-later
import { Search, X } from "lucide-react";
import { useState } from "react";
import { errorText } from "../api/error-text";
import { crumbOf, titleOf } from "../api/paths";
import { useOpenNote } from "../shell/openInPane";
import { secondaryButtonClass } from "../components/form";
import { Sheet, timeText } from "../components/Sheet";
import { useDialog } from "../hooks/useDialog";
import { useVaults } from "../api/notes";
import { useOfflineCopy } from "../offline/copy";
import { NEEDS_CONNECTION, useOffline } from "../offline/mode";
import { useEditor } from "../state/editor";
import { writerText } from "../api/activity";
import CompareVersions from "../shell/CompareVersions";
import { splitTagQuery } from "../tags/tags";
import ModeChips, { MODES } from "./ModeChips";
import QueryResults from "./QueryResults";
import SearchResultCard from "./SearchResultCard";
import TextReplace from "./TextReplace";
import { TagFilterChip, TagList, TaggedNotes, useTaggedCount } from "./TagPanels";
import { useEarlierSearch, useSearch, type EarlierResult, type SearchResult } from "./useSearch";

/**
 * The search overlay (MOBILE_EDITOR §4): header and results above, the input and the mode chips at the bottom
 * where the thumb is. An empty query shows the notes opened last. A switch adds sections of earlier versions (off on
 * every visit), each opening a comparison with today's text; another the archive's notes, which are left out otherwise.
 */
export default function SearchSheet() {
  const { searchQuery, searchMode, searchTag, recentPaths, setSearchQuery, setSearchMode, setSearchTag, setOverlay } = useEditor();
  const openNote = useOpenNote();
  const dialog = useDialog<HTMLDivElement>(() => setOverlay("none"));
  // `#research ` (the tag finished by a space) becomes the filter; a `#res` still being typed offers the tags.
  const typed = splitTagQuery(searchQuery);
  const typing = typed.tag !== null && !typed.finished ? typed.tag : null;
  const text = typing === null ? searchQuery : "";
  const listing = searchTag !== null && typing === null && text.trim() === "";
  const [withArchive, setWithArchive] = useState(false);
  // The Queries filter (5.7, Q1) lists the vaults' queries instead of searching the notes' text.
  const [queriesOnly, setQueriesOnly] = useState(false);
  const vaultNames = useVaults({ passive: true }).data?.map((v) => v.name);
  // Text mode finds and replaces through its own endpoints; offline the copy's words search stands in for it (§3a).
  const offline = useOffline();
  const textMode = searchMode === "text" && !offline;
  const search = useSearch(queriesOnly || textMode ? "" : text, searchMode, searchTag, withArchive);
  const tagged = useTaggedCount(listing ? searchTag : null);
  const type = (value: string) => {
    const t = splitTagQuery(value);
    if (t.tag && t.finished) {
      setSearchTag(t.tag);
      setSearchQuery(t.rest);
    } else setSearchQuery(value);
  };
  const pick = (tag: string) => {
    setSearchTag(tag);
    setSearchQuery("");
  };
  const results = search.data?.results;
  const hint = MODES.find((m) => m.mode === searchMode)!.hint;
  const [withEarlier, setWithEarlier] = useState(false);
  // The copy keeps no history: offline the switch stays, dimmed, and is kept for when the connection is back (§3a).
  const earlier = useEarlierSearch(search.settled, withEarlier && !offline);
  // Offline every search runs by words, so the heading says so; the chosen mode is kept for when the connection is back.
  const searchedBy = offline ? "words" : searchMode;
  const notSearched = useNotKeptHere(offline);
  const [comparing, setComparing] = useState<EarlierResult | null>(null);

  const open = (path: string, line?: number) => {
    useEditor.getState().setScrollTarget(line === undefined ? null : { path, line });
    openNote(path);
  };
  const openResult = (r: SearchResult) => open(r.path, r.address ? Number(r.startLine) : undefined);

  return (
    <div ref={dialog} role="dialog" aria-modal="true" aria-label="Search" tabIndex={-1} className="k-sheet absolute inset-0 z-20 flex flex-col bg-bg">
      <header className="flex flex-none items-start gap-2 border-b border-line pt-3 pr-2 pb-3 pl-[1.375rem]">
        <div className="min-w-0 flex-1 pt-2">
          <h2 className="text-[1.0625rem] font-bold text-text">
            {textMode ? (
              "Find and replace"
            ) : queriesOnly ? (
              "Queries"
            ) : typing !== null ? (
              "Tags"
            ) : listing ? (
              tagged === null ? `Notes tagged #${searchTag}` : `${tagged === 1 ? "1 note" : `${tagged} notes`} tagged #${searchTag}`
            ) : search.idle ? (
              "Recent notes"
            ) : results ? (
              <>
                {results.length === 1 ? "1 result" : `${results.length} results`} <span className="font-mono text-[0.75rem] font-normal text-accent-text">{searchedBy}</span>
              </>
            ) : (
              <>
                Searching <span className="font-mono text-[0.75rem] font-normal text-accent-text">{searchedBy}</span>
              </>
            )}
          </h2>
          <p className="text-[0.8125rem] text-muted">{queriesOnly && !textMode ? "Notes with type: query, and .base files." : hint}</p>
        </div>
        <button
          type="button"
          aria-label="Close search"
          onClick={() => setOverlay("none")}
          className="flex size-11 flex-none items-center justify-center rounded-[10px] text-text-body focus-visible:outline-2 focus-visible:outline-accent"
        >
          <X size={22} strokeWidth={1.9} aria-hidden />
        </button>
      </header>

      {textMode ? (
        <TextReplace chips={<ModeChips mode={searchMode} onChange={setSearchMode} />} onOpen={open} />
      ) : (
        <>
          <section aria-label="Results" aria-busy={search.waiting} className="min-h-0 flex-1 overflow-y-auto px-[1.375rem] py-3">
            {queriesOnly && <QueryResults vaults={vaultNames ?? []} text={text} onOpen={(path) => open(path)} />}
            {!queriesOnly && searchTag !== null && <TagFilterChip tag={searchTag} onClear={() => setSearchTag(null)} />}
            {!queriesOnly && typing !== null && <TagList prefix={typing} onPick={pick} />}
            {!queriesOnly && listing && <TaggedNotes tag={searchTag} onOpen={open} />}
            {!queriesOnly &&
              search.idle &&
              typing === null &&
              searchTag === null &&
              (recentPaths.length ? (
                <ul aria-label="Recent notes" className="flex flex-col gap-2">
                  {recentPaths.map((p) => (
                    <li key={p}>
                      <button
                        type="button"
                        onClick={() => open(p)}
                        className="flex min-h-11 w-full flex-col rounded-[12px] border border-line bg-surface px-4 py-2.5 text-left focus-visible:outline-2 focus-visible:outline-accent"
                      >
                        <span className="truncate font-medium text-text">{titleOf(p)}</span>
                        <span className="truncate font-mono text-[0.75rem] text-dim">{crumbOf(p)}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-text-body">No notes opened yet. Type to search, or #tag to search the notes with a tag.</p>
              ))}
            {!queriesOnly && search.idle && typing === null && searchTag === null && <TagList onPick={pick} />}
            {search.error != null && <p role="alert" className="text-text-body">{errorText(search.error)}</p>}
            {results && (
              <div className="flex flex-col gap-3">
                {search.data!.notice && <p role="status" className="rounded-[10px] border border-line bg-surface-2 px-3 py-2 text-sm text-text">{search.data!.notice}</p>}
                {results.length === 0 ? (
                  <div className="flex flex-col items-start gap-3">
                    <p className="text-text-body">No notes found.</p>
                    {searchMode === "exact" && !offline && (
                      <button type="button" onClick={() => setSearchMode("meaning")} className={secondaryButtonClass}>
                        Semantic search instead
                      </button>
                    )}
                  </div>
                ) : (
                  <ul className="flex flex-col gap-2">
                    {results.map((r) => (
                      <li key={`${r.path}${r.address}${r.startLine}`}>
                        <SearchResultCard result={r} onOpen={() => openResult(r)} />
                      </li>
                    ))}
                  </ul>
                )}
                {notSearched.length > 0 && <p className="text-sm text-muted">Not searched: {notSearched.join(", ")} (not kept on this device)</p>}
              </div>
            )}
            {withEarlier && !offline && !search.idle && (
              <div className="mt-4 flex flex-col gap-2">
                <h3 className="text-[0.9375rem] font-bold text-text">Earlier versions</h3>
                {earlier.isError && <p role="alert" className="text-text-body">{errorText(earlier.error)}</p>}
                {earlier.isPending && <p className="text-sm text-muted">Searching earlier versions …</p>}
                {earlier.data && earlier.data.length === 0 && <p className="text-sm text-text-body">No earlier versions found.</p>}
                {earlier.data && earlier.data.length > 0 && (
                  <ul aria-label="Earlier versions" className="flex flex-col gap-2">
                    {earlier.data.map((r) => (
                      <li key={`${r.path}${r.version}${r.startLine}`}>
                        <button
                          type="button"
                          onClick={() => setComparing(r)}
                          className="flex min-h-11 w-full flex-col gap-1 rounded-[12px] border border-line bg-surface px-4 py-3 text-left focus-visible:outline-2 focus-visible:outline-accent"
                        >
                          <span className="truncate font-medium text-text">{titleOf(r.path)}</span>
                          <span className="truncate font-mono text-[0.75rem] text-dim">{crumbOf(r.path)}</span>
                          {r.snippet && <span className="line-clamp-2 text-[0.875rem] text-text-body">{r.snippet}</span>}
                          <span className="text-[0.75rem] text-muted">
                            <span>Earlier version · {timeText(r.writtenAt)}</span> · by {writerText(r)}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </section>

          <div className="flex flex-none flex-col gap-2.5 border-t border-line px-3 pt-2.5 pb-[max(16px,env(safe-area-inset-bottom))]">
            <label className="flex h-12 items-center gap-2.5 rounded-full border border-line bg-surface pr-4 pl-4 focus-within:outline-2 focus-within:outline-accent">
              <Search size={20} strokeWidth={1.9} aria-hidden className="flex-none text-muted" />
              <input
                type="search"
                aria-label="Search"
                data-autofocus
                value={searchQuery}
                onChange={(e) => type(e.target.value)}
                placeholder={searchTag ? `Search the notes tagged #${searchTag}` : "Search your notes, or #tag"}
                autoComplete="off"
                className="min-w-0 flex-1 bg-transparent text-[max(1rem,16px)] text-text outline-none placeholder:text-muted"
              />
            </label>
            <ModeChips mode={searchMode} onChange={setSearchMode} />
            <div className="flex flex-wrap items-center gap-x-4">
              <button
                type="button"
                aria-pressed={queriesOnly}
                onClick={() => setQueriesOnly((on) => !on)}
                className={`min-h-9 rounded-full border px-3.5 text-[0.8125rem] focus-visible:outline-2 focus-visible:outline-accent ${queriesOnly ? "border-accent bg-accent/15 text-accent-text" : "border-line text-text-body"}`}
              >
                Queries
              </button>
              <Switch on={withEarlier} onToggle={() => setWithEarlier((on) => !on)} label="Include earlier versions" disabled={offline} />
              <Switch on={withArchive} onToggle={() => setWithArchive((on) => !on)} label="Include archive" />
            </div>
          </div>
        </>
      )}
      {comparing && (
        <Sheet title={comparing.path.slice(comparing.path.lastIndexOf("/") + 1)} onClose={() => setComparing(null)}>
          <p className="text-sm text-muted">
            Earlier version · {timeText(comparing.writtenAt)} · by {writerText(comparing)}
          </p>
          <CompareVersions path={comparing.path} version={comparing.version} before={comparing.before} trashed={false} beforeLost={comparing.beforeLost} initial="now" versionLabel="This version" />
        </Sheet>
      )}
    </div>
  );
}

function Switch({ on, onToggle, label, disabled = false }: { on: boolean; onToggle: () => void; label: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      onClick={onToggle}
      disabled={disabled}
      title={disabled ? NEEDS_CONNECTION : undefined}
      className="flex min-h-11 items-center gap-2.5 self-start rounded-[10px] px-1 text-sm text-text-body focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-40"
    >
      <span aria-hidden className={`relative h-6 w-10 flex-none rounded-full transition-colors ${on ? "bg-accent" : "bg-surface-2 ring-1 ring-line"}`}>
        <span className={`absolute top-1 size-4 rounded-full bg-surface shadow transition-[left] ${on ? "left-5" : "left-1"}`} />
      </span>
      {label}
    </button>
  );
}

/**
 * Offline, the vaults the server's list names and the copy on this device doesn't hold: the words search went
 * through the copy, so it didn't search them (offline mode design §3a). None after an offline start, when the list was
 * never read. A shown discreet vault is never kept, so naming it would set it apart: it is left out.
 */
function useNotKeptHere(offline: boolean): string[] {
  const vaults = useVaults({ passive: true }).data;
  const mirror = useOfflineCopy((s) => s.mirror);
  if (!offline || vaults === undefined || mirror === null || mirror.locked) return [];
  const held = new Set(mirror.held().map((v) => v.id));
  return vaults.filter((v) => !v.discreet && !held.has(v.id)).map((v) => v.name);
}
