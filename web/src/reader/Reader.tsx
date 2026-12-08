// SPDX-License-Identifier: AGPL-3.0-or-later
import { createContext, useContext, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import ReactMarkdown, { defaultUrlTransform, type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import SvgDrawing from "./SvgDrawing";
import { remarkHideBlockIds } from "./blockIds";
import { atxHeading, headingText } from "./headings";
import { makeAiLink, readAgain, readFile, readWithCode, type AiLinkResult, type ReaderCopy, type ReaderNote, type ReadResult } from "./readerApi";
import { snapshotText, untilText } from "./snapshot";

type State = { kind: "loading" } | { kind: "failed" } | ReadResult;

const buttonClass =
  "min-h-11 rounded-[8px] border border-line bg-surface px-4 text-[0.875rem] text-text focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-60";

const webLink = (href: string | undefined) => {
  try {
    return !!href && ["http:", "https:", "mailto:"].includes(new URL(href).protocol);
  } catch {
    return false;
  }
};

const copiedImageClass = "my-3 max-w-full rounded-[8px]";

/** The size an image's alt ends with, as Obsidian writes it (`flow.png|300`, `flow.png|300x200`; ADR 0115), and the alt without it. */
function sized(alt: string): { alt: string; width?: number; height?: number } {
  const m = /^([\s\S]*)\|(\d{1,5})(?:x(\d{1,5}))?$/.exec(alt);
  if (!m || Number(m[2]) === 0 || m[3] === "0") return { alt };
  return { alt: m[1], width: Number(m[2]), height: m[3] === undefined ? undefined : Number(m[3]) };
}

/** A file of the copy, fetched with the reader cookie and the copy's id, and shown from a blob URL (the page's CSP allows no other). */
function CopiedImage({ copy, index, alt: written }: { copy: string; index: number; alt: string }) {
  // Attributes, not a style: the page's CSP takes no inline style.
  const { alt, width, height } = sized(written);
  const [src, setSrc] = useState<string>();
  const [svg, setSvg] = useState<Blob>();
  const [broken, setBroken] = useState(false);
  useEffect(() => {
    let url: string | undefined;
    let gone = false;
    readFile(copy, index).then(
      (blob) => {
        if (gone) return;
        // An SVG is drawn in the page (ADR 0095), rebuilt from the allowlist; it shows as an image only if it can't be.
        if (blob.type.startsWith("image/svg+xml")) return setSvg(blob);
        url = URL.createObjectURL(blob);
        setSrc(url);
      },
      () => undefined,
    );
    return () => {
      gone = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [copy, index]);
  if (broken) return <span className="font-mono text-[0.85em] text-muted">{alt}</span>;
  if (svg) return <SvgDrawing blob={svg} name={alt} className={`${copiedImageClass} h-auto`} onBroken={() => setBroken(true)} />;
  return src ? (
    <img src={src} alt={alt} width={width} height={height} onError={() => setBroken(true)} className={`${copiedImageClass} ${height === undefined ? "h-auto" : "object-contain object-left-top"}`} />
  ) : null;
}

/** The copy's id and the indices of its files: an `f/<n>` that names none of them is no image. In a bundle, `map[n]`
 * is the copy's file the note's own `f/n` shows. */
const Files = createContext<{ copy: string; indices: ReadonlySet<number>; map?: readonly number[] }>({ copy: "", indices: new Set() });

/** A bundle's notes by id, how to go to one, and whether this is an embedded note (whose embeds stay links). */
const Bundle = createContext<{ notes: ReadonlyMap<number, ReaderNote>; go(id: number, heading: string): void; embedded: boolean } | null>(null);

/** `#kn-3` or `#kn-3/Big%20idea`: a link to note 3 of the copy, at a heading (Publish 2.0). */
export const noteLink = (href: string | undefined) => {
  const m = href === undefined ? null : /^#kn-(\d+)(?:\/(.*))?$/.exec(href);
  if (!m) return null;
  let heading = "";
  try {
    heading = decodeURIComponent(m[2] ?? "");
  } catch {
    heading = "";
  }
  return { id: Number(m[1]), heading };
};

// Only the copy's own files (`f/<n>`): an image from anywhere else would tell a third party who reads, and when.
function CopyImage({ src, alt }: { src?: string; alt?: string }) {
  const files = useContext(Files);
  const local = src === undefined ? undefined : /^f\/(\d+)$/.exec(src)?.[1];
  const index = local === undefined ? undefined : files.map ? files.map[Number(local)] : Number(local);
  return index !== undefined && files.indices.has(index) ? <CopiedImage copy={files.copy} index={index} alt={alt ?? ""} /> : null;
}

/** A link to another note of the copy: it goes there within the page; one to a note that left the copy is its text. */
function NoteLinkTo({ href, children }: { href: string; children: ReactNode }) {
  const bundle = useContext(Bundle);
  const target = noteLink(href);
  if (!bundle || !target || !bundle.notes.has(target.id)) return <>{children}</>;
  return (
    <a
      href={`#/${target.id}`}
      onClick={(e) => {
        e.preventDefault();
        bundle.go(target.id, target.heading);
      }}
      className="text-accent-text underline decoration-accent/45 underline-offset-[3px]"
    >
      {children}
    </a>
  );
}

const fence = /^ {0,3}(`{3,}|~{3,})/;

/**
 * The part of a note an embed names (`![[Plan#Big idea]]`): its heading and what lies under it, to the next heading of
 * the same or a higher level; for a block (`^b1`), the paragraph that ends with it. Code is no heading. Null when the
 * note has no such part.
 */
export function sectionOf(markdown: string, subpath: string): string | null {
  const lines = markdown.split("\n");
  let open: string | null = null;
  const outside = lines.map((line) => {
    const f = fence.exec(line)?.[1];
    if (open === null && f) open = f[0];
    else if (open !== null && f?.[0] === open) {
      open = null;
      return false;
    }
    return open === null;
  });
  if (subpath.startsWith("^")) {
    const id = subpath.slice(1);
    const at = lines.findIndex((line, i) => outside[i] && line.trimEnd().endsWith(` ^${id}`));
    if (at < 0) return null;
    let [from, to] = [at, at];
    while (from > 0 && outside[from - 1] && lines[from - 1].trim()) from--;
    while (to + 1 < lines.length && outside[to + 1] && lines[to + 1].trim()) to++;
    return lines.slice(from, to + 1).join("\n");
  }
  const wanted = subpath.trim().toLowerCase();
  const level = (i: number) => (outside[i] ? (atxHeading(lines[i])?.level ?? 0) : 0);
  const at = lines.findIndex((line, i) => level(i) > 0 && headingText(atxHeading(line)!.text) === wanted);
  if (at < 0) return null;
  let end = at + 1;
  while (end < lines.length && !(level(end) > 0 && level(end) <= level(at))) end++;
  return lines.slice(at, end).join("\n");
}

/** `![x](#kn-3)`: note 3 shown in place, one level deep, or only the part of it the embed names (`#kn-3/Heading`);
 * inside it an embed of a note is a link to it. */
function EmbeddedNote({ src, alt }: { src: string; alt: string }) {
  const bundle = useContext(Bundle);
  const target = noteLink(src);
  const note = target && bundle?.notes.get(target.id);
  const heading = target?.heading;
  const part = useMemo(() => (!note || bundle?.embedded ? null : heading ? sectionOf(note.markdown, heading) : note.markdown), [note, heading, bundle?.embedded]);
  if (!bundle || !note) return <>{alt}</>;
  if (bundle.embedded || part === null) return <NoteLinkTo href={src}>{alt || note.title}</NoteLinkTo>;
  return (
    <Bundle.Provider value={{ ...bundle, embedded: true }}>
      <NoteMarkdown note={{ ...note, markdown: part }} />
    </Bundle.Provider>
  );
}

const remarkPlugins = [remarkGfm, remarkHideBlockIds];

// At module level, so a render keeps each component, and its images, as they are. The title is the page's h1: the
// note's headings go one level down.
const components: Components = {
  h1: ({ node: _, ...props }) => <h2 className="mt-6 mb-3 text-[1.5rem] leading-tight font-bold text-text" {...props} />,
  h2: ({ node: _, ...props }) => <h3 className="mt-6 mb-2.5 text-[1.1875rem] font-bold text-text" {...props} />,
  h3: ({ node: _, ...props }) => <h4 className="mt-5 mb-2 text-[1.0625rem] font-bold text-text" {...props} />,
  h4: ({ node: _, ...props }) => <h5 className="mt-4 mb-1.5 text-[max(1rem,16px)] font-bold text-text" {...props} />,
  h5: ({ node: _, ...props }) => <h6 className="mt-4 mb-1.5 text-[0.9375rem] font-bold text-text-body" {...props} />,
  h6: ({ node: _, ...props }) => <h6 className="mt-4 mb-1.5 text-[0.875rem] font-semibold text-muted" {...props} />,
  p: ({ node: _, ...props }) => <p className="my-3" {...props} />,
  ul: ({ node: _, ...props }) => <ul className="my-3 list-disc pl-6" {...props} />,
  ol: ({ node: _, ...props }) => <ol className="my-3 list-decimal pl-6" {...props} />,
  li: ({ node: _, ...props }) => <li className="my-1 marker:text-dim" {...props} />,
  blockquote: ({ node: _, ...props }) => <blockquote className="my-3 border-l-[3px] border-accent pl-3.5 [&>p]:my-1" {...props} />,
  // A `mermaid` block too stays code here: Mermaid sets inline styles in the document while it draws, which this page's
  // CSP (style-src 'self') refuses.
  pre: ({ node: _, ...props }) => (
    <pre className="my-3 overflow-x-auto rounded-[10px] border border-line bg-surface px-3.5 py-3 font-mono text-[0.78125rem] leading-[1.6] [&>code]:bg-transparent [&>code]:p-0" {...props} />
  ),
  code: ({ node: _, ...props }) => <code className="rounded-[4px] bg-surface-2 px-[0.3125rem] py-px font-mono text-[0.85em]" {...props} />,
  strong: ({ node: _, ...props }) => <strong className="font-bold text-text" {...props} />,
  hr: () => <hr className="my-6 border-line" />,
  table: ({ node: _, ...props }) => (
    <div className="my-3 overflow-x-auto">
      <table className="border-collapse text-[0.9375rem] [&_td]:border [&_td]:border-line [&_td]:px-2 [&_td]:py-1 [&_th]:border [&_th]:border-line [&_th]:px-2 [&_th]:py-1 [&_th]:text-left" {...props} />
    </div>
  ),
  // Only web and mail links; a web link opens in a new tab that learns nothing of this page. A link to another note of
  // the copy goes there. Any other link is its text.
  a: ({ href, children }) =>
    noteLink(href) ? (
      <NoteLinkTo href={href!}>{children}</NoteLinkTo>
    ) : webLink(href) ? (
      <a
        href={href}
        {...(href!.startsWith("mailto:") ? {} : { target: "_blank" })}
        rel="noopener noreferrer nofollow"
        className="text-accent-text underline decoration-accent/45 underline-offset-[3px]"
      >
        {children}
      </a>
    ) : (
      <>{children}</>
    ),
  img: ({ src, alt }) =>
    typeof src === "string" && noteLink(src) ? <EmbeddedNote src={src} alt={alt ?? ""} /> : <CopyImage src={typeof src === "string" ? src : undefined} alt={alt} />,
};

/** One note of a bundle, its files as its own `f/n` name them. */
function NoteMarkdown({ note }: { note: ReaderNote }) {
  const files = useContext(Files);
  return (
    <Files.Provider value={{ ...files, map: note.files }}>
      <ReactMarkdown remarkPlugins={remarkPlugins} skipHtml components={components} urlTransform={keepNoteLinks}>
        {note.markdown}
      </ReactMarkdown>
    </Files.Provider>
  );
}

/** react-markdown's own check, but a link within the copy (`#kn-3`) stays as it is: it is relative, and only read here. */
const keepNoteLinks = (url: string) => (noteLink(url) ? url : defaultUrlTransform(url));

/**
 * The links and embeds to a note of the copy (`[text](#kn-3)`, `[text](#kn-3/Heading)`) in one pass, as the server
 * finds them: each `]` closes the latest `[` still open, escaped brackets aside, so brackets in the text never hide
 * where it starts. `start` is its `[`, an embed's `!` the character before.
 */
const noteLinks = (text: string) => {
  const links: { start: number; textEnd: number; end: number; id: number }[] = [];
  const open: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "\\") i++;
    else if (c === "[") open.push(i);
    else if (c === "]" && open.length > 0) {
      const start = open.pop()!;
      const m = /^\]\(#kn-(\d{1,9})(?:\/[^)\s]*)?\)/y;
      m.lastIndex = 0;
      const found = text.startsWith("](#kn-", i) ? m.exec(text.slice(i, i + 4096)) : null;
      if (!found) continue;
      links.push({ start, textEnd: i, end: i + found[0].length, id: Number(found[1]) });
      // A link holds no link: what was open inside it is its text.
      open.length = 0;
      i += found[0].length - 1;
    }
  }
  return links;
};

/**
 * The copy as one Markdown text, title first, for pasting into an AI's chat: its fetch tools can't read this page. A
 * bundle's notes each under their own heading, links between them to those headings, as the AI link gives them.
 */
export const copyMarkdown = (copy: ReaderCopy) => {
  if (!copy.notes || copy.notes.length < 2) return `# ${copy.title}\n\n${copy.markdown}`;
  const ids = new Set(copy.notes.map((n) => n.id));
  const relink = (markdown: string) => {
    let out = "";
    let at = 0;
    for (const link of noteLinks(markdown)) {
      const bang = link.start > 0 && markdown[link.start - 1] === "!" ? "!" : "";
      const text = markdown.slice(link.start + 1, link.textEnd);
      out += markdown.slice(at, link.start - bang.length);
      // A note that left the copy: its text, with only the brackets unescaped that the copy escaped.
      out += ids.has(link.id) ? `${bang}[${text}](#n${link.id})` : text.replace(/\\(.)/g, (escape, c: string) => (c === "[" || c === "]" ? c : escape));
      at = link.end;
    }
    return out + markdown.slice(at);
  };
  return copy.notes.map((n) => (n.id === 0 ? `# ${copy.title}\n\n${relink(n.markdown)}` : `\n\n---\n\n# ${n.title} {#n${n.id}}\n\n${relink(n.markdown)}`)).join("");
};

// The page's CSP takes no inline style: the contents are indented by class.
const indent = ["", "pl-3", "pl-6", "pl-9", "pl-12", "pl-15"];

/** The note the address names after the code was read (`#/3`), so a reload stays on it. */
const noteInAddress = () => {
  const m = /^#\/(\d+)$/.exec(location.hash);
  return m ? Number(m[1]) : 0;
};

/** What a copy did, said for a few seconds (the app's `useCopied`, which this page can't import). */
function useSaid() {
  const { t } = useTranslation();
  const [said, setSaid] = useState<{ text: string; n: number } | null>(null);
  useEffect(() => {
    if (!said) return;
    const timer = setTimeout(() => setSaid(null), 3000);
    return () => clearTimeout(timer);
  }, [said]);
  const say = (text: string) => setSaid((s) => ({ text, n: (s?.n ?? 0) + 1 }));
  const copyText = (text: string) =>
    navigator.clipboard.writeText(text).then(
      () => say(t("common.copied")),
      () => say(t("reader.copyFailed")),
    );
  const saying = <div aria-live="polite">{said && <span key={said.n} className="text-[0.875rem] text-muted">{said.text}</span>}</div>;
  return { copyText, saying, clear: () => setSaid(null) };
}

type Made = AiLinkResult | { kind: "failed" };

const refusals = { none: "reader.aiLink.none", off: "reader.off", busy: "reader.busy", failed: "reader.aiLink.failed" } as const satisfies Record<Exclude<Made["kind"], "link">, string>;

/** The link for an AI's fetch tool, a new one with each press, the latest replacing whatever the one before showed. */
function AiLinkMade({ made }: { made: Made | null }) {
  const { t } = useTranslation();
  const { copyText, saying, clear } = useSaid();
  const link = made?.kind === "link" ? made.link : undefined;
  // A "Copied" was said of the link before.
  useEffect(() => clear(), [link]);
  return (
    <>
      {made?.kind === "link" && (
        <div className="flex w-full min-w-0 flex-wrap items-center gap-3">
          <input
            readOnly
            value={made.link}
            aria-label={t("reader.aiLink.label")}
            onFocus={(e) => e.currentTarget.select()}
            className="min-h-11 w-full min-w-0 rounded-[8px] border border-line bg-surface px-3 font-mono text-[0.8125rem] text-text focus-visible:outline-2 focus-visible:outline-accent sm:w-auto sm:flex-1"
          />
          <button type="button" onClick={() => void copyText(made.link)} className={buttonClass}>
            {t("common.copy")}
          </button>
          {saying}
        </div>
      )}
      {/* Always laid out: a live region that appears with its text is often not read out. */}
      <p aria-live="polite" className="text-[0.875rem] text-muted">
        {made === null
          ? null
          : made.kind === "link"
            ? t("reader.aiLink.valid", { time: untilText(made.expiresAt) })
            : t(refusals[made.kind])}
      </p>
    </>
  );
}

function Copy({ copy }: { copy: ReaderCopy }) {
  const { t } = useTranslation();
  const files = useMemo(() => ({ copy: copy.copy, indices: new Set(copy.files.map((f) => f.index)) }), [copy.copy, copy.files]);
  const markdown = useSaid();
  const [made, setMade] = useState<Made | null>(null);
  const pending = useRef(false);
  const latest = useRef(0);
  const notes = useMemo(() => new Map((copy.notes ?? []).map((n) => [n.id, n])), [copy.notes]);
  const [current, setCurrent] = useState(() => (notes.has(noteInAddress()) ? noteInAddress() : 0));
  const [contents, setContents] = useState(false);
  const [heading, setHeading] = useState("");
  const article = useRef<HTMLElement>(null);
  // Back and forward go between the notes of the copy.
  useEffect(() => {
    if (notes.size === 0) return;
    const back = () => setCurrent(notes.has(noteInAddress()) ? noteInAddress() : 0);
    addEventListener("popstate", back);
    return () => removeEventListener("popstate", back);
  }, [notes]);
  // To the heading a link names, or to the top of the note.
  useEffect(() => {
    const target = heading
      ? [...(article.current?.querySelectorAll("h2, h3, h4, h5, h6") ?? [])].find((h) => h.textContent?.trim() === heading.replace(/^\^.*/, "").trim())
      : null;
    (target ?? article.current)?.scrollIntoView?.({ block: "start" });
  }, [current, heading]);
  const bundle = useMemo(
    () =>
      notes.size === 0
        ? null
        : {
            notes,
            embedded: false,
            go: (id: number, at: string) => {
              history.pushState(null, "", `#/${id}`);
              setContents(false);
              setHeading(at);
              setCurrent(id);
            },
          },
    [notes],
  );
  // Not disabled while it waits, so the focus stays on it; a press meanwhile does nothing.
  const make = () => {
    if (pending.current) return;
    pending.current = true;
    const id = ++latest.current;
    const settle = (next: Made) => {
      pending.current = false;
      if (id === latest.current) setMade(next);
    };
    makeAiLink(copy.copy).then(settle, () => settle({ kind: "failed" }));
  };
  const note = notes.get(current);
  return (
    <article ref={article}>
      <h1 className="text-[1.75rem] leading-tight font-bold text-text">{note && current !== 0 ? note.title : copy.title}</h1>
      <p className="mt-1 mb-4 font-mono text-[0.75rem] text-muted">{snapshotText(copy.snapshotAt)}</p>
      <div className="mb-6 flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-3">
          {bundle && (
            <button type="button" aria-expanded={contents} onClick={() => setContents((c) => !c)} className={buttonClass}>
              {t("reader.contents")}
            </button>
          )}
          <button type="button" onClick={() => void markdown.copyText(copyMarkdown(copy))} className={buttonClass}>
            {t("reader.copyMarkdown")}
          </button>
          <button type="button" onClick={make} className={buttonClass}>
            {t("reader.aiLink.label")}
          </button>
          {markdown.saying}
        </div>
        {bundle && contents && (
          <nav aria-label={t("reader.contents")}>
            <ol className="flex flex-col gap-1 rounded-[10px] border border-line bg-surface p-3">
              {[...notes.values()].map((n) => (
                <li key={n.id} className={indent[Math.min(n.depth, 5)]}>
                  <a
                    href={`#/${n.id}`}
                    aria-current={n.id === current ? "page" : undefined}
                    onClick={(e) => {
                      e.preventDefault();
                      bundle.go(n.id, "");
                    }}
                    className="text-accent-text underline decoration-accent/45 underline-offset-[3px] aria-[current=page]:font-bold"
                  >
                    {n.title}
                  </a>
                </li>
              ))}
            </ol>
          </nav>
        )}
        <AiLinkMade made={made} />
      </div>
      <div className="text-[max(1rem,16px)] leading-[1.6] break-words text-text-body">
        <Files.Provider value={files}>
          {bundle && note ? (
            <Bundle.Provider value={bundle}>
              <NoteMarkdown note={note} />
            </Bundle.Provider>
          ) : (
            <ReactMarkdown remarkPlugins={remarkPlugins} skipHtml components={components}>
              {copy.markdown}
            </ReactMarkdown>
          )}
        </Files.Provider>
      </div>
    </article>
  );
}

function CodeForm({ wrong, pending, onRead }: { wrong: boolean; pending: boolean; onRead: (code: string) => void }) {
  const { t } = useTranslation();
  const [code, setCode] = useState("");
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (code.trim()) onRead(code.trim());
  };
  return (
    <form onSubmit={submit} aria-label={t("reader.form.label")} aria-busy={pending} className="flex flex-col gap-3">
      <label htmlFor="reader-code" className="text-[0.9375rem] text-text">
        {t("reader.form.enterCode")}
      </label>
      <input
        id="reader-code"
        value={code}
        onChange={(e) => setCode(e.target.value)}
        autoComplete="off"
        autoCapitalize="characters"
        autoCorrect="off"
        spellCheck={false}
        aria-invalid={wrong}
        aria-describedby={wrong ? "reader-code-wrong" : undefined}
        className="min-h-11 rounded-[8px] border border-line bg-surface px-3 font-mono text-[0.9375rem] text-text focus-visible:outline-2 focus-visible:outline-accent"
      />
      {wrong && (
        <p id="reader-code-wrong" role="alert" className="text-[0.875rem] text-warning">
          {t("reader.form.wrong")}
        </p>
      )}
      <button
        type="submit"
        disabled={pending}
        className="min-h-11 self-start rounded-[8px] bg-accent px-4 font-medium text-on-accent focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-60"
      >
        {t("reader.form.read")}
      </button>
    </form>
  );
}

/** The link asks for its reader password (ADR 0128): the code stays in the page's memory meanwhile, never in the address. */
function PasswordForm({ wrong, pending, onRead }: { wrong: boolean; pending: boolean; onRead: (password: string) => void }) {
  const { t } = useTranslation();
  const [password, setPassword] = useState("");
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (password) onRead(password);
  };
  return (
    <form onSubmit={submit} aria-label={t("reader.password.label")} aria-busy={pending} className="flex flex-col gap-3">
      <label htmlFor="reader-password" className="text-[0.9375rem] text-text">
        {t("reader.password.enter")}
      </label>
      <input
        id="reader-password"
        type="password"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        autoComplete="off"
        // eslint-disable-next-line jsx-a11y/no-autofocus -- the one field of the page, asked for right after the link opened it
        autoFocus
        aria-invalid={wrong}
        aria-describedby={wrong ? "reader-password-wrong" : undefined}
        className="min-h-11 rounded-[8px] border border-line bg-surface px-3 text-[0.9375rem] text-text focus-visible:outline-2 focus-visible:outline-accent"
      />
      {wrong && (
        <p id="reader-password-wrong" role="alert" className="text-[0.875rem] text-warning">
          {t("reader.password.wrong")}
        </p>
      )}
      <button
        type="submit"
        disabled={pending || !password}
        className="min-h-11 self-start rounded-[8px] bg-accent px-4 font-medium text-on-accent focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-60"
      >
        {t("reader.form.read")}
      </button>
    </form>
  );
}

export default function Reader() {
  const { t } = useTranslation();
  const [state, setState] = useState<State>({ kind: "loading" });
  const [wrong, setWrong] = useState(false);
  const [pending, setPending] = useState(false);
  const started = useRef(false);
  const latest = useRef(0);
  // The code last read with, for a link that asks for its password next.
  const code = useRef<string | null>(null);

  const readWith = (typed: string) => {
    code.current = typed;
    return readWithCode(typed);
  };

  // Only the latest request's answer counts: an earlier one that comes in late would replace what it shows.
  const read = (request: Promise<ReadResult>, withCode: boolean) => {
    if (!withCode) code.current = null;
    const id = ++latest.current;
    setPending(true);
    const settle = (next: State, wrongCode: boolean) => {
      if (id !== latest.current) return;
      setPending(false);
      setWrong(wrongCode);
      setState(next);
    };
    request.then(
      (result) => settle(result, withCode && result.kind === "none"),
      () => settle({ kind: "failed" }, false),
    );
  };

  useEffect(() => {
    // Once, even when React runs effects twice: the second run would find the fragment gone.
    if (started.current) return;
    started.current = true;
    const typed = location.hash.startsWith("#/") ? "" : location.hash.slice(1);
    if (typed) {
      // Out of the address bar, the history and any later copy of the URL before the code goes anywhere.
      history.replaceState(null, "", location.pathname + location.search);
      read(readWith(typed), true);
    } else {
      read(readAgain(), false);
    }
  }, []);

  // A code pasted into the same tab changes only the hash: it is read as a first load reads it, and the copy shown leaves.
  // The copy's own addresses (`#/3`, `#kn-3…`, `#n3`) are no codes.
  useEffect(() => {
    const on = () => {
      const hash = location.hash;
      if (!hash || /^#\/\d+$/.test(hash) || /^#kn-\d+(\/.*)?$/.test(hash) || /^#n\d+$/.test(hash)) return;
      history.replaceState(null, "", location.pathname + location.search);
      setState({ kind: "loading" });
      setWrong(false);
      read(readWith(hash.slice(1)), true);
    };
    addEventListener("hashchange", on);
    return () => removeEventListener("hashchange", on);
  }, []);

  return (
    <main className="mx-auto max-w-[45rem] px-5 py-10">
      {state.kind === "loading" && <p className="text-muted">{t("reader.loading")}</p>}
      {state.kind === "copy" && <Copy key={state.copy.copy} copy={state.copy} />}
      {(state.kind === "none" || (state.kind === "password" && !code.current)) && (
        <CodeForm wrong={wrong} pending={pending} onRead={(typed) => read(readWith(typed), true)} />
      )}
      {state.kind === "password" && code.current && (
        <PasswordForm wrong={state.wrong} pending={pending} onRead={(password) => read(readWithCode(code.current!, password), true)} />
      )}
      {state.kind === "off" && <p className="text-text-body">{t("reader.off")}</p>}
      {state.kind === "busy" && <p className="text-text-body">{t("reader.busy")}</p>}
      {state.kind === "failed" && <p className="text-text-body">{t("reader.failed")}</p>}
    </main>
  );
}
