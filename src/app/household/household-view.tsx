"use client";

import { useActionState, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";

import rows from "@/app/contacts/page.module.css";
import own from "@/app/lists/lists.module.css";
import styles from "@/app/sign-in/sign-in-form.module.css";
import { householdAction } from "@/household/actions";
import type { HouseholdState } from "@/household/state";
import { useMessages } from "@/i18n/client";
import { mayFocus } from "@/lib/focus";
import { asUuid, CODE_POINTS_PER_CHARACTER, MAX_LIST_NAME_LENGTH } from "@/lists/item";
import { caught } from "@/sending/caught";

const press = caught<HouseholdState>(householdAction, (formData, error) => ({
  id: Date.now(),
  creating: formData.get("intent") === "create",
  name: String(formData.get("name") ?? ""),
  error,
}));

// Not crypto.randomUUID, which only exists on HTTPS and localhost.
const randomKey = () =>
  asUuid(
    Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
      byte.toString(16).padStart(2, "0"),
    ).join(""),
  );

type Household = {
  id: string;
  name: string;
  isOwner: boolean;
  members: { id: string; name: string; owner: boolean; me: boolean }[];
  invites: { id: string; name: string }[];
  contacts: { id: string; name: string; phone: string }[];
};

/** What leaving would do, as the open question said it. */
type Leaving = { last: boolean; heir?: string };

