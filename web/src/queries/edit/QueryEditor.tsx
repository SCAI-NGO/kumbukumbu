// SPDX-License-Identifier: AGPL-3.0-or-later
// The "Edit query" dialog (spec 5.5): the base's filters as sentences (C2), operators by the property's type (C3), a
// value or "ask when run" (C4), the two default switches (C5), and what it can't read as grey "Expression · Edit in
// Write" rows, never touched (C1). A live preview runs what Save would store (`source`), with Result and YAML tabs and
// "Try with" fields for asked parameters. Save writes surgically (C8).
import { foldCase } from "eidolon-core/links/text";
import type { PropertyType } from "eidolon-core/query/propertyTypes";
import { Plus, X } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { primaryButtonClass, secondaryButtonClass } from "../../components/form";
import { LeaveDialog } from "../../components/shownOnce";
import { vaultOf } from "../../api/paths";
import WindowFrame from "../../windows/WindowFrame";
import BaseBlock from "../BaseBlock";
import { useRunner } from "../fakeRunner";
import { baseBlocks, frontmatterOf, getIn } from "./baseYaml";
import { NO_OPERAND, paramName, readFilters, type Condition, type FilterItem, type Filters, type Op, type Operand } from "./filters";
import { askedParams, opsFor, saveDraft } from "./queryDraft";
import { useVaultPropertiesPort, type VaultProperty } from "./vaultProperties";
import { readViews, type ViewDraft } from "./views";
import ViewSections from "./ViewSections";

/** How long the preview waits after the last change before it runs. */
export const PREVIEW_MS = 400;

const fieldClass = "min-h-9 rounded-[8px] border border-line bg-surface px-2 text-text focus-visible:outline-2 focus-visible:outline-accent";
const iconButton = "flex size-9 flex-none items-center justify-center rounded-[8px] text-muted hover:text-text focus-visible:outline-2 focus-visible:outline-accent";

type Props = { path: string; content: string; block: number; onChange(next: string | null): void };

function blockYaml(content: string, block: number): string {
  const region = baseBlocks(content)[block];
  return region ? content.slice(region.start, region.end) : "";
}

/** The type the dialog takes a property as: declared, else what its values look like (T5). */
const typeOfProperty = (p: VaultProperty | undefined): PropertyType | null => p?.declared ?? p?.guess ?? null;

