// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Info, KeyRound } from "lucide-react";
import { useId, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { api, call } from "../../api/client";
import { errorText } from "../../api/error-text";
import { dangerButtonClass, FormError, inputClass, labelClass, primaryButtonClass, secondaryButtonClass } from "../../components/form";
import { useDialog } from "../../hooks/useDialog";
import { formatLocale } from "../../i18n/i18n";
import { useVoice, type VoiceCapability, type VoiceInfo, type VoicePage, type VoiceUsage } from "../../voice/api";
import VoicePicker from "../../voice/VoicePicker";
import { Section } from "./Section";

/** The page's primary action at its own width (spec §10.3), as on Semantic search. */
const accentButtonClass = `${primaryButtonClass.replace("w-full ", "").replace("min-h-12", "min-h-11")} flex-none`;
const dangerGhostClass =
  "min-h-11 flex-none rounded-[10px] border border-danger px-4 font-medium text-danger hover:bg-danger/10 focus-visible:outline-2 focus-visible:outline-accent";
const dialogFrame = "fixed inset-0 z-50 flex items-end justify-center bg-bg/80 p-4 sm:items-center";
const dialogClass = "flex max-h-full w-full max-w-sm flex-col gap-4 overflow-y-auto rounded-[14px] border border-line bg-surface-2 p-5";

/** Reading is billed in characters; about 900 of them are a minute of speech (voice spec, decision 11). */
const CHARACTERS_A_MINUTE = 900;
const regions = new Set(["default", "us", "eu", "in", "sg"]);

/**
 * External › Voice (voice spec, decisions 3, 6, 11 and 14): where the text and audio go, one's own ElevenLabs key where
 * the server takes them, this month's use where the operator pays, and the voice to read with on this device.
 */
export default function VoiceSection() {
  const { data: info } = useVoice();
  if (!info) return null;
  return info.page ? <VoicePageSection info={info} page={info.page} /> : <VoiceKeySection info={info} />;
}

/** Today's screen, where the operator's `KUMBU_VOICE` settings decide. */
function VoiceKeySection({ info }: { info: VoiceInfo }) {
  const { t } = useTranslation();
  const [asking, setAsking] = useState<"key" | "remove" | null>(null);
  const region = regions.has(info.region) ? info.region : "default";

  return (
    <Section title={t("voice.settings.title")}>
      <p className="text-text-body">{t("voice.settings.intro")}</p>
      <p role="note" className="flex gap-2 rounded-[12px] border border-flag-blue/40 bg-flag-blue/10 p-3 text-sm text-text">
        <Info aria-hidden="true" className="mt-0.5 size-4 flex-none text-flag-blue" />
        <span>
          {t("voice.settings.privacy", { region: t(`voice.settings.regions.${region as "default"}`) })}{" "}
          {info.zeroRetention ? t("voice.settings.zeroRetention") : t("voice.settings.kept")}
        </span>
      </p>
      {info.byok && <KeyGroup info={info} onAsk={setAsking} />}
      {info.usage && <Usage usage={info.usage} />}
      {info.ready ? <VoicePicker info={info} /> : <p className="text-text-body">{t("voice.settings.needsKey")}</p>}
      {asking === "key" && <KeyDialog replacing={info.last4 != null} onClose={() => setAsking(null)} />}
      {asking === "remove" && <RemoveDialog onClose={() => setAsking(null)} />}
    </Section>
  );
}

/** Where the admin's page decides: what the server provides for each capability, and a key of one's own where it may be added. */
function VoicePageSection({ info, page }: { info: VoiceInfo; page: VoicePage }) {
  const { t } = useTranslation();
  const [asking, setAsking] = useState<"key" | "remove" | null>(null);
  const region = regions.has(info.region) ? info.region : "default";
  const own = page.read.own || page.dictate.own;
  return (
    <Section title={t("voice.settings.title")}>
      <p className="text-text-body">{t("voice.settings.intro")}</p>
      <p role="note" className="flex gap-2 rounded-[12px] border border-flag-blue/40 bg-flag-blue/10 p-3 text-sm text-text">
        <Info aria-hidden="true" className="mt-0.5 size-4 flex-none text-flag-blue" />
        <span>
          {t("voice.settings.privacy", { region: t(`voice.settings.regions.${region as "default"}`) })}{" "}
          {info.zeroRetention ? t("voice.settings.zeroRetention") : t("voice.settings.kept")}
        </span>
      </p>
      <Offer label={t("voice.settings.reading")} capability={page.read} of="serverReadOf" free="serverReadFree" none="noRead" />
      <Offer label={t("voice.settings.dictation")} capability={page.dictate} of="serverDictateOf" free="serverDictateFree" none="noDictate" />
      {own && <p className="text-text-body">{t(page.read.own && page.dictate.own ? "voice.settings.ownKeyBoth" : page.read.own ? "voice.settings.ownKeyRead" : "voice.settings.ownKeyDictate")}</p>}
      {own && <KeyGroup info={info} onAsk={setAsking} />}
      {info.read ? <VoicePicker info={info} /> : page.read.own && <p className="text-text-body">{t("voice.settings.needsKey")}</p>}
      {asking === "key" && <KeyDialog replacing={info.last4 != null} onClose={() => setAsking(null)} />}
      {asking === "remove" && <RemoveDialog page={page} onClose={() => setAsking(null)} />}
    </Section>
  );
}

/** One capability: this month's use of the server's key against its allowance, that only a key of one's own serves it, or that the server doesn't offer it. */
function Offer({ label, capability, of, free, none }: { label: string; capability: VoiceCapability; of: "serverReadOf" | "serverDictateOf"; free: "serverReadFree" | "serverDictateFree"; none: "noRead" | "noDictate" }) {
  const { t } = useTranslation();
  const n = (value: number) => value.toLocaleString(formatLocale());
  const id = useId();
  const used = n(capability.used ?? 0);
  return (
    <div role="group" aria-labelledby={id} className="flex flex-col gap-1">
      <span id={id} className={labelClass}>
        {label}
      </span>
      <span className="text-text-body">
        {!capability.server ? t(capability.own ? "voice.settings.ownOnly" : `voice.settings.${none}`) : capability.allowed == null ? t(`voice.settings.${free}`, { used }) : t(`voice.settings.${of}`, { used, allowed: n(capability.allowed) })}
      </span>
    </div>
  );
}

/** One's own ElevenLabs key: saved (by its last four) or not, with its dialogs' buttons. */
function KeyGroup({ info, onAsk }: { info: VoiceInfo; onAsk(asking: "key" | "remove"): void }) {
  const { t } = useTranslation();
  const id = useId();
  return (
    <div role="group" aria-labelledby={`${id}-key`} className="flex flex-wrap items-center gap-3 rounded-[12px] border border-line p-4">
      <KeyRound aria-hidden="true" className="size-5 flex-none text-muted" />
      <div className="min-w-0 flex-1 basis-48">
        <h3 id={`${id}-key`} className="font-medium text-text">
          {t("voice.settings.key")}
        </h3>
        <p className="text-[0.875rem] text-text-body">{info.last4 ? t("voice.settings.saved", { last4: info.last4 }) : t("voice.settings.notSaved")}</p>
      </div>
      {info.last4 ? (
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => onAsk("key")} className={secondaryButtonClass}>
            {t("voice.settings.replace")}
          </button>
          <button type="button" onClick={() => onAsk("remove")} className={dangerGhostClass}>
            {t("voice.settings.remove")}
          </button>
        </div>
      ) : (
        <button type="button" onClick={() => onAsk("key")} className={accentButtonClass}>
          {t("voice.settings.add")}
        </button>
      )}
    </div>
  );
}

