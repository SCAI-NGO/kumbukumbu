// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMutation, useQueries, useQuery } from "@tanstack/react-query";
import { ChevronRight } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { bigFolder, browseDrive, bytesPerFile, countDrive, driveErrorText, type DriveCount, type DriveEntry, type DriveTarget } from "../api/drives";
import { storageText } from "../api/storage";
import { FormError, inputClass, labelClass, primaryButtonClass, secondaryButtonClass } from "../components/form";
import { formatLocale } from "../i18n/i18n";

type Tick = "true" | "false" | "mixed";

/** Whether `path` is `folder` or below it; a drive may have picked its whole server, "/". */
const under = (path: string, folder: string) => folder === "/" || path === folder || path.startsWith(`${folder}/`);

/** The folders above `path`, from the top: "/A/B/C" → "/A", "/A/B". */
const above = (path: string) => path.split("/").slice(1, -1).map((_, i, names) => `/${names.slice(0, i + 1).join("/")}`);

const parentOf = (path: string) => path.slice(0, path.lastIndexOf("/")) || "/";

const number = (n: number, capped: boolean) => `${n.toLocaleString(formatLocale())}${capped ? "+" : ""}`;

/** At most this many walks of her server at once, per picker; the others wait their turn. */
const walksAtOnce = 2;

type Queue = <T>(signal: AbortSignal, run: () => Promise<T>) => Promise<T>;

/** Runs at most `max` at once, the rest in the order asked; one given up while waiting never runs. */
function queue(max: number): Queue {
  let running = 0;
  const waiting: (() => void)[] = [];
  const next = () => {
    if (running < max) waiting.shift()?.();
  };
  return (signal, run) =>
    new Promise((resolve, reject) => {
      const start = () => {
        running++;
        run()
          .then(resolve, reject)
          .finally(() => {
            running--;
            next();
          });
      };
      signal.addEventListener(
        "abort",
        () => {
          const at = waiting.indexOf(start);
          if (at >= 0) waiting.splice(at, 1);
          reject(signal.reason);
        },
        { once: true },
      );
      waiting.push(start);
      next();
    });
}

/**
 * A folder's walk (design §3.3), asked once per folder shown and kept: the counts fill in as they arrive. Through the
 * picker's queue, so that opening a folder of hundreds doesn't send hundreds of walks to her server at once; when the
 * picker closes, the query cache gives the walks up (their signals), waiting or under way.
 */
const countQuery = (target: DriveTarget, folder: string, walks: Queue) => ({
  queryKey: ["drive-count", target, folder],
  queryFn: ({ signal }: { signal: AbortSignal }) => walks(signal, () => countDrive(target, folder, signal)),
  staleTime: Infinity,
});

/**
 * The folder picker (WebDAV drives design §3.3): the server's folders as a tree, nothing ticked at first. A folder is
 * taken whole, its subfolders with it; unticking one below a ticked folder leaves the others ticked and the parent
 * partial (a dash), as in the Nextcloud client. Each folder shows its size where the server tells it (in the warning
 * colour over 20 GB), and its files and those Kumbu² would index once the walk has counted them ("10,000+" where it
 * stopped). The summary below adds up what is picked and about what its index takes of her storage. With `name`, the
 * picker of a new drive, which asks for its name; with `picks`, Change folders, which starts from them, their folders
 * opened. On a phone the counts fold under the name.
 */