/** The editor's body: the sentences and the preview; `onChange` gets the note as Save would write it, null unchanged. */
export function QueryEditor({ path, content, block, onChange }: Props) {
  const vault = vaultOf(path);
  const { properties } = useVaultPropertiesPort().use(vault);
  const byName = useMemo(() => new Map([...(properties?.values() ?? [])].map((p) => [foldCase(p.name), p])), [properties]);
  const typeOf = (name: string) => typeOfProperty(byName.get(foldCase(name)));

  const yaml = useMemo(() => blockYaml(content, block), [content, block]);
  const read = useMemo(() => readFilters(yaml), [yaml]);
  const [after, setAfter] = useState<Filters | null>("items" in read ? read : null);

  const declaredParams = useMemo(() => {
    const p = getIn(frontmatterOf(content), ["params"]);
    return p !== null && typeof p === "object" ? Object.keys(p) : [];
  }, [content]);

  const views = useMemo(() => readViews(yaml), [yaml]);
  const [viewIndex, setViewIndex] = useState(0);
  const [viewEdits, setViewEdits] = useState<Record<number, ViewDraft>>({});
  const shownView = views[viewIndex] ? (viewEdits[viewIndex] ?? views[viewIndex]) : null;
  const candidates = useMemo(() => {
    const formulas = getIn(yaml, ["formulas"]);
    const fromFormulas = formulas !== null && typeof formulas === "object" ? Object.keys(formulas).map((f) => `formula.${f}`) : [];
    return [...[...(properties?.values() ?? [])].map((p) => p.name), "file.name", "file.mtime", "file.ctime", "file.folder", ...fromFormulas];
  }, [yaml, properties]);

  // The note as Save would write it, or why it can't be.
  const draft = useMemo((): { next: string } | { refused: string } => {
    const changedViews = Object.entries(viewEdits).map(([i, v]) => ({ index: Number(i), before: views[Number(i)]!, after: v }));
    if ((after === null || !("items" in read)) && changedViews.length === 0) return { next: content };
    try {
      return { next: saveDraft(content, block, { filters: after !== null && "items" in read ? { before: read, after } : undefined, views: changedViews }, typeOf) };
    } catch (err) {
      // A refusal of the surgical write, or a value the YAML can't hold (a month of 13).
      if (err instanceof Error) return { refused: err.message };
      throw err;
    }
  }, [after, read, content, block, viewEdits, views]);

  const next = "next" in draft ? draft.next : content;
  useEffect(() => onChange(next === content ? null : next), [next]);

  const update = (change: (f: Filters) => Filters) => setAfter((f) => (f ? change(f) : f));
  const setItem = (i: number, item: FilterItem) => update((f) => ({ ...f, items: f.items.map((x, j) => (j === i ? item : x)) }));
  const taken = (except: number) => [...declaredParams, ...askedParams((after?.items ?? []).filter((_, j) => j !== except))];

  const names = [...(properties?.values() ?? [])];
  const listId = useId();
  const addRef = useRef<HTMLButtonElement>(null);

  return (
    <div className="flex flex-col gap-5 p-4">
      <section aria-labelledby={`${listId}-find`} className="flex flex-col gap-3">
        <h3 id={`${listId}-find`} className="text-base font-semibold text-text">
          Find
        </h3>
        {after === null ? (
          <p className="text-text-body">{"unreadable" in read ? read.unreadable : ""}</p>
        ) : (
          <>
            <div className="flex flex-wrap gap-x-6 gap-y-2">
              <Switch label="Notes only" checked={after.notesOnly} onChange={(notesOnly) => update((f) => ({ ...f, notesOnly }))} />
              <Switch label="Include archive" checked={after.includeArchive} onChange={(includeArchive) => update((f) => ({ ...f, includeArchive }))} />
            </div>
            <p className="flex flex-wrap items-center gap-2 text-text">
              <span>Show {after.notesOnly ? "notes" : "files"} that match</span>
              <select aria-label="Match" value={after.match} onChange={(e) => update((f) => ({ ...f, match: e.target.value as "and" | "or" }))} className={fieldClass}>
                <option value="and">all of these</option>
                <option value="or">any of these</option>
              </select>
            </p>
            <datalist id={`${listId}-properties`}>
              {names.map((p) => (
                <option key={p.name} value={p.name}>{`${p.name} · ${typeOfProperty(p) ?? "text"} · ${p.notes} ${p.notes === 1 ? "note" : "notes"}`}</option>
              ))}
            </datalist>
            <ul aria-label="Conditions" className="flex flex-col gap-2">
              {after.items.map((item, i) => (
                <li key={i} className="flex flex-wrap items-center gap-2">
                  {item.kind === "condition" ? (
                    <ConditionRow
                      n={i + 1}
                      condition={item}
                      list={`${listId}-properties`}
                      typeOf={typeOf}
                      onChange={(c) => setItem(i, c)}
                      ask={(c) => paramName(c, taken(i))}
                      onRemove={() => {
                        update((f) => ({ ...f, items: f.items.filter((_, j) => j !== i) }));
                        addRef.current?.focus();
                      }}
                    />
                  ) : (
                    <p className="flex min-w-0 flex-1 flex-col gap-0.5 rounded-[8px] bg-surface-2 px-3 py-2 text-muted">
                      <span className="text-sm">Expression · Edit in Write</span>
                      <code className="font-mono text-[13px] break-all whitespace-pre-wrap text-text-body">{item.kind === "expression" ? item.text : item.yaml}</code>
                    </p>
                  )}
                </li>
              ))}
            </ul>
            <div>
              <button
                ref={addRef}
                type="button"
                onClick={() => {
                  const property = names[0]?.name ?? "status";
                  update((f) => ({ ...f, items: [...f.items, { kind: "condition", property, op: opsFor(typeOf(property))[0]!, operand: null }] }));
                }}
                className={`${secondaryButtonClass} inline-flex w-auto items-center gap-1.5`}
              >
                <Plus size={16} aria-hidden /> Add condition
              </button>
            </div>
          </>
        )}
        {"refused" in draft && (
          <p role="alert" className="text-warning">
            {`Can't write this: ${draft.refused}`}
          </p>
        )}
      </section>
      {views.length > 1 && (
        <p className="flex flex-wrap items-center gap-2 text-text">
          <label htmlFor={`${listId}-view`}>View</label>
          <select id={`${listId}-view`} value={viewIndex} onChange={(e) => setViewIndex(Number(e.target.value))} className={fieldClass}>
            {views.map((v, i) => (
              <option key={i} value={i}>
                {v.name}
              </option>
            ))}
          </select>
        </p>
      )}
      {shownView && <ViewSections key={viewIndex} view={shownView} candidates={candidates} typeOf={typeOf} onChange={(v) => setViewEdits((e) => ({ ...e, [viewIndex]: v }))} />}
      <Preview path={path} block={block} view={views[viewIndex]?.name} source={next} yaml={blockYaml(next, block)} asked={askedParams(after?.items ?? [])} />
    </div>
  );
}