export function HouseholdView({
  household,
  invitations,
  newKey,
  empty,
  lists,
}: Readonly<{
  household: Household | null;
  invitations: { id: string; householdId: string; household: string; from: string }[];
  newKey: string;
  /** Shown without a household. */
  empty: ReactNode;
  lists: ReactNode;
}>) {
  const texts = useMessages().household;
  const [state, action, pending] = useActionState(press, {
    id: 0,
    name: "",
  } satisfies HouseholdState);
  const area = useRef<HTMLDivElement>(null);
  const message = useRef<HTMLParagraphElement>(null);
  const input = useRef<HTMLInputElement>(null);
  // One key per invited person, kept until an answer says what happened.
  const keys = useRef<Record<string, string>>({});
  const [opened, setOpened] = useState<Leaving>();

  // In a household by now, the form is gone: that there is one is said with the
  // other errors, and the rest of what the form said no longer matters.
  const createError = state.creating && !household ? state.error : undefined;
  const otherError =
    !state.creating || (household && state.error === "inHousehold") ? state.error : undefined;

  useEffect(() => {
    if (!state.id) return;
    if (state.done) keys.current = {};
    if (mayFocus(area.current)) (createError ? input.current : message.current)?.focus();
  }, [state, createError]);

  const button = (
    intent: string,
    id: string,
    label: string,
    className: string,
    describedBy?: string,
    fields?: Record<string, string>,
    onSubmit?: (event: FormEvent<HTMLFormElement>) => void,
  ) => (
    <form action={action} onSubmit={onSubmit}>
      <input type="hidden" name="intent" value={intent} />
      <input type="hidden" name="id" value={id} />
      {Object.entries(fields ?? {}).map(([name, value]) => (
        <input key={name} type="hidden" name={name} defaultValue={value} />
      ))}
      <button type="submit" className={className} disabled={pending} aria-describedby={describedBy}>
        {label}
      </button>
    </form>
  );

  // Made on sending, not on showing the page: see the form that sends lists.
  const setKey = (id: string) => (event: FormEvent<HTMLFormElement>) => {
    (event.currentTarget.elements.namedItem("key") as HTMLInputElement).value = keys.current[id] ??=
      randomKey();
  };

  const received = invitations.length > 0 && (
    <section className={rows.section}>
      <h2>{texts.invitations}</h2>
      <ul className={rows.list}>
        {invitations.map(({ id, householdId, household: name, from }) => (
          <li key={id} className={rows.row}>
            <div id={`row-${id}`}>
              <p className={rows.name}>
                <bdi>{name}</bdi>
              </p>
              <p className={own.wrap}>
                {texts.invitedBy} <bdi>{from}</bdi>
              </p>
            </div>
            {household && <p className={styles.hint}>{texts.leaveFirst}</p>}
            <div className={rows.actions}>
              {!household &&
                button("accept", id, texts.accept, styles.primary, `row-${id}`, {
                  household: householdId,
                })}
              {button("decline", id, texts.decline, styles.secondary, `row-${id}`)}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );

  const alerts = (
    <>
      {state.done && (
        <p key={state.id} ref={message} tabIndex={-1} role="status" className={rows.done}>
          {texts.done[state.done]}
        </p>
      )}
      {otherError && (
        <p key={state.id} ref={message} tabIndex={-1} role="alert" className={styles.error}>
          {texts.errors[otherError]}
        </p>
      )}
    </>
  );

  if (!household) {
    return (
      <div ref={area}>
        {alerts}
        {received}
        <div className={rows.section}>{empty}</div>
        <form action={action} className={`${styles.form} ${rows.section}`}>
          <input type="hidden" name="intent" value="create" />
          <input type="hidden" name="key" value={newKey} />
          <label htmlFor="household-name">{texts.nameLabel}</label>
          <input
            ref={input}
            id="household-name"
            name="name"
            type="text"
            dir="auto"
            autoComplete="off"
            // Only a guard: characters are counted by the server.
            maxLength={MAX_LIST_NAME_LENGTH * CODE_POINTS_PER_CHARACTER}
            className={styles.field}
            // React resets the form after its action, to this.
            defaultValue={state.name}
            required
            readOnly={pending}
            aria-invalid={createError?.startsWith("name") || undefined}
            aria-describedby={createError ? "household-name-error" : undefined}
          />
          {createError && (
            <p id="household-name-error" className={styles.error} role="alert">
              <span key={state.id}>{texts.errors[createError]}</span>
            </p>
          )}
          <button type="submit" className={styles.primary} disabled={pending}>
            {texts.create}
          </button>
        </form>
      </div>
    );
  }

  const now: Leaving = {
    last: household.members.length === 1,
    heir: household.isOwner ? household.members[1]?.name : undefined,
  };
  const leaving = opened ?? now;

  return (
    <div ref={area}>
      {alerts}
      {received}
      <section className={rows.section}>
        <h2 className={own.wrap}>
          <bdi>{household.name}</bdi>
        </h2>
        <h3>{texts.lists}</h3>
        {lists}
      </section>

      <section className={rows.section}>
        <h2>{texts.members}</h2>
        <ul className={rows.list}>
          {household.members.map(({ id, name, owner, me }) => (
            <li key={id} className={rows.row}>
              <div id={`row-${id}`}>
                <p className={rows.name}>
                  <bdi>{name}</bdi>
                </p>
                {(owner || me) && (
                  <p className={styles.hint}>
                    {[owner && texts.owner, me && texts.you].filter(Boolean).join(" · ")}
                  </p>
                )}
              </div>
              {household.isOwner && !me && (
                <div className={rows.actions}>
                  <details className={rows.confirm}>
                    <summary
                      className={`${styles.secondary} ${rows.danger}`}
                      aria-describedby={`row-${id}`}
                    >
                      {texts.remove}
                    </summary>
                    <div className={rows.question}>
                      <p>{texts.removeQuestion}</p>
                      {button(
                        "remove",
                        id,
                        texts.removeConfirm,
                        `${styles.secondary} ${rows.danger}`,
                        `row-${id}`,
                        { household: household.id },
                      )}
                    </div>
                  </details>
                </div>
              )}
            </li>
          ))}
        </ul>
      </section>

      {household.isOwner && (
        <>
          {household.invites.length > 0 && (
            <section className={rows.section}>
              <h2>{texts.waiting}</h2>
              <ul className={rows.list}>
                {household.invites.map(({ id, name }) => (
                  <li key={id} className={rows.row}>
                    <p id={`row-${id}`} className={rows.name}>
                      <bdi>{name}</bdi>
                    </p>
                    <div className={rows.actions}>
                      {button("cancel", id, texts.cancelInvite, styles.secondary, `row-${id}`)}
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <section className={rows.section}>
            <h2>{texts.invite}</h2>
            {household.contacts.length === 0 ? (
              <p className={styles.hint}>{texts.noContacts}</p>
            ) : (
              <ul className={rows.list}>
                {household.contacts.map(({ id, name, phone }) => (
                  <li key={id} className={rows.row}>
                    <div id={`row-${id}`}>
                      <p className={rows.name}>
                        <bdi>{name}</bdi>
                      </p>
                      <p className={styles.hint}>
                        <bdi dir="ltr">{phone}</bdi>
                      </p>
                    </div>
                    <div className={rows.actions}>
                      {button(
                        "invite",
                        id,
                        texts.inviteButton,
                        styles.secondary,
                        `row-${id}`,
                        { household: household.id, key: newKey },
                        setKey(id),
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}

      <div className={`${rows.section} ${rows.actions}`}>
        {/* A new one for every answer, so that the question closes. */}
        <details
          key={state.id}
          className={rows.confirm}
          onToggle={(event) => setOpened(event.currentTarget.open ? now : undefined)}
        >
          <summary className={`${styles.secondary} ${rows.danger}`}>{texts.leave}</summary>
          <div className={rows.question}>
            <p>
              {leaving.last ? (
                texts.leaveLastQuestion
              ) : leaving.heir === undefined ? (
                texts.leaveQuestion
              ) : (
                <>
                  {texts.leaveOwnerQuestion} <bdi>{leaving.heir}</bdi>
                </>
              )}
            </p>
            {button("leave", "", texts.leaveConfirm, `${styles.secondary} ${rows.danger}`, undefined, {
              household: household.id,
              last: leaving.last ? "1" : "",
            })}
          </div>
        </details>
      </div>
    </div>
  );
}