export default function FolderPicker({
  target,
  host,
  name: initialName,
  picks: initialPicks = [],
  onFinish,
  onCancel,
}: {
  target: DriveTarget;
  /** The server's host, as the lead names it. */
  host: string;
  name?: string;
  picks?: string[];
  onFinish(picks: string[], name: string): Promise<unknown>;
  onCancel(): void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const adding = initialName !== undefined;
  const [name, setName] = useState(initialName ?? "");
  const [picks, setPicks] = useState(initialPicks);
  const [expanded, setExpanded] = useState(() => new Set(initialPicks.flatMap(above)));
  const [walks] = useState(() => queue(walksAtOnce));
  const opened = ["/", ...expanded];
  const listings = useQueries({
    queries: opened.map((folder) => ({ queryKey: ["drive-browse", target, folder], queryFn: () => browseDrive(target, folder), staleTime: Infinity })),
  });
  const folders = new Map(opened.map((folder, i) => [folder, listings[i].data?.filter((e) => e.folder)]));
  const counts = useQueries({ queries: picks.map((p) => countQuery(target, p, walks)) });
  const finish = useMutation({ mutationFn: () => onFinish([...picks].sort(), name.trim()) });

  const tick = (path: string): Tick => (picks.some((p) => under(path, p)) ? "true" : picks.some((p) => under(p, path)) ? "mixed" : "false");

  const toggle = (path: string) => {
    if (tick(path) !== "true") return setPicks([...picks.filter((p) => !under(p, path)), path]);
    const top = picks.find((p) => under(path, p))!;
    const next = picks.filter((p) => p !== top);
    // The ticked folder above it comes apart: on the way down, every other subfolder stays ticked.
    for (let at = top; at !== path; ) {
      const end = path.indexOf("/", at.length + 1);
      const step = end === -1 ? path : path.slice(0, end);
      next.push(...(folders.get(at) ?? []).map((e) => e.path).filter((p) => p !== step));
      at = step;
    }
    setPicks(next);
  };

  const expand = (path: string) => {
    const next = new Set(expanded);
    if (next.has(path)) next.delete(path);
    else next.add(path);
    setExpanded(next);
  };

  const rows = (folder: string, depth: number): { entry: DriveEntry; depth: number }[] =>
    (folders.get(folder) ?? []).flatMap((entry) => [{ entry, depth }, ...(expanded.has(entry.path) ? rows(entry.path, depth + 1) : [])]);

  const entryOf = (path: string) => folders.get(parentOf(path))?.find((e) => e.path === path);
  // The server's size where it tells one, else what the walk summed once it has.
  const sizes = picks.map((p, i) => entryOf(p)?.folderSize ?? counts[i].data?.bytes);
  const counted = counts.every((c) => c.data) ? counts.map((c) => c.data!) : null;
  const toIndex = counted?.reduce((n, c) => n + Number(c.indexable), 0) ?? 0;
  const summary =
    picks.length === 0
      ? t("drives.picker.nothingPicked")
      : [
          sizes.every((s) => s != null)
            ? t("drives.picker.pickedSize", { folders: picks.length, size: storageText(sizes.reduce<number>((n, s) => n + Number(s), 0)) })
            : t("drives.picker.picked", { folders: picks.length }),
          counted
            ? t("drives.picker.estimate", { files: number(toIndex, counted.some((c) => c.capped)), index: storageText(toIndex * bytesPerFile) })
            : t("drives.picker.counting"),
        ].join(" ");

  const root = listings[0];
  return (
    <div className="flex flex-col gap-4">
      <p className="text-[0.8125rem] text-kind-drive">{adding ? t("drives.add.step2") : t("drives.settings.changeFolders")}</p>
      <h2 className="text-[1.375rem] font-bold text-text">{t("drives.picker.title")}</h2>
      <p className="text-text-body">{adding ? t("drives.picker.lead", { host }) : t("drives.picker.changeLead")}</p>
      {adding && (
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-name`} className={labelClass}>
            {t("drives.picker.name")}
          </label>
          <input id={`${id}-name`} value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" spellCheck={false} className={`${inputClass} sm:max-w-sm`} />
        </div>
      )}
      <div className="overflow-hidden rounded-[10px] border border-line">
        <div aria-hidden className={`${grid} hidden bg-surface-2 px-3 py-2 font-mono text-[0.6875rem] tracking-[0.06em] text-dim uppercase sm:grid`}>
          <span>{t("drives.picker.folder")}</span>
          <span className="text-right">{t("drives.picker.size")}</span>
          <span className="text-right">{t("drives.picker.files")}</span>
          <span className="text-right">{t("drives.picker.toIndex")}</span>
        </div>
        {root.isError ? (
          <div className="p-3">
            <FormError>{driveErrorText(root.error)}</FormError>
          </div>
        ) : root.isPending ? (
          <p className="px-3 py-3 text-muted">{t("drives.picker.reading")}</p>
        ) : (
          <ul aria-label={t("drives.picker.tree")}>
            {rows("/", 0).map(({ entry, depth }) => (
              <FolderRow key={entry.path} target={target} walks={walks} entry={entry} depth={depth} tick={tick(entry.path)} open={expanded.has(entry.path)} onToggle={toggle} onExpand={expand} />
            ))}
          </ul>
        )}
      </div>
      {finish.isError && <FormError>{driveErrorText(finish.error)}</FormError>}
      <div className="flex flex-wrap items-center gap-3 rounded-[10px] bg-surface-2 px-4 py-3">
        <p className={`min-w-0 flex-[1_1_18rem] ${picks.length ? "text-text" : "text-muted"}`}>{summary}</p>
        <button type="button" onClick={onCancel} className={secondaryButtonClass}>
          {t("common.cancel")}
        </button>
        <button
          type="button"
          disabled={picks.length === 0 || finish.isPending}
          onClick={() => finish.mutate()}
          className={primaryButtonClass.replace("w-full", "w-auto")}
        >
          {adding ? t("drives.add.submit") : t("drives.picker.save")}
        </button>
      </div>
    </div>
  );
}

// From `sm` on, four columns; on a phone the name and the size, the counts on a second line below the name.
const grid = "grid grid-cols-[minmax(0,1fr)_5rem] items-center gap-x-3 sm:grid-cols-[minmax(0,1fr)_5.5rem_5.5rem_6rem]";

function FolderRow({
  target,
  walks,
  entry,
  depth,
  tick,
  open,
  onToggle,
  onExpand,
}: {
  target: DriveTarget;
  walks: Queue;
  entry: DriveEntry;
  depth: number;
  tick: Tick;
  open: boolean;
  onToggle(path: string): void;
  onExpand(path: string): void;
}) {
  const { t } = useTranslation();
  const count = useQuery<DriveCount>(countQuery(target, entry.path, walks)).data;
  const files = count && Number(count.files);
  const indexable = count && Number(count.indexable);
  // Without a size from the server, "–" until the walk has summed one (§3.3).
  const size = entry.folderSize != null ? Number(entry.folderSize) : count ? Number(count.bytes) : null;
  const pending = "…";
  return (
    <li className={`${grid} border-t border-line px-3 py-1.5 first:border-t-0 ${tick === "true" ? "bg-kind-drive/5" : ""}`}>
      <div className="col-start-1 row-start-1 flex min-w-0 items-center gap-1.5" style={{ paddingLeft: `${depth * 1.75}rem` }}>
        {entry.hasChildren ? (
          <button
            type="button"
            aria-label={t(open ? "drives.picker.collapse" : "drives.picker.expand", { name: entry.name })}
            aria-expanded={open}
            onClick={() => onExpand(entry.path)}
            className="flex size-9 flex-none items-center justify-center rounded-[6px] text-muted hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-accent"
          >
            <ChevronRight size={16} aria-hidden className={open ? "rotate-90" : ""} />
          </button>
        ) : (
          <span aria-hidden className="w-9 flex-none" />
        )}
        <button
          type="button"
          role="checkbox"
          aria-checked={tick}
          aria-label={entry.name}
          onClick={() => onToggle(entry.path)}
          className={`flex size-6 flex-none items-center justify-center rounded-[5px] border-2 text-[0.875rem] leading-none font-bold text-bg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${tick === "false" ? "border-dim" : "border-kind-drive bg-kind-drive"}`}
        >
          <span aria-hidden>{tick === "true" ? "✓" : tick === "mixed" ? "–" : ""}</span>
        </button>
        <span className="flex min-w-0 flex-col py-1">
          <span className="truncate text-text">{entry.name}</span>
          {files !== undefined && files > 0 && indexable === 0 && <span className="text-[0.75rem] text-muted">{t("drives.picker.nothingToIndex")}</span>}
        </span>
      </div>
      <span className={`col-start-2 row-start-1 text-right tabular-nums ${size !== null && size > bigFolder ? "text-warning" : "text-muted"}`}>
        {size === null ? "–" : `${storageText(size)}${entry.folderSize == null && count?.capped ? "+" : ""}`}
      </span>
      {/* On a phone one line under the name, each count with its word; from `sm` on, two columns. */}
      <div className="col-start-1 row-start-2 flex gap-3 pb-1 pl-[4.5rem] text-[0.75rem] text-muted tabular-nums sm:contents sm:text-[0.875rem]">
        <span className="sm:col-start-3 sm:row-start-1 sm:text-right">
          <span className="sm:hidden">{t("drives.picker.files")} </span>
          {count ? number(files!, count.capped) : pending}
        </span>
        <span className="sm:col-start-4 sm:row-start-1 sm:text-right">
          <span className="sm:hidden">{t("drives.picker.toIndex")} </span>
          {count ? (indexable === 0 ? "–" : number(indexable!, count.capped)) : pending}
        </span>
      </div>
    </li>
  );
}