function Switch({ label, checked, onChange }: { label: string; checked: boolean; onChange(on: boolean): void }) {
  return (
    <label className="flex min-h-9 items-center gap-2 text-text">
      <input type="checkbox" role="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} className="size-5 accent-accent" />
      {label}
    </label>
  );
}

const valueText = (o: Operand | null) => (o === null || "ask" in o ? "" : "link" in o ? o.link : "number" in o ? String(o.number) : o.value);

function ConditionRow(props: {
  n: number;
  condition: Condition;
  list: string;
  typeOf(property: string): PropertyType | null;
  onChange(c: Condition): void;
  ask(c: Condition): string;
  onRemove(): void;
}) {
  const { condition: c, n } = props;
  const type = props.typeOf(c.property);
  const ops = opsFor(type);
  // A condition read from the YAML keeps its operator even where the type offers another set.
  const shownOps = ops.includes(c.op) ? ops : [c.op, ...ops];
  const needs = !NO_OPERAND.includes(c.op);
  const asked = c.operand !== null && "ask" in c.operand;

  const operandOf = (text: string): Operand | null => {
    if (text.trim() === "") return null;
    if (c.operand !== null && "link" in c.operand) return { link: text };
    if (type === "number" && (c.op === "is" || c.op === "is not") && /^[-+]?(\d+(\.\d*)?|\.\d+)$/.test(text.trim())) return { number: Number(text.trim()) };
    return { value: text };
  };

  return (
    <>
      <span className="text-text">{n === 1 ? "where" : "and"}</span>
      <input
        aria-label={`Property of condition ${n}`}
        list={props.list}
        value={c.property}
        onChange={(e) => {
          const property = e.target.value;
          const nextOps = opsFor(props.typeOf(property));
          props.onChange({ ...c, property, op: nextOps.includes(c.op) ? c.op : nextOps[0]!, operand: nextOps.includes(c.op) ? c.operand : null });
        }}
        className={`${fieldClass} w-36`}
      />
      <select aria-label={`Operator of condition ${n}`} value={c.op} onChange={(e) => props.onChange({ ...c, op: e.target.value as Op, operand: NO_OPERAND.includes(e.target.value as Op) ? null : c.operand })} className={fieldClass}>
        {shownOps.map((op) => (
          <option key={op} value={op}>
            {op}
          </option>
        ))}
      </select>
      {needs && (
        <>
          <select
            aria-label={`Value of condition ${n} from`}
            value={asked ? "ask" : "value"}
            onChange={(e) => props.onChange({ ...c, operand: e.target.value === "ask" ? { ask: props.ask(c) } : null })}
            className={fieldClass}
          >
            <option value="value">a value</option>
            <option value="ask">ask when run</option>
          </select>
          {asked ? (
            <span className="rounded-full border border-line px-2.5 py-1 text-sm text-muted">asks for {(c.operand as { ask: string }).ask}</span>
          ) : (
            <input
              aria-label={`Value of condition ${n}`}
              type={c.op === "is before" || c.op === "is after" ? "date" : "text"}
              inputMode={c.op === "is in month" || type === "number" ? "numeric" : undefined}
              value={valueText(c.operand)}
              onChange={(e) => props.onChange({ ...c, operand: operandOf(e.target.value) })}
              className={`${fieldClass} w-36`}
            />
          )}
        </>
      )}
      <button type="button" aria-label={`Remove condition ${n}`} onClick={props.onRemove} className={iconButton}>
        <X size={16} aria-hidden />
      </button>
    </>
  );
}

