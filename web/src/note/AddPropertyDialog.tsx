// SPDX-License-Identifier: AGPL-3.0-or-later
import type { TFunction } from "i18next";
import { useId, useState, type ReactNode } from "react";
import { Trans, useTranslation } from "react-i18next";
import { errorText } from "../api/error-text";
import FormDialog from "../board/FormDialog";
import { inputClass, labelClass } from "../components/form";

/**
 * Why a property wasn't added: a name that isn't a plain key or is there already, properties at the top that can't
 * be read, a value that wouldn't read back as typed, or a sentence after which it may be tried again (a conflict, a
 * failure).
 */
export type AddRefusal = "name" | "exists" | "frontmatter" | "value";
export type AddSaid = { refused: AddRefusal } | { text: string };

/** A refusal shown in the dialog, which stays open. */
class NotAdded extends Error {
  constructor(readonly said: ReactNode) {
    super("not added");
  }
}

const sentenceOf = (said: AddSaid, name: string, t: TFunction): ReactNode => {
  if ("text" in said) return said.text;
  switch (said.refused) {
    case "name":
      return t("note.addProperty.badName");
    case "exists":
      return <Trans i18nKey="note.addProperty.exists" values={{ key: name }} components={{ code: <code className="rounded-[4px] bg-surface px-[0.3125rem] py-px font-mono text-[0.85em]" /> }} />;
    case "frontmatter":
      return t("note.addProperty.unreadable");
    case "value":
      return t("note.addProperty.badValue");
  }
};

/**
 * Add property (spec §2.2): a name and a value, written by `onAdd` as the properties' last line, which answers why
 * it wasn't, or null once it was; the dialog then closes. The value is text, quoted where YAML would read it otherwise.
 */
/** `name`: a property asked for (an embedded query's, E3): it is filled in, and the value takes the focus. */
export default function AddPropertyDialog({ name: asked = "", onAdd, onClose }: { name?: string; onAdd(name: string, value: string): Promise<AddSaid | null>; onClose(): void }) {
  const { t } = useTranslation();
  const id = useId();
  const [name, setName] = useState(asked);
  const [value, setValue] = useState("");
  return (
    <FormDialog
      title={t("note.addProperty.title")}
      submitLabel={t("common.add")}
      ready={name.trim() !== ""}
      onCancel={onClose}
      errorTextOf={(err) => (err instanceof NotAdded ? err.said : errorText(err))}
      onSubmit={async () => {
        const said = await onAdd(name.trim(), value);
        if (said) throw new NotAdded(sentenceOf(said, name.trim(), t));
        onClose();
      }}
    >
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-name`} className={labelClass}>
          {t("note.addProperty.name")}
        </label>
        <input
          id={`${id}-name`}
          data-autofocus={asked === "" || undefined}
          value={name}
          onChange={(e) => setName(e.target.value)}
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          className={`${inputClass} font-mono`}
        />
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-value`} className={labelClass}>
          {t("note.addProperty.value")}
        </label>
        <input id={`${id}-value`} data-autofocus={asked !== "" || undefined} value={value} onChange={(e) => setValue(e.target.value)} autoComplete="off" className={inputClass} />
      </div>
    </FormDialog>
  );
}