/** This month's reading and dictation, each of its allowance with a small bar, or without a limit. */
function Usage({ usage }: { usage: VoiceUsage }) {
  const { t } = useTranslation();
  const id = useId();
  const n = (value: number) => value.toLocaleString(formatLocale());
  const characters = Number(usage.characters);
  const charactersAllowed = usage.charactersAllowed == null ? null : Number(usage.charactersAllowed);
  const minutes = Math.round(Number(usage.seconds) / 60);
  const minutesAllowed = usage.secondsAllowed == null ? null : Math.round(Number(usage.secondsAllowed) / 60);
  const spoken = (c: number) => n(Math.round(c / CHARACTERS_A_MINUTE));
  return (
    <div role="group" aria-labelledby={`${id}-month`} className="flex flex-col gap-3 rounded-[12px] border border-line p-4">
      <h3 id={`${id}-month`} className="font-medium text-text">
        {t("voice.settings.month")}
      </h3>
      <Figure
        label={t("voice.settings.reading")}
        used={characters}
        allowed={charactersAllowed}
        text={
          charactersAllowed == null
            ? t("voice.settings.readingFree", { used: n(characters), minutes: spoken(characters) })
            : t("voice.settings.readingOf", { used: n(characters), allowed: n(charactersAllowed), minutes: spoken(characters), allowedMinutes: spoken(charactersAllowed) })
        }
      />
      <Figure
        label={t("voice.settings.dictation")}
        used={minutes}
        allowed={minutesAllowed}
        text={minutesAllowed == null ? t("voice.settings.dictationFree", { used: n(minutes) }) : t("voice.settings.dictationOf", { used: n(minutes), allowed: n(minutesAllowed) })}
      />
      <p className="text-sm text-muted">{t("voice.settings.monthHint")}</p>
    </div>
  );
}

