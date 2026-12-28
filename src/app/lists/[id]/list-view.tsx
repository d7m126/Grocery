"use client";

import Link from "next/link";
import {
  useActionState,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type MouseEvent,
  type ReactNode,
} from "react";
import { useFormStatus } from "react-dom";

import rows from "@/app/contacts/page.module.css";
import own from "@/app/lists/lists.module.css";
import styles from "@/app/sign-in/sign-in-form.module.css";
import bar from "@/components/bottom-bar.module.css";
import big from "@/components/buttons.module.css";
import { ChevronIcon, MoreIcon, PencilIcon, SendIcon, TrashIcon } from "@/components/icons";
import { PageHeader } from "@/components/page-header";
import { sent, usePendingAdds, type Failed } from "@/components/pending-adds";
import { Sheet } from "@/components/sheet";
import sheetStyles from "@/components/sheet.module.css";
import { useMessages } from "@/i18n/client";
import { focusHeading, mayFocus } from "@/lib/focus";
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
};

/** What the sheet shows. */
type Opened = {
  kind: "menu" | "rename" | "delete" | "item";
  /** For "item": as it was when opened, so that changes meanwhile leave it. */
  item?: Row;
  /** What the fields start with; `name` is the list's for "rename". */
  values: ItemValues;
  /** The answer before it was opened, which is not about it. */
  since: number;
  /** The latest answer that `values` were taken from. */
  version: number;
  /** A new form for every opening. */
  opening: number;
};

/** Whether an answer is about what the sheet shows. */
const answers = (sheet: Opened, { id, intent, itemId }: ListState) => {
  if (id === sheet.since) return false;
  if (sheet.kind === "rename") return intent === "rename";
  if (sheet.kind === "delete") return intent === "deleteList";
  return (intent === "edit" || intent === "remove") && itemId === sheet.item?.id;
};

/** The sheet after an answer: on an error it keeps what was typed. */
const withAnswer = (sheet: Opened, state: ListState): Opened =>
  state.error && (state.intent === "edit" || state.intent === "rename") && answers(sheet, state)
    ? { ...sheet, values: state.values, version: state.id }
    : sheet;

/** The sheet asked for in the address, without JavaScript or before it loaded. */
function sheetFor(
  asked: string | undefined,
  items: Row[],
  name: string,
  state: ListState,
): Opened | null {
  if (!asked || (state.done && state.done !== "added")) return null;
  const kind = asked === "menu" || asked === "rename" || asked === "delete" ? asked : "item";
  const item = kind === "item" ? items.find((other) => other.id === asked) : undefined;
  if (kind === "item" && !item) return null;
  const values = item?.values ?? { ...emptyItem, name };
  return withAnswer({ kind, item, values, since: 0, version: 0, opening: 0 }, state);
}

/**
 * The latest answer that belongs to one form, so that using another part of the
 * page leaves what is being typed there.
 */
function useOwnAnswer(state: ListState, mine: boolean) {
  // The page may be shown again after an answer that was not for this form.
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
  field.focus();
};

const hidden = (fields: Record<string, string>) =>
  Object.entries(fields).map(([name, value]) => (
    <input key={name} type="hidden" name={name} value={value} />
  ));

