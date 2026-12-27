# Grocery

A mobile web app for sending grocery lists to your contacts and sharing lists
with your household. So far it has the basic layout in English and Arabic and a
database connection, you can sign in with Google or your phone number, set your
name, manage your contacts, make grocery lists, send them to your contacts, shop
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
| `DATABASE_TLS_NAME` | Optional: the name in the database's certificate, if the address has another, see [TLS](#the-app-cannot-reach-the-database-tls) |
| `DATABASE_POOL_MAX` | Optional: database connections kept open by each running copy, default 10 |
| `SIGN_IN_MODE` | Optional: `code` (default) or `firebase`, see below |
| `FIREBASE_PROJECT_ID` | The Firebase project, for `firebase` mode |
| `FIREBASE_API_KEY` | The project's web API key, for `firebase` mode. Not a secret |
| `SMS_SIGN_IN` | Optional, `firebase` mode only: `on` or `off` (default), see [SMS sign-in](#sms-sign-in) |
| `AUTH_SECRET` | At least 32 random characters. Sign-in with our own codes does not work without it |
| `SMS_PROVIDER` | How codes are sent. Only `console` exists so far |
| `SMS_LIMIT_PER_IP_PER_HOUR` | Optional, default 20 |
| `SMS_LIMIT_GLOBAL_PER_HOUR` | Optional, default 100 |
| `TRUSTED_PROXY_HOPS` | Optional, see below |
| `PORT` | Optional, default 3000 |

On a hosting service, set them there instead of using a `.env` file, and run
`npm run db:deploy` on each release. Use HTTPS: in this mode the sign-in cookie
is only sent over secure connections (browsers make an exception for
`localhost`). See [Put the app online](#put-the-app-online).

When the server starts this way, its log names the settings that are missing or
wrong (never their values). It still starts.

## Sign in

There are two modes, set by `SIGN_IN_MODE`. With `code` (the default), people
sign in with a mobile number and a 6-digit code of our own. With
[`firebase`](#firebase), they sign in with Google and, if it is switched on, with
a mobile number and an SMS from Firebase.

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

With `SIGN_IN_MODE=firebase`, the sign-in page shows **Continue with Google**.
Signing in by SMS (Firebase Phone Authentication) is an option that is off unless
`SMS_SIGN_IN=on`. Our own codes are off: the limits above do not apply, and
`SMS_PROVIDER` is not used. It has only been tried against stand-ins for
Google's services, not against a real Firebase project.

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

- Authentication, sign-in method: turn on **Google** (it asks for a support email
  and a project name that people see).
- Authentication, authorised domains: add the domain the app is served from.
- If you restrict the API key, keep the Identity Toolkit API allowed, and as
  websites both your domain and `your-project-id.firebaseapp.com`, where the
  Google window starts.

**To be checked:** Google sign-in on an iPhone with the app added to the home
screen, and in Safari. The app opens a window for Google, and there is no
fallback that redirects the page, because that needs the Firebase sign-in domain
to be on the app's own domain. Nothing may set a `Cross-Origin-Opener-Policy` of
`same-origin` on the app's pages, which would cut them off from that window.

### SMS sign-in

To switch it on:

1. Put the Firebase project on the **Blaze** plan, and set a **budget alert**; an
   alert does not stop the spending.
2. Authentication, sign-in method: turn on **Phone**.
3. Authentication, SMS region policy: allow **Saudi Arabia only**, so that nobody
   can have SMS sent elsewhere at your cost.
4. Set `SMS_SIGN_IN="on"` where the app runs, then restart or redeploy it.

Without the setting, or with another value than `on`, the page has no phone form
and the server refuses phone sign-ins. A value that is neither `on` nor `off` is
named in the server log. Only Saudi (+966) mobile numbers can sign in this way,
so accounts with other numbers cannot.

To switch it off, set `SMS_SIGN_IN="off"` or remove it, restart or redeploy, **and
turn Phone off** in Firebase (Authentication, sign-in method). The web API key is
public, so the app's setting alone does not stop Firebase from sending SMS at
your cost to anyone who uses the key.

**Warning:** Firebase "phone numbers for testing", which have a fixed code, are
accepted by the app like real ones, so anyone who knows the code can sign in to
that number's account. In the production project use none, or only numbers that
belong to nobody.

An invisible reCAPTCHA from Google checks for robots before an SMS is sent; its
badge is hidden and the sign-in page shows the text that Google asks for instead.
Firebase decides how many SMS one number or project may have.

### Accounts

A Google sign-in and a phone sign-in are **separate accounts**, also for the same
person; they are not linked. A Google account is known by its Firebase user ID,
and its email is stored in lower case and updated when it changes. It is shown
where a phone number would be, to the people who would see the number.

If a new Google sign-in has the email of another account here (the address passed
to someone else, or the user was deleted in the Firebase console and made
again), it is refused, so that nobody takes over an account. If it is really the
same person, set that account's `googleId` in the database to the new user UID
that the Firebase console shows. If someone's email changes to one that another
account has, they still get in and their account keeps the old email.

Adding contacts is still by mobile number only, so a Google account can send
requests, but nobody can send one to it yet.

### How Firebase sign-in works

The browser downloads the Firebase SDK only in this mode, and keeps its sign-in
in memory only. The page needs JavaScript.

`firebaseSignInAction()` in `src/auth/actions.ts` takes the Firebase ID token
and starts our own session. It accepts a token only if Google signed it for the
project in `FIREBASE_PROJECT_ID` and the person signed in in the last 5 minutes,
and either with Google with a verified email, or, while SMS sign-in is on, by
phone with a Saudi mobile number. No service account or other key is needed; the
server fetches Google's public keys from `www.googleapis.com`. Tokens of the Auth
emulator are refused.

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

## Put the app online

These steps use [Tarout](https://tarout.sa), a Saudi hosting service (servers in
Dammam). **The app has been deployed there**, on the free plan, by uploading the
folder with `tarout up`. Confirmed then:

- The free plan builds the app in about 6 to 9 minutes.
- `tarout up` applies `.tarout/config.json`.
- The release command applied the migrations, after the health check, and
  `/api/health` answered.
- The empty tables use about 0.4 MB of the free 2 MB database.

**Not yet confirmed:** signing in with a real Firebase project, and connecting
GitHub. An app that is not connected to GitHub is updated by running `tarout up`,
which uploads the folder.

The rest of what is written about Tarout comes from its command line tool's help,
code and documentation and from its public pages. "To be checked" marks what
those do not settle.

The app has no SMS service of its own yet, so online it must use
[Firebase](#firebase) to sign people in: with Google, and by SMS if you
[switch that on](#sms-sign-in).

You need Node.js on your computer and the project folder with the latest code.
Run the commands below in that folder.

### 1. Account and code

1. Put the project in a repository on GitHub (private is fine).
2. Create a Tarout account. Look at the prices first: the free database is very
   small (2 MB), and your own web address and scheduled backups need a paid plan.
3. In the Tarout dashboard, connect GitHub, allow it to read this repository,
   and create an app from it (names of the buttons: to be checked).

Tarout may deploy as soon as the app is created, before the steps below are done.
That version does not work yet: the deployment fails, `/api/health` shows an
error, or pages that need the database or sign-in fail. Carry on; step 4 fixes
it.

### 2. Database

Create a **PostgreSQL** database in Tarout and connect it to the app. Check that
`DATABASE_URL` is then listed among the app's variables.

### 3. Settings

First create a project in the [Firebase console](https://console.firebase.google.com)
and add a web app to it: two of the settings come from there.

Add these to the app's environment variables:

| Setting | Value | Where it comes from |
| --- | --- | --- |
| `DATABASE_URL` | the database address | Tarout, from step 2 |
| `NODE_EXTRA_CA_CERTS` | `/app/db-ca.pem` | type it, see [TLS](#the-app-cannot-reach-the-database-tls) |
| `DATABASE_TLS_NAME` | `db.tarout.app` | type it, see [TLS](#the-app-cannot-reach-the-database-tls) |
| `SIGN_IN_MODE` | `firebase` | type it |
| `FIREBASE_PROJECT_ID` | your project's ID | Firebase console, project settings |
| `FIREBASE_API_KEY` | the web API key | Firebase console, the project's web app |

Leave `SMS_SIGN_IN` unset unless you want [SMS sign-in](#sms-sign-in).
Do not set `SMS_PROVIDER`. `AUTH_SECRET` and the SMS limits are only for our own
codes. Leave `TRUSTED_PROXY_HOPS` unset (see step 7) and `PORT` to Tarout, which
uses 3000.
Never put a password or secret in a file in the repository.

### 4. Deploy with the release settings

The file `.tarout/config.json` asks Tarout to update the database
(`npm run db:deploy`) on each new version, before it goes live, and to check
`/api/health`. Tarout's tool sends these settings to Tarout with `tarout up`
(`tarout deploy` does not read the file).

Sign the tool in (it opens your browser):

```sh
npx -p @tarout/cli tarout login
```

It keeps your sign-in in the project's `.tarout` folder, in a file that git
ignores. Never commit it, and do not use `tarout login --commit-token`: it
commits that file, and anyone who clones the repository is then signed in as you.

Then, **only once `DATABASE_URL` is listed** (step 2), deploy. Replace the three
names; `--branch` is the branch to put online, `main` if you leave it out:

```sh
npx -p @tarout/cli tarout --no-update-check up --app NAME_OF_THE_APP --source github --repo OWNER/REPOSITORY --branch main --skip-database --skip-storage --no-agent-setup
```

Keep `--source github`: without it the tool may send your folder instead of
following GitHub. The two `--skip` options stop it from creating a database or a
file storage (it would take Firebase as a sign that the app stores files), and
`--no-update-check` from installing a newer version of itself on your computer.

Check two things:

- The output has a line `Applied from .tarout/config.json: ...` that names
  `releaseCommand`.
- The deployment log shows the migrations: "All migrations have been
  successfully applied" or "No pending migrations to apply". `/api/health` only
  shows that the database answers, not that it has been updated.

Tarout should then put every push to that branch online, so push there only what
has been tested. That such a deploy still uses these settings is **to be
checked**: look for the migration lines in its log after your first push. Run
`tarout up` again whenever `.tarout/config.json` changes.

Tarout builds the app with Railpack. It runs the health check before the release command, and a version whose health
check fails does not go live.

`npx -p @tarout/cli tarout build --explain --app NAME_OF_THE_APP` shows how
Tarout would build the app. The Node.js version there must be 22.12 or newer. No
Dockerfile is needed.

### 5. Firebase

Do the [Firebase](#firebase) console steps. Under **authorised domains**, add the
app's address without `https://`: the one Tarout gave it (ending in
`.tarout.app`) and, later, your own.

Then open `https://your-address/api/health` (it must show `{"status":"ok"}`) and
sign in with your Google account.

### 6. Your own web address

Needs a paid plan and a domain that you own.

1. Add the domain in Tarout and link it to the app. Tarout shows the DNS records
   to create at your domain's company; copy them exactly and wait until it says
   verified. HTTPS is then set up for you.
2. Use a name like `www.example.com`. The bare `example.com` works only if the
   domain's DNS is at Cloudflare.
3. Add the domain to Firebase's authorised domains.

The app tells browsers to use only HTTPS for its address for a year, so keep
HTTPS working on it.

### 7. `TRUSTED_PROXY_HOPS`

Leave it unset while Firebase is used: it only matters for our own SMS codes. If
those are used one day, set it to `1`, ask for a code, and look at what was
stored (from the database console, or with `psql` as in step 8):

```sql
SELECT ip, "createdAt" FROM "SignInCode" ORDER BY "createdAt" DESC LIMIT 3;
```

`ip` must be your own internet address, as a "what is my IP" page shows it (for
IPv6, only the first half, ending in `::/64`). If it is another address, try `2`.
Test through both addresses of the app, the `.tarout.app` one and your own
domain: they may pass through a different number of proxies. Use the lower of the
two numbers that work, because too high a number lets people fake their address.

### 8. Backups

Make a backup **before every release that has a new migration** (a new folder in
`prisma/migrations`). On a paid plan the Tarout dashboard can schedule backups to
an S3-compatible storage of yours, and restore them from the database's
**Backups** tab.

You can also copy the database yourself, with the PostgreSQL tools
(`pg_dump`, `pg_restore`) installed. Turn on external access for the database in
Tarout, ideally only for your own IP address, and turn it off afterwards. With
the outside address that Tarout shows:

```sh
pg_dump -Fc -f grocery.dump "OUTSIDE_ADDRESS"
```

The file holds people's names, phone numbers and emails: keep it private and never commit
it. Git ignores files that end in `.dump`.

To restore, never write over the database in use. Create a **new, empty**
database and restore into it:

```sh
pg_restore --no-owner --no-acl --exit-on-error --single-transaction -d "NEW_DATABASE" grocery.dump
```

Then point the app's `DATABASE_URL` to the new database and release again. If the
backup is older than the newest migration, the release applies it. Keep the old
database until you have checked the new one.

### 9. Going back to an earlier version

```sh
npx -p @tarout/cli tarout deploy:rollback NAME_OF_THE_APP --previous
```

This changes the code only, **not the database**. If the newer version changed
the database in a way that the old code cannot use, also restore a backup from
before it, into a new database (step 8), and point `DATABASE_URL` there. What was
saved since the backup is not in it; it stays in the old database. Check the app
afterwards: whether the new address takes effect without another release is to be
checked. A later push puts the newest code back, so also undo the bad change in
GitHub.

## When something goes wrong online

### A release fails on a migration

The database remembers it and refuses later releases (error P3009).

1. Look at what the failed migration had already done, and undo that by hand (for
   example, drop a table that it created). Otherwise the next try fails again.
2. Fix the migration.
3. Mark it as rolled back. On your computer, in `.env`, note the value of
   `DATABASE_URL`, replace it with the database's outside address (step 8), run
   the command, then **put the old value back**:

   ```sh
   npx prisma migrate resolve --rolled-back NAME_OF_THE_MIGRATION
   ```

4. Push the fix and release again.

### The app cannot reach the database (TLS)

A database reached over the internet must be encrypted and its certificate
checked.

**On Tarout**, the address that the app is given inside its network has an IP
address and `sslmode=require`, and the server's certificate is signed by its own
authority and is for the name `db.tarout.app`, not for the IP address. Leave
`DATABASE_URL` as given and set:

```sh
NODE_EXTRA_CA_CERTS="/app/db-ca.pem"
DATABASE_TLS_NAME="db.tarout.app"
```

The server runs the code from `/app`. `db-ca.pem` is that certificate: it is in
this repository, is public, not a secret, and is valid until June 2036. It was
fetched with:

```sh
npx -p @tarout/cli tarout db ssl-cert NAME_OF_THE_DATABASE -o db-ca.pem
```

With `DATABASE_TLS_NAME` set, the app always uses TLS, whatever `sslmode` says,
accepts only a certificate from a trusted authority and checks it against that
name. Without TLS or with another certificate it does not connect.

`NODE_EXTRA_CA_CERTS` makes the whole app trust that authority for every TLS
connection it makes through Node, not only the one to the database.

**The migration command does not use this setting.** With the address as given
(`sslmode=require`), `npm run db:deploy` encrypts the connection but accepts
**any** certificate, so it does not notice if something else answers in the
database's place. On Tarout that connection stays inside Tarout's network.

**Elsewhere**, if `/api/health` fails and the log says "no encryption",
"pg_hba.conf", "SSL required", "self-signed certificate" or "unable to verify the
first certificate", add this to the end of `DATABASE_URL` (with `&` instead of
`?` if it already has a `?`):

```
?sslmode=verify-full&sslaccept=strict
```

If the log says "does not match certificate's altnames", the certificate is for
another name than the one in the address: set `DATABASE_TLS_NAME` to the name in
the certificate.

The app checks the certificate with `sslmode`; the migration command only does
with `sslaccept=strict`.

For a certificate of the database service's own authority, as Tarout's outside
address has, both also need its certificate file (`db-ca.pem` for Tarout):

- On the server: set `NODE_EXTRA_CA_CERTS` and `SSL_CERT_FILE` to its path
  there.
- `npx prisma` on your computer: add `&sslcert=` and the file's full path to the
  end of the address.
- `psql` and `pg_dump`: leave `sslaccept` and `sslcert` out of the address, use
  `?sslmode=verify-full`, and set the environment variable `PGSSLROOTCERT` to the
  file's path.

Each running copy of the app keeps up to `DATABASE_POOL_MAX` connections open,
and during a release two versions run at once. Lower it if the database allows
only a few (the limit of your Tarout plan is to be checked).

### "Invalid Server Actions request"

If buttons that save something fail on an address and the log says this, the proxy
in front of the app does not pass on the address that people use. Report it to
Tarout.

### Another host

Any host with Node.js 22 works: install with `npm ci`, build with
`npm run build`, run `npm run db:deploy` once per release before the new version
starts (stop the release if it fails), then `npm start`, which listens on `PORT`.