/** One use: its label, the figure, and a bar (red above 80 %) where there is an allowance, as storage shows it. */
function Figure({ label, used, allowed, text }: { label: string; used: number; allowed: number | null; text: string }) {
  const percent = allowed == null ? 0 : allowed > 0 ? Math.min(100, Math.round((used / allowed) * 100)) : 100;
  return (
    <div className="flex flex-col gap-1">
      <span className={labelClass}>{label}</span>
      <span className="text-text-body">{text}</span>
      {allowed != null && (
        <span role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} className="h-1.5 w-full max-w-60 overflow-hidden rounded-full bg-line">
          <span className={`block h-full ${percent > 80 ? "bg-danger" : "bg-accent"}`} style={{ width: `${percent}%` }} />
        </span>
      )}
    </div>
  );
}

/** The key, typed once: checked with ElevenLabs on saving, then kept encrypted and shown again by its last four only. */
function KeyDialog({ replacing, onClose }: { replacing: boolean; onClose(): void }) {
  const { t } = useTranslation();
  const id = useId();
  const dialog = useDialog<HTMLFormElement>(onClose);
  const queryClient = useQueryClient();
  const [key, setKey] = useState("");
  const save = useMutation({
    mutationFn: async () => (await call(api.PUT("/api/voice/key", { body: { key: key.trim() } }))) as VoiceInfo,
    onSuccess: async (info: VoiceInfo) => {
      queryClient.setQueryData(["voice"], info);
      // Another key may be another account, with other voices.
      await queryClient.invalidateQueries({ queryKey: ["voice", "voices"] });
      onClose();
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (key.trim()) save.mutate();
  };

  return (
    <div className={dialogFrame}>
      <form ref={dialog} role="dialog" aria-modal="true" aria-labelledby={`${id}-title`} onSubmit={submit} className={dialogClass}>
        <h2 id={`${id}-title`} className="text-lg font-bold text-text">
          {replacing ? t("voice.settings.replaceTitle") : t("voice.settings.addTitle")}
        </h2>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-key`} className={labelClass}>
            {t("voice.settings.key")}
          </label>
          <input
            id={`${id}-key`}
            type="password"
            value={key}
            onChange={(e) => setKey(e.target.value)}
            aria-describedby={`${id}-hint`}
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            data-1p-ignore="true"
            data-lpignore="true"
            data-bwignore="true"
            className={`${inputClass} font-mono`}
          />
          <p id={`${id}-hint`} className="text-sm text-muted">
            {t("voice.settings.keyHint")}
          </p>
          <p className="text-sm text-text-body">{t("outside.ownKey.voice", { provider: "ElevenLabs" })}</p>
        </div>
        {save.isError && <FormError>{errorText(save.error)}</FormError>}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className={secondaryButtonClass}>
            {t("common.cancel")}
          </button>
          <button type="submit" disabled={save.isPending || !key.trim()} className={accentButtonClass}>
            {t("voice.settings.saveKey")}
          </button>
        </div>
      </form>
    </div>
  );
}

function removeTextKey(page: VoicePage) {
  const read = page.read.own && !page.read.server;
  const dictate = page.dictate.own && !page.dictate.server;
  return read && dictate ? "voice.settings.removeBoth" : read ? "voice.settings.removeRead" : dictate ? "voice.settings.removeDictate" : "voice.settings.removeNone";
}

/** `page` where the admin's page decides: only the capabilities without a server key stop with the key. */
function RemoveDialog({ page, onClose }: { page?: VoicePage; onClose(): void }) {
  const { t } = useTranslation();
  const id = useId();
  const dialog = useDialog<HTMLDivElement>(onClose);
  const queryClient = useQueryClient();
  const remove = useMutation({
    mutationFn: () => call(api.DELETE("/api/voice/key")),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["voice"] });
      onClose();
    },
  });

  return (
    <div className={dialogFrame}>
      <div ref={dialog} role="alertdialog" aria-modal="true" aria-labelledby={`${id}-title`} aria-describedby={`${id}-text`} className={dialogClass}>
        <h2 id={`${id}-title`} className="text-lg font-bold text-text">
          {t("voice.settings.removeTitle")}
        </h2>
        <p id={`${id}-text`} className="text-text-body">
          {page ? t(removeTextKey(page)) : t("voice.settings.removeText")}
        </p>
        {remove.isError && <FormError>{errorText(remove.error)}</FormError>}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className={secondaryButtonClass}>
            {t("common.cancel")}
          </button>
          <button type="button" disabled={remove.isPending} onClick={() => remove.mutate()} className={dangerButtonClass.replace("min-h-12", "min-h-11")}>
            {t("voice.settings.removeKey")}
          </button>
        </div>
      </div>
    </div>
  );
}
