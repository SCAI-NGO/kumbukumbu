// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useId } from "react";
import { useTranslation } from "react-i18next";
import { upstreamName, useAi } from "../ai/api";
import { api, call } from "../api/client";
import { errorText } from "../api/error-text";
import { FormError, primaryButtonClass, secondaryButtonClass } from "../components/form";
import { useDialog } from "../hooks/useDialog";
import type { VoiceInfo } from "../voice/api";
import { endAsking, useAsked, type Asked } from "./store";

/** The question asked, rendered once beside the windows, over whatever asked it. */
export default function OutsideNotice() {
  const asked = useAsked((s) => s.asked);
  return asked ? <Notice {...asked} /> : null;
}

/** What goes to which provider and under whose terms; the yes is kept with her account, then what she started goes on. */
function Notice({ provider, what, then }: Asked) {
  const { t } = useTranslation();
  const id = useId();
  const dialog = useDialog<HTMLDivElement>(endAsking);
  const queryClient = useQueryClient();
  const ai = useAi().data;
  const voice = provider === "elevenlabs";
  const name = voice ? "ElevenLabs" : ai ? upstreamName(ai, provider) : provider;
  const agree = useMutation({
    mutationFn: () => call(api.PATCH("/api/account/settings", { body: { providersTold: [provider] } })),
    onSuccess: () => {
      if (voice) queryClient.setQueryData<VoiceInfo | null>(["voice"], (info) => info && { ...info, askRead: false, askDictate: false });
      // Closed meanwhile: told, but nothing goes on.
      if (useAsked.getState().asked?.then !== then) return;
      endAsking();
      then();
    },
  });

  return (
    // Over what can ask it: a window (`z-[55]`), the lightbox, zen mode.
    <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/55 sm:items-center">
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        aria-describedby={`${id}-text`}
        className="k-sheet flex max-h-full w-full max-w-md flex-col gap-4 overflow-y-auto rounded-t-[16px] border border-line bg-surface p-4 pb-[max(20px,env(safe-area-inset-bottom))] sm:rounded-[16px]"
      >
        <h2 id={`${id}-title`} className="text-[1.375rem] font-bold break-words text-text">
          {t(`outside.title.${what === "read" ? "note" : what}`, { provider: name })}
        </h2>
        <div id={`${id}-text`} className="flex flex-col gap-2 text-text-body">
          <p>{t(voice ? "outside.voice" : "outside.ai")}</p>
          <p>{t("outside.terms", { provider: name })}</p>
          <p className="text-sm text-muted">{t("outside.once")}</p>
        </div>
        {agree.isError && <FormError>{errorText(agree.error)}</FormError>}
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={agree.isPending} onClick={() => agree.mutate()} className={primaryButtonClass.replace("w-full", "w-auto")}>
            {t("shell.embeddings.sendTo", { provider: name })}
          </button>
          <button type="button" onClick={endAsking} className={secondaryButtonClass}>
            {t("outside.notNow")}
          </button>
        </div>
      </div>
    </div>
  );
}
