// SPDX-License-Identifier: AGPL-3.0-or-later
import { useQuery } from "@tanstack/react-query";
import { CircleCheck, TriangleAlert } from "lucide-react";
import { useId, type ReactNode } from "react";
import { Trans, useTranslation } from "react-i18next";
import { api, call } from "../../api/client";
import { errorText } from "../../api/error-text";
import { storageText } from "../../api/storage";
import { FormError } from "../../components/form";
import { Section } from "../settings/Section";
import { useIsAdmin } from "./AdminOnly";

/** Where the README says how to set `Kumbu:Deletions:Path`. */
const deletionsHelp = "https://github.com/SCAI-NGO/kumbukumbu#privacy-requests";

/** Where the README says how the keys move to ML-KEM, and what stays of the backups from before. */
const postQuantumHelp = "https://github.com/SCAI-NGO/kumbukumbu#post-quantum-key-wrapping";

/**
 * Admin › Server (UX package spec §11.10): one row per health check, and what `.env` configures for the other tabs,
 * read-only with where it is set. Editable values come with the SaaS work, as rows of the same kind.
 */
export default function Server() {
  const { t } = useTranslation();
  const isAdmin = useIsAdmin() === true;
  const server = useQuery({ queryKey: ["admin", "server"], queryFn: () => call(api.GET("/api/admin/server")), enabled: isAdmin });
  if (server.isError) return <FormError>{errorText(server.error)}</FormError>;
  if (!server.data) return null;
  const { deletionsListed, defaultQuota, privacyContact } = server.data;
  const p256 = Number(server.data.keySlotsP256);
  const total = p256 + Number(server.data.keySlotsHybrid);
  return (
    <>
      <Section title={t("admin.server.health")}>
        <Check title={t("admin.server.deletions")} ok={deletionsListed} fix={deletionsHelp}>
          {deletionsListed ? (
            t("admin.server.deletionsOk")
          ) : (
            <Trans i18nKey="admin.server.deletionsMissing" components={{ code: <code className="font-mono text-[0.8125rem]" /> }} />
          )}
        </Check>
        <Check title={t("admin.server.postQuantum")} ok={p256 === 0} fix={postQuantumHelp} fixLabel={t("admin.server.learnMore")}>
          {p256 === 0 ? t("admin.server.postQuantumOk") : t("admin.server.postQuantumPending", { pending: p256, total })}
        </Check>
      </Section>
      <Section title={t("admin.server.config")}>
        <Setting title={t("admin.server.quota")} variable="KUMBU_QUOTA_DEFAULT" value={defaultQuota == null ? t("admin.server.noLimit") : storageText(Number(defaultQuota))} />
        <Setting title={t("admin.server.privacy")} variable="KUMBU_PRIVACY_CONTACT" value={privacyContact ?? t("admin.server.privacyMissing")} />
      </Section>
    </>
  );
}

/** A health check: a green tick, or a yellow warning with the way to fix it (or, for one that fixes itself, to learn more). */
function Check({ title, ok, fix, fixLabel, children }: { title: string; ok: boolean; fix: string; fixLabel?: string; children: ReactNode }) {
  const { t } = useTranslation();
  const id = useId();
  const Icon = ok ? CircleCheck : TriangleAlert;
  return (
    <div role="group" aria-labelledby={id} className="flex flex-wrap items-start gap-3">
      <Icon size={20} role="img" aria-label={ok ? t("admin.server.ok") : t("admin.server.attention")} className={`mt-0.5 flex-none ${ok ? "text-success" : "text-warning"}`} />
      <div className="min-w-0 flex-1 basis-64">
        <h3 id={id} className="font-medium text-text">
          {title}
        </h3>
        <p className="text-[0.875rem] text-text-body">{children}</p>
      </div>
      {!ok && (
        <a href={fix} target="_blank" rel="noreferrer" className="self-center text-[0.875rem] text-accent-text underline underline-offset-[3px]">
          {fixLabel ?? t("admin.server.howToFix")}
        </a>
      )}
    </div>
  );
}

/** A configured value, read-only, with the variable that sets it. */
function Setting({ title, variable, value }: { title: string; variable: string; value: string }) {
  const id = useId();
  return (
    <div role="group" aria-labelledby={id} className="flex min-w-0 flex-col">
      <h3 id={id} className="font-medium text-text">
        {title}
      </h3>
      <p className="text-[0.875rem] break-words text-text-body">
        <span>{value}</span>
        <span className="text-muted">
          {" · "}
          <Trans i18nKey="admin.server.setIn" values={{ variable }} components={{ code: <code className="font-mono text-[0.8125rem]" /> }} />
        </span>
      </p>
    </div>
  );
}
