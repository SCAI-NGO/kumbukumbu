// SPDX-License-Identifier: AGPL-3.0-or-later
// After chatsundere's voice picker: search, filters, badges, the juvenile-voice line and listening before choosing.
import { Play, Search, ShieldAlert, Square } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { errorText } from "../api/error-text";
import { FormError, inputClass, secondaryButtonClass } from "../components/form";
import { formatLocale, mainTag } from "../i18n/i18n";
import { useChosenVoice, useVoices, voiceToUse, type Voice, type VoiceInfo } from "./api";
import { Player } from "./player";

type Kind = "all" | "own" | "premade";
type Gender = "all" | "female" | "male" | "neutral";
const kinds: readonly Kind[] = ["all", "own", "premade"];
const genders: readonly Gender[] = ["all", "female", "male", "neutral"];

const selectClass = "min-h-11 rounded-[10px] border border-line bg-surface-2 px-3 text-text focus-visible:outline-2 focus-visible:outline-accent";
const badgeClass = "rounded-[6px] border border-line px-1.5 font-mono text-[0.6875rem] tracking-[0.08em] text-muted";

const matches = (v: Voice, query: string, kind: Kind, gender: Gender) =>
  (kind === "all" || (kind === "premade") === (v.category === "premade")) &&
  (gender === "all" || v.gender?.toLowerCase() === gender) &&
  (!query || `${v.name} ${v.description ?? ""}`.toLocaleLowerCase().includes(query.toLocaleLowerCase()));

/**
 * The voice to read with, on every device (voice spec, decision 6; settings/account.ts): the account's voices, without those the juvenile-voice
 * rule hides, and a line saying how many it hid whenever it hid any, never which (decision 14). Each voice can be
 * listened to first: the server's sample sentence in the interface's language, one sample at a time.
 */
