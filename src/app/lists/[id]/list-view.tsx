"use client";

import {
  useActionState,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { useFormStatus } from "react-dom";

import rows from "@/app/contacts/page.module.css";
import own from "@/app/lists/lists.module.css";
import styles from "@/app/sign-in/sign-in-form.module.css";
import { sent, usePendingAdds, type Failed } from "@/components/pending-adds";
import { useMessages } from "@/i18n/client";
import { mayFocus } from "@/lib/focus";
import { listAction } from "@/lists/actions";
import {
  asUuid,
  CODE_POINTS_PER_CHARACTER,
  emptyItem,
  MAX_LIST_NAME_LENGTH,
  type ItemValues,
} from "@/lists/item";
import type { ListState } from "@/lists/state";
import { caught } from "@/sending/caught";

import { DetailFields, fieldOf, NameField } from "./item-fields";

export type Row = {
  id: string;
  name: string;
  note: string | null;
  amount: string | null;
  values: ItemValues;
};

/** What a household list has on top of one's own. */
type Household = {
  id: string;
  /** Shown for an item instead of its text: the buttons to mark it. */
  head: (item: Row) => ReactNode;
  /** Above the items. */
  progress: ReactNode;
  /** Below the items. */
  after: ReactNode;
};

type Form = {
  listId: string;
  /** Sent with every form of a household list. */
  scope: { household?: string };
  action: (formData: FormData) => void;
  pending: boolean;
};

/**
 * The latest answer that belongs to one form, so that using another part of the
 * page leaves what is being typed there.
 */
function useOwnAnswer(state: ListState, mine: boolean) {
  // A row can appear after an answer that was not for it, such as a new item.
  const [answer, setAnswer] = useState<ListState>(() =>
    mine || !state.intent ? state : { id: 0, values: emptyItem, key: state.key },
  );
  if (mine && state.id !== answer.id) setAnswer(state);
  return answer;
}

/** Moves the focus to the field to correct. */
const focusField = (form: HTMLFormElement | null, error: ListState["error"]) => {
  if (!mayFocus(form)) return;
  const field = form?.elements.namedItem(fieldOf(error) ?? "name");
  if (!(field instanceof HTMLElement)) return;
  field.closest("details")?.setAttribute("open", "");
  field.focus();
};

const hidden = (fields: Record<string, string>) =>
  Object.entries(fields).map(([name, value]) => (
    <input key={name} type="hidden" name={name} value={value} />
  ));

// On a household list, a call that fails must not replace the page, with what
// is typed there.
const sharedListAction = caught<ListState>(listAction, (formData, error) => ({
  id: Date.now(),
  intent: sent(formData, "intent") as ListState["intent"],
  itemId: sent(formData, "itemId"),
  values: {
    name: sent(formData, "name"),
    quantity: sent(formData, "quantity"),
    unit: sent(formData, "unit"),
    note: sent(formData, "note"),
  },
  key: sent(formData, "key") || randomKey(),
  error,
}));

// Not crypto.randomUUID, which only exists on HTTPS and localhost.
const randomKey = () =>
  asUuid(
    Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
      byte.toString(16).padStart(2, "0"),
    ).join(""),
  );

const ITEM_FIELDS = ["name", "quantity", "unit", "note"] as const;

const control = (form: HTMLFormElement, name: string) =>
  form.elements.namedItem(name) as HTMLInputElement | HTMLSelectElement;

/** What the page says after the latest change. */
type Said = { id: number; done?: ListState["done"] };

/**
 * With JavaScript the form is cleared as soon as it is sent, so that the next
 * item can be typed, and every answer is handled by itself. Next runs the
 * actions one at a time, in the order they were sent. Going to another page
 * does not wait for the one in flight, and lets the next one start before it has
 * finished, so those two can then be done in either order.
 */