// A call that fails must not replace the page, with what is typed there.
const listCall = caught<ListState>(listAction, (formData, error) => ({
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

const control = (form: HTMLFormElement) => form.elements.namedItem("name") as HTMLInputElement;

/** What the page says after the latest change. */
type Said = { id: number; done?: ListState["done"]; error?: ListState["error"] };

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
  tinted,
}: Readonly<
  Pick<Form, "listId" | "scope" | "action"> & {
    listName: string;
    state: ListState;
    onSend: () => void;
    onAnswer: (said: Said) => void;
    /** The "Add" button in a light colour, where another button is the main one. */
    tinted: boolean;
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
  // Empty after success. React resets the form after its action, to this.
  const values = answer.error ? answer.values : emptyItem;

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

  const isEmpty = (node: HTMLFormElement) => !control(node).value;

  /** Puts an item that was not added back into the form. */
  const restore = (node: HTMLFormElement, item: Failed) => {
    control(node).value = sent(item.data, "name");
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
  // back as it was, and two different items must not share a key. The first item
  // takes the one the form was rendered with, which a tap before the page was
  // interactive has sent too, so that the same item is added once. Later ones
  // get their own, except the very item that was put back into the form.
  const keyFor = (data: FormData) => {
    const held = adds.failed.find(
      (item) =>
        item.listId === listId &&
        item.inForm &&
        sent(data, "name") === sent(item.data, "name"),
    );
    if (held) return held.key;
    return adds.claimKey(answer.key) ? answer.key : randomKey();
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const node = event.currentTarget;
    const data = new FormData(node);
    data.set("key", keyFor(data));
    // What was in the form is what is sent now, changed or not.
    adds.forgetHeld(listId);
    control(node).value = "";
    control(node).focus({ preventScroll: true });
    setLatest({ id: 0 });
    send(data);
  };

  const dismiss = (item: Failed) => {
    adds.dismiss(item.key);
    control(form.current!).focus();
  };

  const retry = (item: Failed) => {
    const node = form.current!;
    control(node).focus();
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
      className={styles.form}
    >
      {/* The key is for sending without JavaScript, and see keyFor. */}
      {hidden({ intent: "add", listId, ...scope, key: answer.key })}
      {failed.length > 0 && (
        <div className={own.failed}>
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
        </div>
      )}
      {error && (
        <p id="add-error" className={styles.error} role="alert">
          <span key={answerId}>{texts.errors[error]}</span>
        </p>
      )}
      <div className={own.addRow}>
        <NameField
          id="add"
          values={values}
          error={error}
          aria-label={texts.addItem}
          placeholder={`${texts.addItem}…`}
          // Without JavaScript the page is loaded again after adding.
          autoFocus={answer.done === "added"}
        />
        <button
          type="submit"
          className={tinted ? `${styles.primary} ${own.tinted}` : styles.primary}
          // The second tap of a double tap would only find the form empty.
          onClick={(event) => {
            if (event.detail > 1) event.preventDefault();
          }}
        >
          {texts.add}
        </button>
      </div>
    </form>
  );
}

/**
 * For buttons that remove: the second tap of a double tap may land on one that
 * the first has just brought there.
 */
const ignoreSecondTap = (event: MouseEvent) => {
  if (event.detail > 1) event.preventDefault();
};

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

export function ListView({
  listId,
  name,
  newKey,
  items,
  asked,
  household,
}: Readonly<{
  listId: string;
  name: string;
  newKey: string;
  items: Row[];
  /** The sheet asked for in the address. */
  asked?: string;
  household?: Household;
}>) {
  const messages = useMessages();
  const texts = messages.lists;
  const [state, action, pending] = useActionState(listCall, {
    id: 0,
    values: emptyItem,
    key: newKey,
  } satisfies ListState);
  const scope: Record<string, string> = household ? { household: household.id } : {};
  const form = { listId, scope, action };

  // One sheet for everything: an item, or the options of the list. Without
  // JavaScript the buttons that open it load the page again with it in place.
  const [sheet, setSheet] = useState(() => sheetFor(asked, items, name, state));
  const openings = useRef(0);
  const opener = useRef<HTMLElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const fields = useRef<HTMLFormElement>(null);

  const show = (kind: Opened["kind"], item?: Row) => {
    openings.current += 1;
    setSheet({
      kind,
      item,
      values: item?.values ?? { ...emptyItem, name },
      since: state.id,
      version: 0,
      opening: openings.current,
    });
  };
  /** For a button that opens the sheet, or changes what it shows. */
  const press =
    (kind: Opened["kind"], item?: Row) => (event: MouseEvent<HTMLButtonElement>) => {
      event.preventDefault();
      // A button in the sheet goes with it; the focus returns to what opened it.
      if (!content.current?.contains(event.currentTarget)) opener.current = event.currentTarget;
      show(kind, item);
    };
  const opens = (value: string) => ({ type: "submit", form: "sheets", name: "sheet", value }) as const;

  const close = () => {
    setSheet(null);
    // What opened it may be gone, such as an item that someone else removed.
    if (!opener.current?.isConnected) focusHeading();
    if (window.location.search) window.history.replaceState(null, "", window.location.pathname);
  };

  // The latest answer, unless an item has been added since.
  const [said, setSaid] = useState<Said>(state);
  const [seen, setSeen] = useState(state.id);
  // The last error that the sheet has shown: not said again once it is closed.
  const [inSheet, setInSheet] = useState(() =>
    sheet && answers(sheet, state) ? state.id : undefined,
  );
  if (state.id !== seen) {
    setSeen(state.id);
    setSaid(state);
    if (sheet && answers(sheet, state)) setInSheet(state.id);
    if (state.done && state.done !== "added") setSheet(null);
    else if (sheet) setSheet(withAnswer(sheet, state));
  }
  const error = sheet && answers(sheet, state) ? state.error : undefined;
  // An answer with no sheet to show it, such as for an item that is gone
  // without JavaScript. Until an item has been added since.
  const failure =
    !sheet && said === state && inSheet !== state.id && state.intent !== "add"
      ? state.error
      : undefined;

  useEffect(() => {
    if (state.error) focusField(fields.current, state.error);
  }, [state]);

  // Where the focus goes when the removed item's button is gone. Before the
  // sheet has closed, which is when it is focused.
  const neighbour = useRef<string>(undefined);
  useLayoutEffect(() => {
    if (state.done !== "removed") return;
    const next = document.getElementById(`open-${neighbour.current}`);
    const heading = document.querySelector<HTMLElement>("main h1");
    heading?.setAttribute("tabindex", "-1");
    opener.current = next ?? heading;
  }, [state]);

  // The sheet shows something else: the focus goes into it.
  const kind = sheet?.kind;
  const previous = useRef<Opened["kind"]>(undefined);
  useEffect(() => {
    if (kind && previous.current !== kind) {
      const node = content.current;
      // Opening puts it on the first control, unless one is named. Not so for a
      // sheet asked for in the address, which this opens too.
      const first = previous.current && "input:not([type=hidden]), a, button";
      (
        node?.querySelector<HTMLElement>("[data-focus]") ??
        (first ? node?.querySelector<HTMLElement>(first) : null)
      )?.focus();
    }
    previous.current = kind;
  }, [kind]);

  // What was added here is scrolled to; it is at the end of the list.
  const known = useRef(new Set(items.map((item) => item.id)));
  const expected = useRef(0);
  useEffect(() => {
    const added = items.filter((item) => !known.current.has(item.id));
    known.current = new Set(items.map((item) => item.id));
    if (!added.length || !expected.current) return;
    expected.current = Math.max(0, expected.current - added.length);
    document.getElementById(`row-${added.at(-1)!.id}`)?.scrollIntoView({ block: "nearest" });
  }, [items]);

  const message = (id?: string) =>
    error && (
      <p id={id} className={styles.error} role="alert">
        <span key={state.id}>{texts.errors[error]}</span>
      </p>
    );
  const cancel = (label: string, focused?: boolean) => (
    <button
      type="button"
      className={`${big.big} ${big.cancel}`}
      disabled={pending}
      data-focus={focused || undefined}
      onClick={() => setSheet(null)}
    >
      {label}
    </button>
  );

  const sheetContent = () => {
    if (!sheet) return null;
    if (sheet.kind === "menu") {
      return (
        <>
          <div className={own.menu}>
            {household && items.length > 0 && (
              <Link href={`/lists/${listId}/send`}>
                <SendIcon />
                {texts.send}
              </Link>
            )}
            <button {...opens("rename")} onClick={press("rename")}>
              <PencilIcon />
              {texts.rename}
            </button>
            <button {...opens("delete")} className={own.danger} onClick={press("delete")}>
              <TrashIcon />
              {texts.delete}
            </button>
          </div>
          <div className={sheetStyles.actions}>
            <button
              type="button"
              className={`${big.big} ${big.cancel}`}
              onClick={() => setSheet(null)}
            >
              {texts.close}
            </button>
          </div>
        </>
      );
    }
    if (sheet.kind === "rename") {
      return (
        <form
          key={sheet.opening}
          ref={fields}
          action={action}
          className={`${styles.form} ${sheetStyles.fields}`}
        >
          {hidden({ intent: "rename", listId, ...scope })}
          <label htmlFor="rename">{texts.renameLabel}</label>
          <RenameInput value={sheet.values.name} error={error} />
          {message("rename-error")}
          <div className={sheetStyles.actions}>
            <button type="submit" className={`${styles.primary} ${big.big}`} disabled={pending}>
              {texts.save}
            </button>
            {cancel(messages.cancel)}
          </div>
        </form>
      );
    }
    if (sheet.kind === "delete") {
      return (
        <>
          <p className={sheetStyles.text}>
            {household ? messages.household.deleteListText : texts.deleteText}
          </p>
          {message()}
          <div className={sheetStyles.actions}>
            <form action={action} className={own.fill}>
              {hidden({ intent: "deleteList", listId, ...scope })}
              <button
                type="submit"
                className={`${styles.primary} ${big.big} ${own.destroy}`}
                disabled={pending}
                onClick={ignoreSecondTap}
              >
                {texts.deleteConfirm}
              </button>
            </form>
            {/* Not the button that deletes. */}
            {cancel(texts.no, true)}
          </div>
        </>
      );
    }

    const item = sheet.item!;
    // Not while the answer to removing it here is still on its way.
    const removed = !pending && !items.some((other) => other.id === item.id);
    return (
      <>
        {removed && error !== "itemGone" && (
          <p role="alert" className={styles.error}>
            {texts.errors.itemGone}
          </p>
        )}
        <form
          key={`edit-${sheet.opening}`}
          ref={fields}
          action={action}
          className={`${styles.form} ${sheetStyles.fields}`}
        >
          {hidden({ intent: "edit", listId, ...scope, itemId: item.id })}
          <EditFields id="item" values={sheet.values} error={error} version={sheet.version} />
          {message("item-error")}
          <div className={sheetStyles.actions}>
            <button type="submit" className={`${styles.primary} ${big.big}`} disabled={pending}>
              {texts.save}
            </button>
            {cancel(messages.cancel)}
          </div>
        </form>
        {!removed && (
          <form
            key={`remove-${sheet.opening}`}
            action={action}
            onSubmit={() => {
              const index = items.findIndex((other) => other.id === item.id);
              neighbour.current = (items[index + 1] ?? items[index - 1])?.id;
            }}
          >
            {hidden({ intent: "remove", listId, ...scope, itemId: item.id })}
            <button
              type="submit"
              className={own.removeItem}
              disabled={pending}
              onClick={ignoreSecondTap}
            >
              <TrashIcon />
              {texts.removeItem}
            </button>
          </form>
        )}
      </>
    );
  };

  const titles = {
    menu: name,
    rename: texts.rename,
    delete: texts.deleteQuestion,
    item: texts.editItem,
  };

  return (
    <>
      {/* What the buttons that open the sheet send without JavaScript. */}
      <form id="sheets" />
      <PageHeader
        back="/"
        end={
          <button
            {...opens("menu")}
            className={own.options}
            aria-label={texts.listOptions}
            aria-haspopup="dialog"
            onClick={press("menu")}
          >
            <MoreIcon />
          </button>
        }
      >
        <bdi>{name}</bdi>
      </PageHeader>
      <div className={sheet ? own.sheetArea : own.noSheet}>
        <Sheet
          open={Boolean(sheet)}
          onClose={close}
          opener={opener}
          title={sheet ? titles[sheet.kind] : ""}
          locked={pending}
          dismiss={texts.close}
        >
          <div ref={content} className={own.sheetContent}>
            {sheetContent()}
          </div>
        </Sheet>
      </div>

      <p role="status" className={`${rows.done} ${own.status}`}>
        {/* A new one for every answer, so that the same words are announced again. */}
        {said.done && <span key={said.id}>{texts.done[said.done]}</span>}
      </p>
      {failure && (
        <p key={state.id} role="alert" className={styles.error}>
          {texts.errors[failure]}
        </p>
      )}
      {household?.progress}
      {items.length === 0 ? (
        <p className={own.empty}>{texts.noItems}</p>
      ) : (
        <ul
          className={household ? `${rows.list} ${own.sharedList}` : own.card}
          aria-label={texts.items}
        >
          {items.map((item) =>
            household ? (
              <li
                key={item.id}
                id={`row-${item.id}`}
                className={`${rows.row} ${rows.tight} ${own.shared}`}
              >
                <div className={own.sharedHead}>{household.head(item)}</div>
                <button
                  {...opens(item.id)}
                  id={`open-${item.id}`}
                  className={own.options}
                  aria-label={texts.itemOptions.replace("%", () => item.name)}
                  aria-haspopup="dialog"
                  onClick={press("item", item)}
                >
                  <MoreIcon />
                </button>
              </li>
            ) : (
              <li key={item.id} id={`row-${item.id}`}>
                <button
                  {...opens(item.id)}
                  id={`open-${item.id}`}
                  className={own.item}
                  aria-haspopup="dialog"
                  onClick={press("item", item)}
                >
                  <span className={own.itemTexts}>
                    <bdi className={own.itemName}>{item.name}</bdi>
                    {(item.amount || item.note) && (
                      <span className={own.itemDetail}>
                        {item.amount && <bdi>{item.amount}</bdi>}
                        {item.amount && item.note && " · "}
                        {item.note && <bdi>{item.note}</bdi>}
                      </span>
                    )}
                  </span>
                  <span className={own.chevron}>
                    <ChevronIcon />
                  </span>
                </button>
              </li>
            ),
          )}
        </ul>
      )}
      {!household && items.length > 0 && <p className={own.tap}>{texts.tapToEdit}</p>}

      {household?.after}

      <div className={bar.bar} data-bottom-bar="">
        <AddItem
          {...form}
          listName={name}
          state={state}
          tinted={!household}
          onSend={() => {
            setSaid({ id: 0 });
            expected.current += 1;
          }}
          onAnswer={({ id, done, error }) => {
            setSaid({ id, done });
            if (error) expected.current -= 1;
          }}
        />
        {!household && items.length > 0 && (
          <Link href={`/lists/${listId}/send`} className={`${styles.primary} ${big.big}`}>
            <SendIcon />
            {texts.send}
          </Link>
        )}
      </div>
    </>
  );
}