export default function VoicePicker({ info }: { info: VoiceInfo }) {
  const { t, i18n } = useTranslation();
  const id = useId();
  const voices = useVoices(true);
  const [chosen, choose] = useChosenVoice();
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<Kind>("all");
  const [gender, setGender] = useState<Gender>("all");
  const [playing, setPlaying] = useState<string | null>(null);
  const [failed, setFailed] = useState<unknown>(null);
  const player = useRef<Player | null>(null);

  const stop = () => {
    player.current?.close();
    player.current = null;
    setPlaying(null);
  };
  useEffect(() => () => player.current?.close(), []);

  const listen = async (voice: string) => {
    const wasPlaying = playing === voice;
    stop();
    setFailed(null);
    if (wasPlaying) return;
    const own = new Player();
    player.current = own;
    setPlaying(voice);
    try {
      const { end } = await own.sample(voice, mainTag(i18n.resolvedLanguage ?? i18n.language));
      // Closed once it has been heard, unless another sample took its place meanwhile.
      await new Promise((resolve) => setTimeout(resolve, Math.max(0, end - own.now) * 1000));
      if (player.current === own) stop();
    } catch (e) {
      if (player.current !== own) return;
      stop();
      setFailed(e);
    }
  };

  if (voices.isPending) return <p className="text-text-body">{t("voice.settings.picker.loading")}</p>;
  if (voices.isError)
    return (
      <div className="flex flex-col items-start gap-2">
        <FormError>{errorText(voices.error)}</FormError>
        <button type="button" onClick={() => void voices.refetch()} className={secondaryButtonClass}>
          {t("voice.settings.picker.retry")}
        </button>
      </div>
    );

  const list = voices.data.voices;
  const hidden = Number(voices.data.hidden);
  const stale = chosen != null && !list.some((v) => v.id === chosen);
  const current = stale ? null : chosen;
  const fallback = voiceToUse(info, null, list);
  const fallbackName = list.find((v) => v.id === fallback)?.name;
  const shown = list.filter((v) => matches(v, query, kind, gender));

  const playButton = (voice: string, name: string) => (
    <button
      type="button"
      aria-label={t("voice.settings.picker.listen", { name })}
      aria-pressed={playing === voice}
      onClick={() => void listen(voice)}
      className="flex size-11 flex-none items-center justify-center rounded-[10px] text-text-body hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-accent aria-pressed:text-accent"
    >
      {playing === voice ? <Square aria-hidden="true" className="size-4 animate-pulse motion-reduce:animate-none" /> : <Play aria-hidden="true" className="size-4" />}
    </button>
  );

  return (
    <div className="flex flex-col gap-3">
      {hidden > 0 && (
        <p role="note" className="flex gap-2 rounded-[12px] border border-line p-3 text-sm text-text-body">
          <ShieldAlert aria-hidden="true" className="mt-0.5 size-4 flex-none text-muted" />
          {t("voice.settings.picker.hidden", { count: hidden, n: hidden.toLocaleString(formatLocale()) })}
        </p>
      )}
      {stale && (
        <p role="status" className="rounded-[12px] border border-warning/40 bg-warning/10 p-3 text-sm text-text">
          {t("voice.settings.picker.stale")}
        </p>
      )}
      {list.length === 0 ? (
        <p className="text-text-body">{t("voice.settings.picker.none")}</p>
      ) : (
        <div className="flex flex-wrap gap-2">
          <span className="relative min-w-0 flex-1 basis-48">
            <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" />
            <input
              type="search"
              aria-label={t("voice.settings.picker.search")}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className={`${inputClass} pl-9`}
            />
          </span>
          <select aria-label={t("voice.settings.picker.kind")} value={kind} onChange={(e) => setKind(e.target.value as Kind)} className={selectClass}>
            {kinds.map((k) => (
              <option key={k} value={k}>
                {t(`voice.settings.picker.kinds.${k}`)}
              </option>
            ))}
          </select>
          <select aria-label={t("voice.settings.picker.gender")} value={gender} onChange={(e) => setGender(e.target.value as Gender)} className={selectClass}>
            {genders.map((g) => (
              <option key={g} value={g}>
                {t(`voice.settings.picker.genders.${g}`)}
              </option>
            ))}
          </select>
        </div>
      )}
      {failed != null && <FormError>{errorText(failed)}</FormError>}
      <ul role="radiogroup" aria-label={t("voice.settings.picker.label")} className="flex flex-col divide-y divide-line rounded-[12px] border border-line">
        <li className="flex items-center gap-2 px-3 py-1">
          <label className="flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-3">
            <input
              type="radio"
              name={`${id}-voice`}
              aria-label={t("voice.settings.picker.default")}
              checked={current == null}
              onChange={() => choose(null)}
              className="size-5 flex-none accent-accent"
            />
            <span className="flex min-w-0 flex-col">
              <span className="text-text">{t("voice.settings.picker.default")}</span>
              {fallbackName && <span className="truncate text-[0.8125rem] text-muted">{t("voice.settings.picker.defaultIs", { name: fallbackName })}</span>}
            </span>
          </label>
        </li>
        {shown.map((v) => (
          <li key={v.id} className="flex items-center gap-2 px-3 py-1">
            <label className="flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-3">
              <input type="radio" name={`${id}-voice`} aria-label={v.name} checked={current === v.id} onChange={() => choose(v.id)} className="size-5 flex-none accent-accent" />
              <span className="flex min-w-0 flex-col">
                <span className="flex flex-wrap items-center gap-1.5 text-text">
                  {v.name}
                  {v.language && <span className={badgeClass}>{v.language.toUpperCase()}</span>}
                  {v.category !== "premade" && <span className={badgeClass}>{t("voice.settings.picker.own")}</span>}
                </span>
                {v.description && <span className="truncate text-[0.8125rem] text-muted">{v.description}</span>}
              </span>
            </label>
            {playButton(v.id, v.name)}
          </li>
        ))}
      </ul>
      {list.length > 0 && shown.length === 0 && <p className="text-text-body">{t("voice.settings.picker.noMatch")}</p>}
    </div>
  );
}