function AddItem({
  listId,
  scope,
  listName,
  action,
  state,
  onSend,
  onAnswer,
}: Readonly<
  Pick<Form, "listId" | "scope" | "action"> & {
    listName: string;
    state: ListState;
    onSend: () => void;
    onAnswer: (said: Said) => void;
  }
>) {
  const texts = useMessages().lists;
  // From a form sent without JavaScript, or before it had loaded.
  const answer = useOwnAnswer(state, state.intent === "add");
  const [latest, setLatest] = useState<{ id: number; error?: ListState["error"] }>();
  const { id: answerId, error } = latest ?? answer;
  const adds = usePendingAdds();
  const { show, leave, rename } = adds;
  const failed = adds.failed.filter((item) => item.listId === listId && !item.inForm);
  const form = useRef<HTMLFormElement>(null);
  const more = useRef<HTMLDetailsElement>(null);
  const usedMore = useRef(false);
  // Empty after success. React resets the form after its action, to this.
  const values = answer.error ? answer.values : emptyItem;
  const { quantity, unit, note } = answer.values;

  useEffect(() => {
    const shown = latest ?? answer;
    if (shown.id) focusField(form.current, shown.error);
  }, [latest, answer]);

  // Before painting, so that the notice for other pages never shows here.
  useLayoutEffect(() => {
    show(listId);
    return () => leave(listId);
  }, [listId, show, leave]);
  useEffect(() => rename(listId, listName), [listId, listName, rename]);

  const isEmpty = (node: HTMLFormElement) =>
    ITEM_FIELDS.every((name) => !control(node, name).value);

  /** Puts an item that was not added back into the form. */
  const restore = (node: HTMLFormElement, item: Failed) => {
    for (const name of ITEM_FIELDS) control(node, name).value = sent(item.data, name);
    if (ITEM_FIELDS.slice(1).some((name) => sent(item.data, name))) more.current!.open = true;
    setLatest({ id: item.id, error: item.error });
    adds.hold(item.key);
  };

  const send = async (data: FormData) => {
    onSend();
    const result = await adds.send(listName, data);
    if (!result) return;
    onAnswer(result);
    const { id, error } = result;
    // Null if the user has left the page: the item is then only listed.
    const node = form.current;
    if (error && node && isEmpty(node)) {
      restore(node, { id, error, data, key: sent(data, "key"), listId, listName });
    }
  };

  // Decided on sending, never on showing the page: Back and Forward bring a page
  // back as it was, and two different items must not share a key. Only the very
  // item that was put back into the form keeps its own.
  const keyFor = (data: FormData) => {
    const isSame = (value: (name: (typeof ITEM_FIELDS)[number]) => string) =>
      ITEM_FIELDS.every((name) => sent(data, name) === value(name));
    const held = adds.failed.find(
      (item) => item.listId === listId && item.inForm && isSame((name) => sent(item.data, name)),
    );
    if (held) return held.key;
    // Put back by the page itself, when it was sent before JavaScript had loaded.
    if (!latest && answer.error && isSame((name) => answer.values[name])) return answer.key;
    return randomKey();
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const node = event.currentTarget;
    const data = new FormData(node);
    data.set("key", keyFor(data));
    // What was in the form is what is sent now, changed or not.
    adds.forgetHeld(listId);
    // The extra fields stay open for people who use them.
    const uses = ITEM_FIELDS.slice(1).some((name) => sent(data, name));
    if (uses || usedMore.current) more.current!.open = uses;
    usedMore.current = uses;
    for (const name of ITEM_FIELDS) control(node, name).value = "";
    control(node, "name").focus();
    setLatest({ id: 0 });
    send(data);
  };

  const dismiss = (item: Failed) => {
    adds.dismiss(item.key);
    control(form.current!, "name").focus();
  };

  const retry = (item: Failed) => {
    const node = form.current!;
    control(node, "name").focus();
    // Something to correct goes back into the form, if there is room.
    if (fieldOf(item.error) && isEmpty(node)) restore(node, item);
    else send(item.data);
  };

  return (
    <form
      ref={form}
      action={action}
      onSubmit={submit}
      onInput={(event) => {
        if (isEmpty(event.currentTarget)) adds.forgetHeld(listId);
      }}
      className={`${styles.form} ${rows.section}`}
    >
      {/* The key is for sending without JavaScript: see keyFor. */}
      {hidden({ intent: "add", listId, ...scope, key: answer.key })}
      <label htmlFor="add-name">{texts.itemName}</label>
      <div className={own.addRow}>
        <NameField
          id="add"
          values={values}
          error={error}
          // Without JavaScript the page is loaded again after adding.
          autoFocus={answer.done === "added"}
        />
        <button
          type="submit"
          className={styles.primary}
          // The second tap of a double tap would only find the form empty.
          onClick={(event) => {
            if (event.detail > 1) event.preventDefault();
          }}
        >
          {texts.add}
        </button>
      </div>
      {error && (
        <p id="add-error" className={styles.error} role="alert">
          <span key={answerId}>{texts.errors[error]}</span>
        </p>
      )}
      {/* Stays open for people who use these fields. */}
      <details
        ref={more}
        className={own.more}
        open={Boolean(quantity || unit || note) || undefined}
      >
        <summary>{texts.more}</summary>
        <div className={own.fields}>
          <DetailFields id="add" values={values} error={error} version={answer.id} />
        </div>
      </details>
      {failed.map((item) => {
        const id = `failed-${item.key}`;
        return (
          <div key={id} className={rows.row}>
            <p id={id} role="alert">
              <bdi className={rows.name}>{sent(item.data, "name")}</bdi>
              <br />
              <span className={styles.error}>{texts.errors[item.error]}</span>
            </p>
            <div className={rows.actions}>
              <button
                type="button"
                className={styles.secondary}
                aria-describedby={id}
                // A second tap would hit the item that moved up.
                onClick={(event) => {
                  if (event.detail <= 1) retry(item);
                }}
              >
                {texts.retry}
              </button>
              <button
                type="button"
                className={styles.secondary}
                aria-describedby={id}
                onClick={(event) => {
                  if (event.detail <= 1) dismiss(item);
                }}
              >
                {texts.dismiss}
              </button>
            </div>
          </div>
        );
      })}
    </form>
  );
}

