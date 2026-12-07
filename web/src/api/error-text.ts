// SPDX-License-Identifier: AGPL-3.0-or-later
// Adapted from chatsundere (packages/ui-shared/src/login/login-error-copy.ts)
import { i18n } from "../i18n/i18n";
import { HttpError } from "./client";
import { quotaSentence } from "./storage";

/**
 * The sentence to show for a failed call. The API's refusals already carry a sentence meant for the user, so
 * only faults, a lost connection and anything unexpected get one of their own.
 */
export function errorText(err: unknown): string {
  if (err instanceof HttpError) {
    // The password dialog was cancelled: the server's sentence names an API call, which is no use to a person.
    if (err.status === 401 && err.type === "password-required") return i18n.t("api.error.passwordRequired");
    if (isVaultBusy(err)) return err.message;
    // Out of space: the owner (her refusal carries the code) is told her limit and what to do; a member the sentence alone.
    if (err.status === 507 && err.code === "quota") return quotaSentence();
    if (err.status === 507 && err.message) return err.message;
    // A fault of Kumbu² itself: it answered, so it isn't unreachable; its code is the number its log names the fault by.
    if (err.status === 500) return err.code ? i18n.t("api.error.fault", { fault: err.code }) : i18n.t("api.error.server");
    if (err.status >= 500) return i18n.t("api.error.unreachable");
    if (err.message) return err.message;
  }
  // fetch rejects with a TypeError when the network or the server is gone.
  if (err instanceof TypeError) return i18n.t("api.error.unreachable");
  return i18n.t("api.error.unexpected");
}

/** A 404: what was asked for isn't there, or isn't the caller's to know of. */
export const isNotFound = (err: unknown): boolean => err instanceof HttpError && err.status === 404;

/** A 503 with a sentence of the API's own (a proxy's 503 has none): a vault being re-encrypted, or the server busy with
 * calls that cost seconds of CPU. Over in seconds. */
export function isVaultBusy(err: unknown): boolean {
  return err instanceof HttpError && err.status === 503 && !!err.message;
}
