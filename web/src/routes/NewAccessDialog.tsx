// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useId, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { api, call } from "../api/client";
import { errorText } from "../api/error-text";
import { useVaults } from "../api/notes";
import type { components } from "../api/schema";
import { FormError, inputClass, labelClass, primaryButtonClass, secondaryButtonClass } from "../components/form";
import { useDialog } from "../hooks/useDialog";
import { ExpiryPicker, grant, publishing, useChosenRights, VaultMatrix } from "./accessForm";
import { FetchSwitch, useCurlEnabled } from "./MayFetch";

type Connection = components["schemas"]["ConnectionView"];
type DavShare = components["schemas"]["DavShareView"];

/** How an agent connects: an app through OAuth, an API key, or a drive over WebDAV. */
export type AccessKind = "app" | "key" | "share";

/** What the dialog made, for its result step: the app's address, the key shown once, the share's password. */
export type Created =
  | { kind: "app"; connection: Connection }
  | { kind: "key"; name: string; key: string }
  | { kind: "share"; share: DavShare; password: string };

// Each kind's words are under routes.newAccess.<id>: label, text, title, button and placeholder.
const kinds: readonly AccessKind[] = ["app", "key", "share"];

/** The primary button, neutral grey while it can't be pressed rather than a dimmed accent (UX package spec §8). */
const createClass = primaryButtonClass.replace("disabled:opacity-40", "disabled:bg-raised disabled:text-dim");

// A neutral raised card when chosen, never the accent (UX package spec §0.9).
const cardClass =
  "flex min-h-11 flex-1 basis-32 cursor-pointer flex-col gap-0.5 rounded-[10px] border border-line px-3 py-2 text-sm text-text-body has-checked:border-text-body has-checked:bg-raised has-focus-visible:outline-2 has-focus-visible:outline-accent";

/**
 * One dialog for every way an agent gets into the vaults (UX package spec §8): the kind as three cards, a name, the
 * right per vault as a matrix, the lifetime, and for a key whether it may fetch from the web. Opened for a `vault`
 * (Agent access…), it is titled for the agent and that vault is pinned at Write; from an Access tab, it is titled by
 * the kind chosen. What it makes goes to `onCreated`, whose result step shows the secret once.
 */
export default function NewAccessDialog({
  kind: initial,
  vault,
  onClose,
  onCreated,
}: {
  kind: AccessKind;
  vault?: string;
  onClose(): void;
  onCreated(created: Created): void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const queryClient = useQueryClient();
  const dialog = useDialog<HTMLFormElement>(onClose);
  const vaults = useVaults();
  const [kind, setKind] = useState(initial);
  const [name, setName] = useState("");
  const [chosen, setChosen] = useChosenRights(vaults, { agent: kind !== "share", pinned: vault });
  const [publish, setPublish] = useState<string[]>([]);
  // One that expires by itself is the safer default: a forgotten one stops working on its own.
  const [expiresInDays, setExpiresInDays] = useState(90);
  // Off by default (named sources and curl design §3.4); offered only where the server fetches.
  const curl = useCurlEnabled();
  const [mayFetch, setMayFetch] = useState(false);

  const granted = grant(chosen);
  const ready = name.trim() !== "" && Object.keys(granted).length > 0;

  const create = useMutation({
    mutationFn: async (): Promise<Created> => {
      const expiry = expiresInDays ? { expiresInDays } : {};
      switch (kind) {
        case "app":
          return { kind, connection: await call(api.POST("/api/connections", { body: { name, vaults: granted, ...publishing(publish), ...expiry } })) };
        case "key": {
          const created = await call(
            api.POST("/api/keys", { body: { name, vaults: granted, ...publishing(publish), ...expiry, ...(curl && mayFetch ? { mayFetch: true } : {}) } }),
          );
          return { kind, name: created.apiKey.name, key: created.key };
        }
        case "share": {
          // A share never publishes (WebDAV design §3.2).
          const created = await call(api.POST("/api/dav-shares", { body: { label: name, vaults: granted, ...expiry } }));
          return { kind, share: created.share, password: created.password };
        }
      }
    },
    // The result carries the key or the password: it goes to the result step's state, not the client-wide mutation cache.
    gcTime: 0,
    onSuccess: (created) => {
      void queryClient.invalidateQueries({ queryKey: [{ app: "connections", key: "keys", share: "dav-shares" }[created.kind]] });
      onCreated(created);
    },
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (ready) create.mutate();
  };

  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/55 sm:items-center">
      <form
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        onSubmit={submit}
        className="k-sheet flex max-h-dvh w-full max-w-lg flex-col gap-4 overflow-y-auto rounded-t-[16px] border border-line bg-surface p-4 pb-[max(20px,env(safe-area-inset-bottom))] sm:rounded-[16px]"
      >
        <h2 id={`${id}-title`} className="text-[1.375rem] font-bold text-text">
          {vault !== undefined ? t("routes.newAccess.forVault") : t(`routes.newAccess.${kind}.title`)}
        </h2>

        <div role="radiogroup" aria-labelledby={`${id}-kind`} className="flex flex-col gap-1.5">
          <p id={`${id}-kind`} className={labelClass}>
            {t("routes.newAccess.how")}
          </p>
          <div className="flex flex-wrap gap-2">
            {kinds.map((k) => (
              <label key={k} className={cardClass}>
                <input
                  type="radio"
                  name={`${id}-kind`}
                  value={k}
                  checked={kind === k}
                  onChange={() => {
                    setKind(k);
                    // A refusal was about the kind before.
                    create.reset();
                  }}
                  className="sr-only"
                />
                <strong className="font-medium text-text">{t(`routes.newAccess.${k}.label`)}</strong>
                <span className="text-[0.8125rem] text-muted">{t(`routes.newAccess.${k}.text`)}</span>
              </label>
            ))}
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-name`} className={labelClass}>
            {t("routes.newAccess.name")}
          </label>
          <input
            id={`${id}-name`}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={t(`routes.newAccess.${kind}.placeholder`)}
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            required
            data-autofocus
            className={inputClass}
          />
          {/* Only the instructions after creating depend on the app; nothing is filled in here. */}
          {kind === "app" && (
            <p className="flex flex-wrap items-center gap-2 text-sm text-muted">
              {t("routes.newAccess.instructionsFor")}
              {/* i18n-ignore: a product name */}
              <span className="inline-flex min-h-8 items-center rounded-full border border-line px-3 text-text">Claude</span>
            </p>
          )}
        </div>

        <VaultMatrix
          vaults={vaults}
          chosen={chosen}
          onChange={setChosen}
          pinned={vault}
          agent={kind !== "share"}
          {...(kind !== "share" ? { publish, onPublishChange: setPublish } : {})}
        />

        <ExpiryPicker value={expiresInDays} onChange={setExpiresInDays}>
          {t("routes.newAccess.expiryHint")}
        </ExpiryPicker>

        {kind === "key" && curl && <FetchSwitch checked={mayFetch} onChange={setMayFetch} />}

        {/* A drive is for a file manager; what an agent reads leaves Kumbu² by itself, and nothing here sees where to (ADR 0228). */}
        {kind !== "share" && <p className="text-sm text-text-body">{t("outside.agents")}</p>}

        {create.isError && <FormError>{errorText(create.error)}</FormError>}
        <div className="flex gap-2">
          <button type="button" onClick={onClose} className={secondaryButtonClass}>
            {t("common.cancel")}
          </button>
          <button type="submit" disabled={create.isPending || !ready} className={createClass}>
            {t(`routes.newAccess.${kind}.button`)}
          </button>
        </div>
      </form>
    </div>
  );
}
