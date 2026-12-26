# Grocery

A mobile web app for sending grocery lists to your contacts and sharing lists
with your household. So far it has the basic layout in English and Arabic and a
database connection, you can sign in with your phone number, set your name,
manage your contacts, make grocery lists, send them to your contacts, shop
from the ones you get, share lists with your household and add the app to your
home screen. The other features come later.

Built with Next.js, React, TypeScript, Prisma and PostgreSQL.

## What you need

- [Node.js](https://nodejs.org) 22 (version 22.12 or newer). npm comes with it.
- [Docker](https://www.docker.com/products/docker-desktop/), to run the
  database. If you already have PostgreSQL 16, you can use it instead: create
  two empty databases and put their addresses in `.env`.

## Set up (once)

Run these commands in the project folder.

1. Install the packages:

   ```sh
   npm ci
   ```

2. Create your settings file (on Windows use `copy` instead of `cp`):

   ```sh
   cp .env.example .env
   ```

3. In `.env`, fill in `AUTH_SECRET`. This command makes a value for it:

   ```sh
   node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
   ```

4. Start the database. This also creates the test database:

   ```sh
   docker compose up -d --wait
   ```

5. Prepare the database:

   ```sh
   npm run db:deploy
   ```

## Run the app

```sh
npm run dev
```

Open <http://localhost:3000>. To check the database connection, open
<http://localhost:3000/api/health>. It shows `{"status":"ok"}` when the database
answers and `{"status":"error"}` when it does not. The reason is printed in the
terminal.

To run it the way a server does:

```sh
npm run build
npm start
```

The app reads its settings from the environment:

| Setting | Meaning |
| --- | --- |
| `DATABASE_URL` | The database address |
| `SIGN_IN_MODE` | Optional: `code` (default) or `firebase`, see below |
| `FIREBASE_PROJECT_ID` | The Firebase project, for `firebase` mode |
| `FIREBASE_API_KEY` | The project's web API key, for `firebase` mode. Not a secret |
| `AUTH_SECRET` | At least 32 random characters. Sign-in with our own codes does not work without it |
| `SMS_PROVIDER` | How codes are sent. Only `console` exists so far |
| `SMS_LIMIT_PER_IP_PER_HOUR` | Optional, default 20 |
| `SMS_LIMIT_GLOBAL_PER_HOUR` | Optional, default 100 |
| `TRUSTED_PROXY_HOPS` | Optional, see below |
| `PORT` | Optional, default 3000 |

On a hosting service, set them there instead of using a `.env` file, and run
`npm run db:deploy` on each release. Use HTTPS: in this mode the sign-in cookie
is only sent over secure connections (browsers make an exception for
`localhost`).

## Sign in

People sign in with a mobile number and a 6-digit code.

**While developing**, set `SMS_PROVIDER=console`. No SMS is sent: the code is
written to the terminal that runs the app, on a line like
`[SMS to +966512345678] Your Grocery code is: 123456`. Never use this on a real
server, because anyone who can read the log could sign in. A real SMS service
is added later. Until then a server without `console` shows that codes cannot
be sent.

Limits:

- A code works once, for 5 minutes, and allows 5 wrong tries. A new code
  replaces the old one.
- One number: a code every 60 seconds at most, 5 codes in an hour, and 20 wrong
  tries in 24 hours.
- One IP address: 20 codes in an hour.
- Everyone together: 100 codes in an hour. This caps the SMS cost if someone
  abuses the form. Raise it as the app grows.

The app cannot tell a visitor's IP address by itself, because the
`X-Forwarded-For` header can be faked. If there are proxies or a load balancer
in front of it that add to that header, set `TRUSTED_PROXY_HOPS` to how many
there are (often `1`). Check this with your hosting service: too high a number
lets people fake their address. While it is unset, there is no limit per IP
address; the other limits still apply.

A sign-in lasts 30 days from the last use. Changing `AUTH_SECRET` cancels codes
that were not used yet; people stay signed in.

Pages and actions that need a signed-in user call `requireUser()` from
`src/auth/session.ts` with their own path, so that people come back to them after
signing in. It also asks new users for their name first, so the user it returns
always has one.

### Firebase

With `SIGN_IN_MODE=firebase`, Firebase Phone Authentication sends and checks
the SMS codes, and our own codes are off: the limits above do not apply, and
`SMS_PROVIDER` is not used. Only Saudi (+966) mobile numbers can sign in, so
accounts with other numbers cannot in this mode. It has only been tried against
stand-ins for Google's services, not against a real Firebase project.

Set these, and restart the app after changing them (no new build is needed):

```sh
SIGN_IN_MODE="firebase"
FIREBASE_PROJECT_ID="your-project-id"
FIREBASE_API_KEY="the-web-api-key"
```

The web API key is in the Firebase console, in the project settings of a web
app. The server gives it and the project ID to the browser on the sign-in page:
they are public identifiers, not secrets. What protects the project is the
settings below. If one of the two is missing or malformed, the sign-in page says
that sign-in is not working, and the server log says which.

In the Firebase and Google Cloud consoles (the names and places there are still
to be checked against a real project):

- Authentication, sign-in method: turn on **Phone**.
- Authentication, authorised domains: add the domain the app is served from.
- Authentication, SMS region policy: allow **Saudi Arabia only**, so that nobody
  can have SMS sent elsewhere at your cost.
- Billing: phone sign-in may need a paid plan. Set a **budget alert**; an alert
  does not stop the spending.
- If you restrict the API key, keep the Identity Toolkit API and your domain
  allowed.

**Warning:** Firebase "phone numbers for testing", which have a fixed code, are
accepted by the app like real ones, so anyone who knows the code can sign in to
that number's account. In the production project use none, or only numbers that
belong to nobody.

How it works: the browser downloads the Firebase SDK only in this mode, and
keeps its sign-in in memory only. An invisible reCAPTCHA from Google checks for
robots before an SMS is sent; its badge is hidden and the sign-in page shows the
text that Google asks for instead. The page needs JavaScript. Firebase decides
how many SMS one number or project may have.

`firebaseSignInAction()` in `src/auth/actions.ts` takes the Firebase ID token
and starts our own session, for the account with that phone number. It accepts a
token only if Google signed it for the project in `FIREBASE_PROJECT_ID`, the
person signed in by phone in the last 5 minutes, and the number is a Saudi
mobile. No service account or other key is needed; the server fetches Google's
public keys from `www.googleapis.com`. Tokens of the Auth emulator are refused.

A token can be used more than once in those 5 minutes. The server does not ask
Firebase whether an account was disabled or signed out there.

## Contacts

People add each other by mobile number, from Profile. The other person accepts or
declines the request. No SMS is sent: a request to a number without an account
waits until that person signs up. The sender cannot tell whether a number has an
account, or has declined or blocked them.

A user can send 20 requests in 24 hours and have 500 contacts. Code that needs
contacts uses `listContacts()` and `areContacts()` from
`src/contacts/contacts.ts`.

## Lists

A user can have 100 lists with 200 items each. Every function in
`src/lists/lists.ts` checks that the list belongs to the user, and changes go
through its lock so that the limits hold.

## Sending lists

From a list, its owner sends a copy of it to contacts. Later changes to the list
do not change the copy. Recipients find it in their Inbox and accept or decline
it; senders follow it under Inbox, Sent.

A user can send 50 copies in 24 hours and have 10 waiting for one person. Ending
a contact, by removing or blocking, withdraws the waiting lists between the two;
accepted ones stay with the recipient only. The code is in `src/sending/`; call
`withdrawBetween()` wherever a contact ends.

## Shopping

The recipient of an accepted list marks each item as bought or unavailable and
finishes the list, which can be reopened. The sender sees the marks and the
progress. Open pages of received and sent lists ask `/api/shopping` for changes
every 5 seconds while they are visible. A tap is sent to the same address, not
as a server action, so that a slow connection does not hold up other taps; marks
that fail are kept in the open page until they are sent again or discarded.
Those refused because the list was finished or is gone are listed until they are
dismissed or the page is reloaded.
The server code is in `src/sending/shopping.ts`.

## Households

A user can be in one household. Its creator is the owner and invites their
contacts; until they accept, they see only its name and who invited them.
Members see each other's names, not numbers. When the owner leaves, the member
who joined first after them becomes the owner and the waiting invitations are
withdrawn; ending the contact between the two withdraws an invitation too. The
last member takes the household and its lists with them.

A household has at most 10 members, 100 lists of 200 items each and 20 waiting
invitations, and an owner can send 50 invitations in 24 hours.

Every member can change the household's lists and mark their items, as in
shopping; the last edit of an item wins. Open pages ask `/api/household` for
changes as those of sent lists do. Household lists are rows of the same tables
as one's own, changed through the same functions in `src/lists/lists.ts` under a
lock of the household, which also checks the membership. The rest is in
`src/household/`.

## Alerts and the home screen

The tabs show how many received lists (Inbox), household invitations
(Household) and contact requests (Profile) wait for an answer. They go away by
answering, not by looking. There are no push notifications. A visible page asks
for the numbers about every 20 seconds at `/api/badges`; pages that already ask
for changes get them with those requests instead (the `x-waiting` header). The
code is in `src/alerts/`.

The app can be added to the home screen, from Profile or the browser's menu; this
needs HTTPS. The manifest is at `/manifest?lang=en` or `ar`, and there is no
service worker, so nothing works offline. The icons are `src/app/icon.svg` and
the PNG and ICO files made from it, in `src/app/` and `public/icons/`.

## Unsaved changes

Items and marks that could not be saved are kept in the open page (not after it
is reloaded), also while signed out, for the same user. They are dropped on
signing out, which asks first, and when someone else signs in. Signing out goes
to `/api/sign-out`, so that it does not wait behind items still being added.

## Languages and texts

The app is in English and Arabic (shown right to left). On a first visit it uses
the browser's language, or Arabic if the browser asks for neither. The button at
the top changes the language, and the choice is saved in a cookie for a year.
Page addresses are the same in both languages.

All texts are in `src/i18n/messages/`: `en.ts` for English and `ar.ts` for
Arabic. To add a text:

1. Add a key and the English text to `en.ts`.
2. Add the same key and the Arabic text to `ar.ts`. `npm run typecheck` fails if
   you forget.
3. Use it. In a server component:

   ```tsx
   const messages = await getMessages(); // from "@/i18n/server"
   ```

   In a client component:

   ```tsx
   const messages = useMessages(); // from "@/i18n/client"
   ```

   Then write `{messages.lists.title}` where the text should appear.

In CSS, use logical properties such as `margin-inline-start` instead of
`margin-left`, so that Arabic pages mirror correctly.

## Test

The database must be running. Tests use `TEST_DATABASE_URL`, not your
development database, and apply the database changes to it themselves.
`npm test` and `npm run test:e2e` both empty the test database before each run,
so never keep data in it, and never run the two at the same time.

```sh
npm test
```

End-to-end tests open the app in a phone-sized browser. Download that browser
once:

```sh
npx playwright install chromium
```

Then run:

```sh
npm run test:e2e
```

This builds the app and starts it on port 3100 for you.

- Unit and integration tests: files named `*.test.ts` in `src/` or `tests/`.
- End-to-end tests: files named `*.spec.ts` in `e2e/`.

## Commands

| Command              | What it does                                        |
| -------------------- | --------------------------------------------------- |
| `npm run dev`        | Start the app for development                       |
| `npm run build`      | Build the app for a server                          |
| `npm start`          | Start the built app                                 |
| `npm run lint`       | Check code style and common mistakes                |
| `npm run typecheck`  | Check TypeScript types                              |
| `npm test`           | Run unit and integration tests                      |
| `npm run test:e2e`   | Run end-to-end tests                                |
| `npm run db:migrate` | After changing `prisma/schema.prisma`: create and apply a migration (development) |
| `npm run db:generate` | Update the database client code. Run it after `db:migrate` |
| `npm run db:deploy`  | Apply existing migrations (servers and first setup) |

## Stop the database

```sh
docker compose down
```

Your data is kept. `docker compose down -v` deletes it.
