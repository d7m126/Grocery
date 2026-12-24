# Grocery

A mobile web app for sending grocery lists to your contacts and sharing lists
with your household. So far it has the basic layout in English and Arabic and a
database connection. The features come later.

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

3. Start the database. This also creates the test database:

   ```sh
   docker compose up -d --wait
   ```

4. Prepare the database:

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

The app reads two settings from the environment: `DATABASE_URL` (the database
address) and `PORT` (optional, default 3000). On a hosting service, set them
there instead of using a `.env` file, and run `npm run db:deploy` on each
release.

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