/** The fields of an edit form, read-only while it is being sent. */
function EditFields({
  id,
  values,
  error,
  version,
}: Readonly<{
  id: string;
  values: ItemValues;
  error: ListState["error"];
  version: number;
}>) {
  const texts = useMessages().lists;
  // Read-only, not disabled: what is typed meanwhile would be lost by the reset.
  const { pending } = useFormStatus();

  return (
    <>
      <label htmlFor={`${id}-name`}>{texts.itemName}</label>
      <NameField id={id} values={values} error={error} readOnly={pending} />
      <DetailFields id={id} values={values} error={error} version={version} readOnly={pending} />
    </>
  );
}

function RenameInput({ value, error }: Readonly<{ value: string; error: ListState["error"] }>) {
  const { pending } = useFormStatus();

  return (
    <input
      id="rename"
      name="name"
      type="text"
      dir="auto"
      autoComplete="off"
      maxLength={MAX_LIST_NAME_LENGTH * CODE_POINTS_PER_CHARACTER}
      className={styles.field}
      defaultValue={value}
      readOnly={pending}
      required
      aria-invalid={
        error === "listNameRequired" ||
        error === "listNameTooLong" ||
        error === "nameInvalid" ||
        undefined
      }
      aria-describedby={error ? "rename-error" : undefined}
    />
  );
}