/** Result and YAML (C2): the YAML tab shows exactly what Save writes; the result runs it, after a pause in typing. */
function Preview({ path, block, view, source, yaml, asked }: { path: string; block: number; view?: string; source: string; yaml: string; asked: string[] }) {
  const runner = useRunner();
  const [tab, setTab] = useState<"result" | "yaml">("result");
  const [ran, setRan] = useState(source);
  useEffect(() => {
    const t = setTimeout(() => setRan(source), PREVIEW_MS);
    return () => clearTimeout(t);
  }, [source]);
  const [tryWith, setTryWith] = useState<Record<string, string>>({});
  const args = Object.fromEntries(asked.filter((a) => (tryWith[a] ?? "") !== "").map((a) => [a, tryWith[a]!]));
  const id = useId();
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    e.preventDefault();
    const to = tab === "result" ? "yaml" : "result";
    setTab(to);
    tabs.current[to === "result" ? 0 : 1]?.focus();
  };

  return (
    <section aria-labelledby={`${id}-title`} className="flex flex-col gap-3">
      <h3 id={`${id}-title`} className="text-base font-semibold text-text">
        Preview
      </h3>
      {asked.length > 0 && (
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-muted">Try with</span>
          {asked.map((a) => (
            <label key={a} className="flex items-center gap-2 text-text">
              {a}
              <input value={tryWith[a] ?? ""} onChange={(e) => setTryWith((t) => ({ ...t, [a]: e.target.value }))} className={`${fieldClass} w-32`} />
            </label>
          ))}
        </div>
      )}
      <div role="tablist" aria-label="Preview" onKeyDown={onKey} className="flex gap-1 self-start rounded-[12px] border border-line p-1">
        {(["result", "yaml"] as const).map((t, i) => (
          <button
            key={t}
            ref={(el) => {
              tabs.current[i] = el;
            }}
            type="button"
            role="tab"
            id={`${id}-${t}`}
            aria-selected={tab === t}
            aria-controls={`${id}-${t}-panel`}
            tabIndex={tab === t ? 0 : -1}
            onClick={() => setTab(t)}
            className={`min-h-9 rounded-[8px] px-3 text-sm font-medium focus-visible:outline-2 focus-visible:outline-accent ${tab === t ? "bg-surface-2 text-text" : "text-muted"}`}
          >
            {t === "result" ? "Result" : "YAML"}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`${id}-${tab}-panel`} aria-labelledby={`${id}-${tab}`}>
        {tab === "result" && !runner ? (
          // Opened from the note's bar on a server that doesn't run queries yet: nothing to run it with.
          <p className="text-muted">The result shows here once queries run on this server. The YAML tab shows what Save writes.</p>
        ) : tab === "result" ? (
          <BaseBlock request={{ path, block, view, args, source: ran }} />
        ) : (
          <pre className="overflow-x-auto rounded-[10px] border border-line bg-bg p-3 font-mono text-[13px] text-text">{yaml}</pre>
        )}
      </div>
    </section>
  );
}

/**
 * The dialog around the editor: Cancel and Save, and the one question before changes are thrown away. `onSave` writes
 * the note and answers null, or the sentence that stopped it; the dialog then stays open with the sentence.
 */
export default function QueryEditorDialog({ onSave, onClose, ...props }: Omit<Props, "onChange"> & { onSave(next: string): Promise<string | null>; onClose(): void }) {
  const [next, setNext] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const questionId = useId();
  const cancel = () => (next === null ? onClose() : setAsking(true));
  const save = async () => {
    if (next === null) return onClose();
    setSaving(true);
    const refused = await onSave(next);
    setSaving(false);
    if (refused === null) onClose();
    else setSaid(refused);
  };

  return (
    <WindowFrame kind="navigated" title="Edit query" onClose={cancel}>
      <div className="flex min-h-full flex-col">
        <div className="flex-1">
          <QueryEditor {...props} onChange={setNext} />
        </div>
        {said && (
          <p role="alert" className="mx-4 mb-2 rounded-[12px] border border-line bg-surface-2 px-3.5 py-2 text-sm text-text">
            {said}
          </p>
        )}
        <div className="sticky bottom-0 flex flex-none justify-end gap-3 border-t border-line bg-surface px-4 py-3">
          <button type="button" onClick={cancel} className={secondaryButtonClass}>
            Cancel
          </button>
          <button type="button" disabled={saving} onClick={() => void save()} className={`${primaryButtonClass} w-auto`}>
            Save
          </button>
        </div>
      </div>
      {asking && (
        <LeaveDialog id={questionId} title="Discard your changes to this query?" stayLabel="Keep editing" leaveLabel="Discard" onStay={() => setAsking(false)} onLeave={onClose} />
      )}
    </WindowFrame>
  );
}

