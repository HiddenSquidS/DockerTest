# Development guide

How the code is organised, and the rules that keep it safe. What the app must do is in `requirements.md`; the database is explained in `database/database-schema.md`.

## Start

```
npm install                         # Node 22 or newer (CI and the image have 26) with npm 11: `npm install -g npm@11`
docker compose -f compose.dev.yaml up -d      # PostgreSQL 18 and Mailpit, which catches all email
cp .env.example .env                # fill in BETTER_AUTH_SECRET and the VAPID keys; the comments say how
npm run db:migrate && npm run db:seed
npm run dev                         # http://localhost:3000, sign in as owner@demo.example / demo-password-1
npm run worker                      # in a second terminal: sends the messages about events. Emails are at http://localhost:8025
```

The tests also need `bash` 4 or newer, `psql` and `pgbench`. On Ubuntu: `apt install postgresql`, then `systemctl disable --now postgresql`, because its own server takes the port 5432.

| Command | What it does |
|---|---|
| `npm run typecheck`, `npm run lint` | Must be clean before every commit |
| `npm test` | Unit tests and tests on the PostgreSQL of `compose.dev.yaml`, or on the one in `TEST_DATABASE_URL` (a superuser connection). `random.test.ts` says how to run its random actions for longer |
| `npm run build && npm run e2e` | Browser tests against the production build. Once before: `npx playwright install chromium`, or `CHROMIUM_PATH` uses an installed browser, `E2E_PORT` another port |
| `docs/database/run-tests.sh` | The rules inside the database. Another server than that of `compose.dev.yaml`: `PGHOST`, `PGPORT`, `PGUSER`, `PGPASSWORD` |
| `npx tsx scripts/make-icons.ts` | Draws the app icons again after a change to the logo |

The service worker (offline reading, push) runs only in the production build, not in `npm run dev`.

## Where things go

- `src/app`: pages and route handlers. Thin: check the member, load data, render. Route groups: `(auth)`, `(manage)` for owners and managers, `(leader)` for employees who lead a team, `(me)` for everyone.
- `src/features/<area>`: `schemas.ts` (zod, shared by browser and server), `service.ts` (rules and writes), `queries.ts` (reads), `handlers.ts` (what the browser may ask for, one line per action), `actions.ts` (the same names for the components), components.
- `src/components/ui`: basic parts. Use them instead of writing new ones; extend them if something is missing.
- `src/components/link.tsx`: use this `Link` instead of `next/link`. It shows that the next page is on its way.
- An action goes from a component through `src/lib/send-action.ts` to `src/app/api/actions` and its handler. There are no Next.js Server Actions; `tech-stack.md`, section 5, says why. A new feature is added to the list in that route.
- `src/components/use-filter.ts`: for filters and searches that live in the address. On a slow connection a second choice adds to the first. `use-typed-search.ts` beside it is for the search field.
- `src/components/leave.ts`: a page with a full form calls `useLeaveQuestion()`, so that it asks before it is left. So does the form in a dialog with something to type; put it in a component of its own inside `<Dialog>`, and the dialog asks before it closes. `allSaved()` goes before opening the next page after saving.
- `src/worker` takes messages from the queue, `src/messages` writes their text, `src/channels` hands them to email, push and the SMS provider.
- `src/db`, `src/lib`: shared code. `messages/en/*.json`: all text, one file per area.
- `drizzle`: the migrations. `db/init`: the database roles. `scripts`: commands for the developer and the server. `deploy`: scripts that run on the server, see `operations.md`.
- Unit tests are beside the code; `tests/integration` needs PostgreSQL, `tests/e2e` is Playwright.

## Rules

1. **Business data only through `withCompany()`** (or `editEvent()`, which includes it). Never import `db/client` in a feature.
2. **Every page and every action checks the member itself**: `managerPage()`, `memberPage()`, or `action(...)`, whose service starts with `requireManager(member)` or similar. A hidden button is not a check. The company comes from `member`, never from the browser. A route handler that uses the login is wrapped in `forOwnPages()`; the route for actions is too.
3. **Every change to an event goes through `editEvent()`.** It locks, refuses cancelled and closed events, and writes the messages to the crew. Nothing else writes `notifications`, except an employee's "no" (query 5.9).
   **Rights can change while a save waits for its turn**, so it checks them again after the lock: `editEvent()` does so itself, and every change to people, roles, limits, teams, the amount of stock or the settings starts with `takeTurn()`.
4. **Services take `(member, input)`** and throw `AppError(code)`. Codes are in `src/lib/errors.ts`, their texts in `messages/en/errors.json`. Check first and give details; the constraints in the database are the safety net.
5. **Nothing personal in logs, errors or addresses**: no names, emails, phone numbers, tokens or request bodies. Log only with `log` and `errorFields()`.
6. **Times**: moments are `Date`. What people type is `LocalTime` on the event's clock (`DateTimeInput`, `readLocalTime`). Show times with `formatDateTime` and `formatRange` in the event's zone, never with the browser's own formatting; they alone decide when the year is shown. When comparing a saved time with one from a form, remember that forms have whole minutes.
7. **All text in `messages/en`**, sentence case, plain words, no jargon. A button says what it does ("Confirm event") and the message afterwards uses the same word.
8. **No side effects inside `withCompany()`** (email, HTTP): the transaction may run twice.
   **One action saves in one `withCompany()`**, and anything else comes after it. The key of the press is saved in the same transaction, so a press that arrives again changes nothing; a second transaction that failed would not be made up for.
9. Migrations are SQL, written by hand: `npx drizzle-kit generate --custom --name=...`. Never change one that has been released. Keep `docs/database/schema.sql` equal to the result.

## Design

The look is described in [design.md](design.md); its tokens are in `src/app/globals.css`.

- Cards (`Panel`) are never nested. Lists are rows with thin lines, not cards.
- No all-caps labels, no labels above headings, no arrows in buttons.
- Employee screens are designed at 360 px first, manager screens at desktop size but usable on a phone. Touch targets are at least 44 px. Everything works with the keyboard: a button that is busy keeps the focus, and `KeepFocus` moves it to the heading of the section when a button disappears.