function ItemRow({
  listId,
  scope,
  action,
  pending,
  state,
  item,
  onRemove,
  shared,
}: Readonly<
  Form & {
    state: ListState;
    item: Row;
    onRemove: (form: HTMLFormElement) => void;
    shared?: {
      head: Household["head"];
      /** Removed by someone else while its edit form was open. */
      removed: boolean;
      onEditing: (open: boolean) => void;
    };
  }
>) {
  const texts = useMessages().lists;
  const answer = useOwnAnswer(state, state.intent === "edit" && state.itemId === item.id);
  // The number of the last saved edit: a new one closes the form.
  const [saved, setSaved] = useState(0);
  // On a household list the open form keeps the values it was opened with, so
  // that a change by someone else does not disturb it: the last edit wins.
  const [opened, setOpened] = useState<ItemValues>();
  if (answer.done && answer.id !== saved) {
    setSaved(answer.id);
    setOpened(undefined);
  }
  const form = useRef<HTMLFormElement>(null);
  const summary = useRef<HTMLElement>(null);
  const id = `item-${item.id}`;
  const values = answer.error ? answer.values : (opened ?? item.values);

  useEffect(() => {
    if (!answer.id) return;
    if (!answer.done) focusField(form.current, answer.error);
    else if (mayFocus(form.current)) summary.current?.focus();
  }, [answer]);

  return (
    <li className={shared && !shared.removed ? `${rows.row} ${rows.tight}` : rows.row}>
      {!shared ? (
        <div id={id}>
          <p className={rows.name}>
            <bdi>{item.name}</bdi>
          </p>
          {item.amount && <p>{item.amount}</p>}
          {item.note && (
            <p className={`${styles.hint} ${own.wrap}`} dir="auto">
              {item.note}
            </p>
          )}
        </div>
      ) : (
        <>
          <span id={id} hidden>
            {item.name}
          </span>
          {shared.removed ? (
            <div>
              <p className={rows.name}>
                <bdi>{item.name}</bdi>
              </p>
              <p role="alert" className={styles.error}>
                {texts.errors.itemGone}
              </p>
            </div>
          ) : (
            shared.head(item)
          )}
        </>
      )}
      <div className={rows.actions}>
        <details
          key={saved}
          className={rows.confirm}
          open={Boolean(answer.error) || undefined}
          onToggle={
            shared &&
            ((event) => {
              const { open } = event.currentTarget;
              setOpened((now) => (open ? (now ?? item.values) : undefined));
              shared.onEditing(open);
            })
          }
        >
          <summary
            ref={summary}
            id={`edit-${item.id}`}
            className={styles.secondary}
            aria-describedby={id}
          >
            {texts.edit}
          </summary>
          <form ref={form} action={action} className={`${styles.form} ${rows.question}`}>
            {hidden({ intent: "edit", listId, ...scope, itemId: item.id })}
            <div className={own.fields}>
              <EditFields id={id} values={values} error={answer.error} version={answer.id} />
              {answer.error && (
                <p id={`${id}-error`} className={styles.error} role="alert">
                  <span key={answer.id}>{texts.errors[answer.error]}</span>
                </p>
              )}
              <button type="submit" className={styles.primary} disabled={pending}>
                {texts.save}
              </button>
            </div>
          </form>
        </details>
        {!shared?.removed && (
          <form action={action} onSubmit={(event) => onRemove(event.currentTarget)}>
            {hidden({ intent: "remove", listId, ...scope, itemId: item.id })}
            <button
              type="submit"
              className={`${styles.secondary} ${rows.danger}`}
              disabled={pending}
              aria-describedby={id}
            >
              {texts.remove}
            </button>
          </form>
        )}
      </div>
    </li>
  );
}

function ListSettings({
  listId,
  scope,
  action,
  pending,
  state,
  name,
}: Readonly<Form & { state: ListState; name: string }>) {
  const messages = useMessages();
  const texts = messages.lists;
  const renamed = useOwnAnswer(state, state.intent === "rename");
  const deleted = useOwnAnswer(state, state.intent === "deleteList");
  // The number of the last successful rename: a new one closes the form.
  const [saved, setSaved] = useState(0);
  if (renamed.done && renamed.id !== saved) setSaved(renamed.id);
  const form = useRef<HTMLFormElement>(null);
  const summary = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!renamed.id) return;
    if (!renamed.done) focusField(form.current, undefined);
    else if (mayFocus(form.current)) summary.current?.focus();
  }, [renamed]);

  return (
    <div className={rows.actions}>
      <details key={saved} className={rows.confirm} open={Boolean(renamed.error) || undefined}>
        <summary ref={summary} className={styles.secondary}>
          {texts.rename}
        </summary>
        <form ref={form} action={action} className={`${styles.form} ${rows.question}`}>
          {hidden({ intent: "rename", listId, ...scope })}
          <div className={own.fields}>
            <label htmlFor="rename">{texts.renameLabel}</label>
            <RenameInput
              value={renamed.error ? renamed.values.name : name}
              error={renamed.error}
            />
            {renamed.error && (
              <p id="rename-error" className={styles.error} role="alert">
                <span key={renamed.id}>{texts.errors[renamed.error]}</span>
              </p>
            )}
            <button type="submit" className={styles.primary} disabled={pending}>
              {texts.saveName}
            </button>
          </div>
        </form>
      </details>
      <details className={rows.confirm} open={Boolean(deleted.error) || undefined}>
        <summary className={`${styles.secondary} ${rows.danger}`}>{texts.delete}</summary>
        <div className={rows.question}>
          <p>{scope.household ? messages.household.deleteListQuestion : texts.deleteQuestion}</p>
          {deleted.error && (
            <p className={styles.error} role="alert">
              <span key={deleted.id}>{texts.errors[deleted.error]}</span>
            </p>
          )}
          <form action={action}>
            {hidden({ intent: "deleteList", listId, ...scope })}
            <button
              type="submit"
              className={`${styles.secondary} ${rows.danger}`}
              disabled={pending}
            >
              {texts.deleteConfirm}
            </button>
          </form>
        </div>
      </details>
    </div>
  );
}

export function ListView({
  listId,
  name,
  newKey,
  items,
  household,
}: Readonly<{
  listId: string;
  name: string;
  newKey: string;
  items: Row[];
  household?: Household;
}>) {
  const texts = useMessages().lists;
  const [state, action, pending] = useActionState(household ? sharedListAction : listAction, {
    id: 0,
    values: emptyItem,
    key: newKey,
  } satisfies ListState);
  const scope = household ? { household: household.id } : {};
  const form = { listId, scope, action, pending, state };

  // Items of a household list whose edit form is open, kept in their place if
  // someone else removes them: what is typed there is not lost without a word.
  const [editing, setEditing] = useState<Record<string, { item: Row; index: number }>>({});
  const setOpen = (item: Row, index: number, open: boolean) =>
    setEditing((now) => {
      const next = { ...now };
      if (open) next[item.id] = { item, index };
      else delete next[item.id];
      return next;
    });
  const listed = [...items];
  for (const { item, index } of Object.values(editing).sort((a, b) => a.index - b.index)) {
    if (!items.some((other) => other.id === item.id)) listed.splice(index, 0, item);
  }

  // The latest answer, unless an item has been added since.
  const [said, setSaid] = useState<Said>(state);
  const [seen, setSeen] = useState(state.id);
  if (state.id !== seen) {
    setSeen(state.id);
    setSaid(state);
    // Saved, or gone for good: nothing is left to keep it for.
    const { intent, itemId, done, error } = state;
    if ((intent === "edit" || intent === "remove") && itemId && (done || error === "itemGone")) {
      setEditing((now) => {
        const next = { ...now };
        delete next[itemId];
        return next;
      });
    }
  }

  // Errors that no form can show: a removal, or a row that is gone.
  const failure =
    state.intent === "remove" || state.error === "itemGone" ? state.error : undefined;
  const error = said === state ? failure : undefined;
  const message = useRef<HTMLParagraphElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  // The remove form that was sent, and where the focus goes when its row is gone.
  const removal = useRef<HTMLFormElement>(null);
  const neighbour = useRef<string>(undefined);

  useEffect(() => {
    if (!mayFocus(removal.current)) return;
    if (message.current) message.current.focus();
    else if (state.done === "removed") {
      const next = document.getElementById(`edit-${neighbour.current}`);
      (next ?? heading.current)?.focus();
    }
  }, [state]);

  return (
    <>
      <AddItem
        {...form}
        listName={name}
        onSend={() => setSaid({ id: 0 })}
        onAnswer={({ id, done }) => setSaid({ id, done })}
      />

      <section className={rows.section}>
        <h2 ref={heading} tabIndex={-1}>
          {texts.items}
        </h2>
        <p role="status" className={`${rows.done} ${own.status}`}>
          {/* A new one for every answer, so that the same words are announced again. */}
          {said.done && <span key={said.id}>{texts.done[said.done]}</span>}
        </p>
        {error && (
          <p key={state.id} ref={message} tabIndex={-1} role="alert" className={styles.error}>
            {texts.errors[error]}
          </p>
        )}
        {household?.progress}
        {listed.length === 0 ? (
          <p className={styles.hint}>{texts.noItems}</p>
        ) : (
          <ul className={rows.list}>
            {listed.map((item, index) => (
              <ItemRow
                key={item.id}
                {...form}
                item={item}
                shared={
                  household && {
                    head: household.head,
                    removed: !items.some((other) => other.id === item.id),
                    onEditing: (open) => setOpen(item, index, open),
                  }
                }
                onRemove={(sentForm) => {
                  removal.current = sentForm;
                  neighbour.current = (listed[index + 1] ?? listed[index - 1])?.id;
                }}
              />
            ))}
          </ul>
        )}
      </section>

      {household?.after}

      <ListSettings {...form} name={name} />
    </>
  );
}
