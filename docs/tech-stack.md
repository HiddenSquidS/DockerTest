# Tech stack: event and equipment manager (v1)

Checked 2026-12-28. Fixed by the owner: TypeScript, Next.js + PostgreSQL, self-hosted in Docker, one company at launch but SaaS-ready.

**How to read the evidence**
- **[ran]** Installed at these exact versions and run in a throwaway project. First on Node 22 + PostgreSQL 16, then again in review on Node 26.15 + PostgreSQL 18.7. There was no Docker daemon, so **everything about containers is untested**.
- **[docs]** Read in the official docs or package itself. The Next.js docs were read from the copy bundled in `next@16.5.3`.
- **[search]** Seen only in web search extracts. The docs sites were not reachable from this session, so confirm before relying on it. All SMS prices and country rules are of this kind.

## 1. Summary

One Next.js app, one small worker process from the same image that sends email, push and SMS, one PostgreSQL database, Caddy in front. No Redis, no job-queue library, no file storage, no separate API. PostgreSQL does the hard parts: gear overlap, tenant isolation and the queue of messages to send.

**Outside accounts needed:** an email-sending service and an SMS provider. Push needs none: it goes straight to the browser makers' free push services, signed with our own key. SMS is the only channel that costs money per message.

**Start the SMS account first.** In many countries the sender name must be registered before messages arrive, which can take weeks (section 6).

Reminders and equipment photos are phase 2 in the requirements, so nothing is installed for them in v1 (section 11).

Three findings changed the obvious picks:
1. **Do not use TypeScript 7 yet.** Next.js builds with it, but `eslint-config-next` and `typescript-eslint` accept only `<6.1`, and `npm install` fails. Pin 6.0.3.
2. **Not Prisma 8 yet.** It went stable on 2026-12-22. Better Auth's own Prisma adapter accepts only 5 to 7; Prisma 8 needs Prisma's separate adapter (`@prisma/orm-better-auth` 8.0.1), which npm still describes as a release candidate.
3. **Use `@serwist/turbopack`, not `@serwist/next`.** Turbopack is the default Next 16 bundler and the first package is the one written for it.

## 2. Choices

| Concern | Choice (version) | Why | Runner-up |
|---|---|---|---|
| App framework | Next.js 16.5.3, App Router, `output: 'standalone'`, React 19.3.1 | Owner's decision. One codebase for web and PWA | React Router 7 |
| Language | TypeScript **6.0.3**, strict | Only line that build and lint tools all support [ran] | TS 7 with Biome instead of ESLint |
| Runtime | Node 26 (Active LTS, supported to 2029-04) | Longest support. The build, app, migration and worker ran on 26.15 [ran] | Node 24 (maintenance LTS to 2028-04) |
| UI | Tailwind 4.3.5 + shadcn/ui (copied-in components) | Accessible parts, no library lock-in, works on phones | Mantine |
| Calendar | FullCalendar React 7.2.0 for the month; the list and the timeline are our own | MIT for this view; multi-day events; React 19 peer OK | react-big-calendar 1.20 |
| Time zones | `temporal-polyfill` 1.0.9 | Already a FullCalendar peer. Converts event local time + IANA zone to an instant. Fill the zone list from PostgreSQL (`pg_timezone_names`, filtered by `app.is_time_zone`), never from the browser: browsers still report old names such as `Asia/Calcutta`, which the database image may not know. To tell whether a viewer is in another zone, compare clock offsets at the event time, not names | Luxon |
| Forms and validation | react-hook-form 7.94 + `@hookform/resolvers` 7.0.36 + zod 4.6.7 | One zod schema checks both browser and server | Plain forms + `useActionState` |
| Data changes | One route for all actions, called with plain `fetch`; types come straight from the server functions. A few more route handlers (login, offline JSON, push, health) | A request can be given up and safely repeated (section 5) | Next.js Server Actions: they can do neither |
| Database | PostgreSQL **18.7** | Mature major. 19 is only at 19.0 | PostgreSQL 17 |
| ORM, migrations | Drizzle 0.45.4 + drizzle-kit 0.31.11, driver `pg` 8.23 | Typed queries that stay close to SQL; hand-written migrations are first-class (section 3) | Kysely + plain SQL migrations |
| Auth | Better Auth 1.7.32: email + password, public sign-up off | Sessions live in our PostgreSQL; works with Drizzle and Next 16 (section 4) | Own sessions (Lucia-style guide). Not Auth.js: now maintained by the Better Auth team, who point new projects to Better Auth [search] |
| Google sign-in and Calendar | Optional. One OAuth flow of our own (`src/google`) with plain `fetch`; Better Auth checks the ID token and makes the session. The worker compares each calendar with the database and sends the difference | Google's client library is large, and we use six addresses. Better Auth's own redirect flow has other rules for who gets in than FR-ACC-7 | `googleapis`; iCal feed (read-only links that update after hours) |
| Sending messages | The `notification_deliveries` table is the queue: one row per message and channel. A small `worker` container polls it every few seconds, one loop per channel | The schema already has status, attempts and next try, so a queue library would be a second queue. Two workers, two companies, 25% random failures: 600 deliveries, none lost or sent twice [ran] | pg-boss 12, when there are many job types |
| Email | Nodemailer 11.4 over SMTP to a transactional provider; plain template functions | Provider is swappable by env vars. v1 needs 9 emails: 7 about events (one per `kind` in the schema), plus invitation and password reset | Provider HTTP API; `react-email` 6 for templates |
| Push | `web-push` 4.0.0 with our own VAPID keys, sent by the worker; handler in the Serwist service worker | No outside account, no cost, and the message is encrypted up to the phone. 7 texts, one per `kind` | OneSignal: easier statistics, but one more company that gets staff data |
| SMS | A two-function interface and plain HTTPS to **one** provider. First choice: **Infobip**; see section 6 for what could change that | About 25 lines per provider, so a later change is cheap. The SDKs add nothing here: Twilio's is 17 MB, Infobip's last release is from 2023 (`npm view`). 4 texts: cancelled, times changed, assigned, asked again | Twilio |
| SMS length | `sms-segments-calculator` 1.3.1 | Counts what will be charged. Tested with accents, Cyrillic and long names [ran] | Own table of characters |
| PWA | Serwist 9.6.0 via `@serwist/turbopack` | Builds with Next 16 + Turbopack [ran] | Hand-written `sw.js` (viable: our needs are small) |
| Photos | **Not in v1** (phase 2) | Then: a Docker volume, `sharp`, and a route that checks login and company | S3-compatible bucket |
| Translation | next-intl 4.17, one file per area in `messages/en`, no locale in URLs | Text stays translatable at low cost | Own small dictionary |
| Testing | Vitest 5.1.2 (unit + real PostgreSQL), Playwright 1.66 (few key flows) | Constraints and RLS can only be tested on a real database, connected as `app` (the owner skips RLS), on the same `postgres:18` image as production | Testcontainers |
| Lint | ESLint **10.17** + `eslint-config-next` | ESLint 9 reached end of life on 2026-08-06 [search]. Version 10 runs and its rules report correctly [ran], but `npm install` warns because three plugins list only up to 9 | Biome 2.6, offered by `create-next-app`; also allows TypeScript 7 |
| Reverse proxy, TLS | Caddy 2 | Gets and renews certificates by itself; a config of a few lines | Traefik; nginx + certbot |
| Backups | Nightly `pg_dump -Fc`, encrypted offsite with restic | Simple to restore. Up to 24 h of data loss in the worst case | pgBackRest for point-in-time recovery |
| CI | GitHub Actions: lint, types, tests, build image, push to GHCR | Server never builds, so it can stay small | Build on the server |
| Logging | pino 10 JSON to stdout, Docker log rotation; two health addresses checked by an uptime monitor (section 8) | Enough for one server. A database error contains the names and emails that were being saved, so it must never reach a log. Our own logging is not enough: Next.js and Better Auth print errors themselves [ran]. See the rules in sections 3 and 4. Run PostgreSQL with `log_error_verbosity=terse` | Sentry or GlitchTip, later |

**Use npm 11 everywhere** (developer machines, CI, image build). With this package set, npm 10 writes a lock file that its own `npm ci` then rejects, because of an optional peer of `@hookform/resolvers`. npm 11.21 installs it cleanly, with only the ESLint peer warnings [ran].

## 3. Drizzle with hand-written SQL

Tested end to end [ran]:
- `drizzle-kit generate` made the tables and the `pgPolicy` row-level security (RLS) policy.
- `drizzle-kit generate --custom` made an empty migration, filled with an exclusion constraint and grants. A later `generate` reported no changes, so it does not fight the custom SQL.
- 20 simultaneous bookings of one unit: exactly 1 succeeded, 19 failed with error `23P01`. The app turns that code into "already booked for ...". Drizzle wraps the error, so `withCompany` reads `error.cause.code` and `error.cause.constraint`; the bulk, retire and archive rules fail with `23514` and a named constraint. Repeated 4 times.
- With the company set per transaction, company B saw none of A's rows and could not write one for A. A query with no company set returned nothing, even on reused pool connections.

```ts
export const withCompany = (companyId, userId, fn) =>
  db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.company_id', ${companyId}, true),
                                set_config('app.user_id', ${userId}, true)`) // true = this transaction only
    return fn(tx)
  })
```

Rules:
- **Two database roles.** `migrator` owns the tables. `app` is a plain login with no `BYPASSRLS`, a member of the schema's `eventapp_web` role; web and worker use it. If the app connects as the owner, RLS is skipped.
- **One entry point.** Business tables are read and written only through `withCompany`. RLS is the safety net, not the only check.
- **`withCompany` never lets a database error out as it is.** It catches it and throws a new error with only `code` and `constraint`, without the original as `cause`. Otherwise Drizzle puts all query values into the message and Next.js prints it: a test insert put a name, an email and a phone number in the server log. With the wrapper only `Error: db 23514` was printed [ran]. Queries outside `withCompany` need the same wrapper. A test forces a failing insert and searches the output for the test name.
- **SQL first.** The schema document's SQL is the first migration, and later changes are also hand-written (`drizzle-kit generate --custom`). That SQL ran unchanged this way on PostgreSQL 18.7, apart from removing its own `BEGIN`/`COMMIT` [ran]. Drizzle table files only give typed queries.
- Do not let Drizzle write the tables of that schema. In the test, `drizzle-kit pull` could not read the `tstzrange` columns and mixed up the column order of a composite foreign key [ran]. Use its output as a starting point and correct it by hand. Never use `drizzle-kit push`.
- Every save on an event starts with `app.start_change` and, if crew are affected, ends with `app.tell_crew`, which writes the messages. Put the pair in one helper, `saveEvent(eventId, fn)`. `withCompany` retries any transaction once on error `40P01` (deadlock). Bulk limits, simultaneous booking and who is told what are covered by the schema's own test script.
- Drizzle has no down-migrations. Undo with a new forward migration, and back up before each release.
- **Known upcoming cost:** Drizzle 1.0 is at rc.6 and drops the old relational query API for PostgreSQL [search]. Use the SQL-like `select().from().join()` style, not `db.query.*`, to keep that upgrade small.

Why not Prisma: besides the version conflict above, exclusion constraints and triggers would still be raw SQL. Version 8 is also days old.

## 4. Login and invitations

- Better Auth handles users, passwords, sessions and resets. **Our own tables** hold company, employee (with the role: owner, manager or employee) and invitation. An employee row with a linked login is the membership; there is no separate table.
- Not using Better Auth's organization plugin: accepting its invitations needs an already logged-in user with the matching email [docs]. Here sign-up is closed, so a new employee has no account yet, and employees must exist before they have a login.
- **Flow:** manager invites an employee record; the email holds a single-use token (only its hash is stored); the employee sets a password; the server creates the login and links it. The first owner is created by a command-line script.
- **Creating the login:** a second Better Auth instance with sign-up allowed, used only inside the accept step and never attached to a web address. Tested [ran]: public sign-up is refused, the second instance creates the login, short passwords and duplicate emails are refused, sign-in works.
- Not using the admin plugin for this: it needs five extra columns that our schema does not have, and its `createUser` accepted a 3-character password with the minimum set to 12 [ran].
- **Settings the requirements need:** `minPasswordLength: 12` (default 8), 30-day sessions (default 7; a page cannot renew the cookie, so `GET /api/me/events`, which every page asks for when it opens, renews cookie and session together), `revokeSessionsOnPasswordReset: true` (default off), and a background handler for the reset email, so that an existing account does not answer more slowly than an unknown one. Each needs a test. After a reset, also delete the person's rows in `push_subscriptions`: a lost phone must not keep receiving messages. A new password, by reset or in the profile, also deletes the other open reset links, which Better Auth leaves valid [ran]. A device comes back by itself at the next sign-in there.
- **Sign-in limit needs our own code.** Better Auth limits by IP address, not by account: guesses at one account from several addresses were not slowed [ran]. Calling `auth.api.signInEmail` from our own server code skips the limit completely [ran]. So the login form must use the `/api/auth` address, and we add a per-account counter (10 failures in 15 minutes) in our own table, `auth.login_attempts`.
- Creating the login and linking it are two separate transactions, so the accept step must be safe to retry. `app.find_invitation` tells the cases apart: if the email's login is already linked to a person, refuse; if it exists but is not linked, it is left over from a failed attempt, so delete it and create it again.
- **Its errors must be made safe where it reads the database.** Better Auth, better-call and Next.js each print what they catch, and a failed query holds the email or token it looked for [ran]. So `src/lib/auth.ts` turns every error of the database adapter into code and rule name, as `withCompany` does. `onAPIError.throw` hands unexpected errors to Next.js, and `src/instrumentation.ts` writes one line of our own for each. A browser test runs the built server without a database and searches everything it prints.
- **Nothing is kept about where someone signed in from.** A hook empties the IP address and browser of a new session. Ended sessions, reset links and counted sign-ins are deleted by the worker once a day, and with them the keys of saves after two days.
- Login tables sit outside RLS, because the company is unknown until after login. They hold no business data.
- **Requests from other addresses of our domain.** The login cookie is `SameSite=Lax`, so it also comes along from a page on `www.` of the same domain or on another port; such a page could answer shifts [ran]. Route handlers that use the login therefore go through `forOwnPages()`, which compares `Origin` with `APP_URL`. The route for actions is one of them. Better Auth checks it itself [ran].
- Role and membership are checked on the server for every request, with `app.companies_of_user(user id)`. No row means deactivated: refuse. In v1 there is at most one row. Deactivating an employee also deletes their sessions; the database deletes their push devices.
- **Passwords rather than emailed login links:** on iPhone a link opens outside the installed app, which keeps its own cookies [search]. A link login would not log in the app.

## 5. PWA on phones

| Fact | Source | What we do |
|---|---|---|
| iPhone push works only from iOS 16.4 and only when added to the Home Screen | [1] [2] | In Safari, show the "Add to Home Screen" steps instead of the push button. Email carries every message too |
| Permission must follow a tap. After "Don't Allow", iOS will not ask again | [2] [3] | Our own explanation and button first; never ask on page load |
| iPhone ends the subscription if a push arrives and no notification is shown | [11] | The handler always shows something, also for a message it cannot read |
| Chrome withdraws the permission from sites people rarely visit, but not from installed apps | [12] | Recommend installing on Android too |
| There is no automatic install prompt on iOS | [1] | Written steps with pictures |
| No Background Sync on iOS | [4] | Accept/decline needs a connection. Show a clear error; do not queue it |
| Home Screen app has separate storage; iOS 17.2+ copies cookies once at install | [5] [search] | Expect some employees to log in again after installing |
| Quota is up to 60% of disk, but the system can evict data; the 7-day cleanup rule effectively spares Home Screen apps | [6] [7] | Treat offline data as a cache only |

**v1 offline scope:** the employee's upcoming events, read-only, plus an offline page. One endpoint, `/api/me/events`, returns each confirmed event the person has a shift on: event times, location, notes, all shifts with name, times and crew names, the person's own answer per shift, and the gear list with gear times. Plus a timestamp for "Last updated". Never phone numbers, emails, manager-only notes or tentative events. It is cached network-first, erased at sign-out and when the app answers that nobody is signed in (not on any 401 or 403: a hotel network can send those), and ignored after 14 days. It is fetched again when the signal returns, without reloading the page. The offline page reads that saved copy and shows the events. Tested in Chrome with the server stopped: any address opened the offline page with both events [ran, with an earlier content of the saved copy: no shifts or answers yet].

Serwist settings that matter:
- Do not use its ready-made `defaultCache`, and set `cacheOnNavigation={false}` (it is on by default). Otherwise company pages are stored on the phone.
- **Add a `NetworkOnly` route for page navigations.** Serwist shows the offline page only for requests that match one of our routes. Without this route the phone showed the browser's own error page; with it, the offline page appeared [ran].
- **Fetch `/api/me/events` again when the service worker takes control** (`controllerchange`). Otherwise nothing is saved on the very first visit [ran].
- **Hand on a page only when all of it is there.** Serwist's own `NetworkOnly` stops counting once the headers have arrived, and nothing can replace a page that then stops in the middle: it stayed empty [ran]. Our strategy `WholePage` in `src/app/sw.ts` reads the page to the end first.
- **Treat every status above 500 on a page as no connection**, otherwise the proxy's bare error page takes the place of the app. Also 500 on the crew's pages if a copy is saved: that is what the app answers while only its database is away [ran].
- **Leave `/health` and `/health/messages` alone.** Their 503 says what is wrong, and the operator reads it in a browser.
- **Page data comes with status 200 even when the server failed** [ran]. So the error page itself (`src/app/error.tsx`) shows the saved copy on the crew's pages.
- **Limit the page data too** (requests with the header `RSC`), not only full loads: 10 seconds each. Without a saved copy the 10 seconds start again with every piece that arrives, because a slow page is then better than none. When the data does not come, Next.js loads the page fully and the offline page appears, so after about 20 seconds without any answer [ran].
- **Store the saved copy only if it can be read in full and is ours**: a hotel network can answer everything with its own page [ran].
- **The offline page asks for its own address, not `/health`,** and loads it only when all of it came in time. Otherwise a page that keeps failing would take the place of the saved shifts again and again.
- **Precache only the offline page, the files it names and two font files** (20 entries, 1.1 MB, instead of all 65). One missing file stops the whole installation. The browser caches the rest by itself.
- **Every save is a plain request with a 25-second limit, not a Server Action.** Next.js runs those one after the other and cannot give one up: without an answer, one tap holds back all later ones and the menu [ran]. 25 seconds is longer than Caddy waits for an app that restarts.
- **Every press of a button has a random key** (header `idempotency-key`). Chrome sends a request again by itself when the connection breaks before the answer, which made two events of one tap [ran]. The key is saved in the same transaction as the change (`saved_requests`), so the second one is refused as a whole. The app also remembers what it answered to a save for 10 minutes, in memory because some hold an invitation link, and gives the same one again, so that the page goes on as usual. After an attempt without an answer, the same press with the same input sends the same key. What the page merely knew (`asOf`, `allowed`) does not count as input here, because it can learn more between two presses. A new key is made once other input was sent about the same thing (yes, no, yes to one shift), or once something else was saved and the button is no longer on the screen: the page has then shown what is really saved.
- The key is required. That alone keeps pages of other domains out: a browser does not send such a header without asking the server first.
- **Back on Android closes a dialog through the browser's `CloseWatcher`**, not through an entry of our own in the history: Next.js drops a refresh that is under way when someone goes back, so a dialog that closes after saving would show old data (`app-router-instance.js`).
- Set `reloadOnOnline={false}`. It is on by default and reloads the page when the signal returns, which would lose a half-filled form.
- Set `useNativeEsbuild: true` so that only `esbuild` is needed.
- `npm audit` shows moderate warnings with no fix yet through Serwist (`semver`) and drizzle-kit (old `esbuild`). Both are build tools here and do not process user input. Recheck at build start.

Nothing was tested on a real iPhone; do that in the first build week, including push.

## 6. Messages: push, SMS, email

### Worker

One transaction per delivery. Each channel has its own loop, so a hanging mail server does not hold up an SMS [ran].

1. For each company (`app.company_ids()`, then `withCompany`), take **one** due row of this channel with `FOR UPDATE SKIP LOCKED`. This is query 5.14 of the schema document. One row, not ten, so that a crash repeats at most one send per loop. An advisory lock on channel, person and event then makes sure that two workers do not write to the same person at once. If something fails, log its code and go on with the next company.
2. Build the text from what is still true of the message (`app.live_changes`) and from what this person does not know yet about its shifts and the place (`app.untold`: the rule in FR-EVT-7). If another channel has already told it, this one says what it would have said without the others, unless it has said it itself in an earlier message. All this is worked out just before each send (`src/worker/read-message.ts`). Read the address, devices, place and current shift times now too. Old times and the names of deleted shifts come from the message itself. Text comes from the translation file.
3. Send with a 10-second limit while the row stays locked, store the outcome, commit. With `sent`, store what the text said: `told_until`, `told_shifts` and `told_place`. An email lists every shift, a push or SMS names one, the place counts only if the text has it, and an SMS too short for the new place counts for nothing.

| What happened | Row becomes |
|---|---|
| Accepted by the provider, or by at least one device | `sent` |
| Nothing in the message is true any more, the person's shift was moved back before they heard of it, this channel has said it in an earlier message, or an SMS is no longer urgent | `skipped`, `outdated` |
| Person deactivated | `skipped`, `inactive` |
| The message is older than 24 hours, for example because the worker was stopped | `failed`, `expired`, without sending |
| No email, phone or device | `skipped`, `no_address` or `no_device` |
| Never reached the provider (refused, address not found, connect timeout), HTTP 429 or 5xx, SMTP 4xx, or a wrong key of ours (401, 403) | `pending`, next try after 1, 2, 5, 15, 30 minutes, then hourly, or later if the provider says so. `failed` after 24 hours |
| **Sent, but no answer came** (timeout, connection cut): it may have been accepted | One more try. The second time in a row: `failed`, `<channel>_unknown` |
| Any other HTTP 4xx or SMTP 5xx, for example an impossible number or address | `failed` at once |
| An error in our own code while building or sending | `pending`, `<channel>_internal`, same retry times. The attempt must be counted, or this row blocks the channel for every company, for ever |
| Any row above except the first and "no answer came", if an earlier try got no answer, so the person may have heard of it | The same, with `unknown_` before the code, for example `unknown_outdated` or `unknown_email_451`. A later message then does not take it as never told |

- **A message can go out twice, but is not forgotten.** Killed between sending and saving, the worker sent that SMS again after the restart [ran]. A lost answer can repeat it once more. For urgent messages that is the better side to err on. Without the "no answer" row above, a test sent 29 copies of one SMS in 24 hours; with it, 2 [ran]. If the chosen provider drops duplicates by our own message id, use that.
- On Android and computers a repeated push replaces the first one, because it reuses the message id as `topic` and `tag`. On iPhone it may appear twice (open WebKit reports [23]); check this in the first build week. Email reuses the same `Message-ID`.
- On a normal stop the worker finishes the send in progress [ran]. The `app` role has `idle_in_transaction_session_timeout = '60s'` (section 8), so a frozen worker cannot hold a row for ever.
- `last_error` holds short codes such as `sms_429`, never the provider's text, which can contain a number or address.
- Removing the row lock or the lock in the report handler made the tests fail, as it should [ran].
- Tested with the current schema [ran]: a time change delayed past a cancellation, a request to someone taken off, a cancellation delayed past a restore and past a new confirmation, a worker stopped for days, and a message that cannot be built. In each case only what was still true went out, and nothing blocked other companies.

### Google calendars

A loop of its own in the same worker (`src/worker/calendars.ts`), so that a slow Google holds up no message.

- **What to send** is worked out by the database (`app.calendar_changes`: what should be there, compared with what we sent last). No change can be forgotten, and after any failure the next round carries on. With 200 calendars, 2,000 entries ahead and 60,000 past ones, looking for work took about 0.1 to 0.2 seconds a round [ran]; a round starts every 5 seconds.
- **No row stays locked while Google is asked**, unlike for messages. A round takes a calendar for 2 minutes by moving `next_attempt_at`, works for about 20 seconds at most and stores each step twice: as begun before Google is asked, as done after the answer. So a lost answer never leaves an entry that the app does not know of. If the worker dies, the calendar is due again after the 2 minutes. Sending an entry twice does no harm, because its id at Google is the id of the shift or event.
- **One gap:** if the worker dies in the moment after Google has made a new calendar, the person gets a second one and the first stays empty. With these permissions Google does not let us look for it.
- **What Google does not take** holds up nothing else: it is marked, and comes after everything that has not been tried yet. Three such answers in a row, other than "this is wrong" (400), end the round, because then Google itself is out of order.
- **Nothing to send:** each calendar still gets one question a day, which shows whether the permission holds and keeps it in use.
- **Permission gone:** the app stops asking and the person sees "Connect again". Everything else is tried again after 1, 2, 5, 15 and 30 minutes, then every hour.
- **Disconnecting** takes out what is ahead, then gives the permission back, but only if no other connection uses the same Google account: Google ends all of them together. After 24 hours without success the row is deleted anyway.
- **Busy times** are asked by `web` when a planner opens the form, for at most 4 seconds, and kept in memory for a minute. They are never stored.

Tested against a Google of our own that keeps calendars and entries; not against the real one.

### Push

- **Keys.** Create one VAPID pair per installation and back it up: if it is lost, every device must subscribe again. `web` needs only the public key and must read it at run time (`force-dynamic`), because images are built in CI [ran]. The contact address must be a plain `mailto:` or `https:` address, or Apple refuses with 403 [13].
- **Turning it on.** Button "Turn on notifications", then the browser's question, then `pushManager.subscribe`, then an upsert on `(company_id, endpoint)`. If the person said no, show where to change it in the phone's settings. On each later start the app sends its subscription again. That repairs expired ones and ones made with an old key; the browser event for this (`pushsubscriptionchange`) is not dependable on iPhone [search].
- **Accept only the four push services' addresses** (Google, Apple, Mozilla, Microsoft), when saving and when sending. The address comes from the browser; without this check a user could make our server call addresses inside the Docker network. 12 cases tested [ran].
- **Ended subscriptions.** On 404 or 410 delete that device; the others still count. On 403 keep them, because the fault is our key [ran], and alert the operator.
- **Sending.** Kept 24 hours for a phone that is off; `urgency: high` when `is_urgent`. At most 3,993 bytes of text [ran]; long shift lists are cut. The text can appear on a locked screen, so it holds event name and times, never notes or phone numbers.
- **Message format:** `{ "web_push": 8030, "notification": { "title", "body", "tag", "navigate" } }`. Our handler reads it everywhere, and iOS 18.4 and later can show it even without our handler [search]. `navigate` must be a full address.
- **Tapping** opens the event, or "My shifts" if the person no longer has a shift on it. The listener that switches an open window belongs in the root layout: placed on one page only, taps did nothing elsewhere [ran]. Addresses outside our own site are ignored [ran]. Without a signal, the offline page should open that event from the saved copy; not tested yet.
- **Signing out** deletes the row, ends the session and only then calls `unsubscribe()`: if signing out fails, push goes on.
- `web-push` 4 is new (November 2026), has named exports only (`import * as webpush`), and its type package is still for 3.6; our calls type-check with it [ran].

*Tested without contacting any push service [ran]:* the worked example in RFC 8291 and 300 random key sets decrypt correctly with separate code, the VAPID signature verifies, and the handler built by Serwist shows, replaces and opens messages in Chrome 159. Not tested: a real `subscribe()`, real phones, and a tap while the app is closed. The iPhone hint was only checked with an iPhone's browser name.

### SMS

```ts
interface SmsProvider {
  send(m: { to: string; text: string; reference: string }): Promise<Outcome>       // sent, retry, rejected, or unknown (no answer)
  readReport(url: string, headers: Headers, body: string): { reference: string; delivered: boolean }[] | null   // null: not genuine. Empty: nothing final yet
}
```

`SMS_PROVIDER` picks the implementation: `live`, `log` (development, writes to the console) or `off` (rows become `skipped`). We build one real provider, whichever account is approved first; a second one would never run.

| Provider [search] | Price per part, outgoing | Sender name | Delivery report | Note |
|---|---|---|---|---|
| **Infobip** | About EUR 0.004 to 0.35 by country. Germany 0.076, North Macedonia 0.089 (averages, November 2026; confirm in a quote) [14] | Free in most countries; often to be registered | Signed (HMAC), returns our reference | Pay as you go. No monthly fee found for SMS; confirm |
| Twilio | USD: Germany 0.112 [15], North Macedonia 0.201 [16] | Up to 11 characters; country list [17] | Signed, returns our reference | Best documented. EU data storage at no extra cost, by its own account |
| GatewayAPI | Public list per country [18]; figures not seen | Registration advised or required in some countries | Yes; signature not confirmed | European owner, EU hosting, no monthly fee |
| seven.io | About EUR 0.075 plus VAT for most of Europe; Serbia 0.347 (old copy of the list) [19] | Up to 11 characters | Yes, returns our reference; signature not confirmed | German |

**Why Infobip first:** the lowest price with a recent date in this comparison, signed reports, and it carries our own reference. **Not proven yet:** its request format is known from search extracts only. Check in the first test whether it answers HTTP 200 with a `REJECTED` status inside, for example when out of credit: that must become `failed`, not `sent`. The Twilio version sends exactly what Twilio's own SDK sends, and checks signatures the same way [ran], so it is the safe fallback; that code stays in the test project as a reference. Changing provider means one file and new settings.

**What it costs.** Example: 1,000 events a year with 12 shift assignments each, and one urgent SMS for every tenth assignment, is 1,200 SMS: about EUR 107 at 0.089 (price to be confirmed), or USD 241 at 0.201. Moving one event with 12 crew costs about EUR 1. The one-in-ten share is our guess.

**What depends on the country**

| Point | What to check |
|---|---|
| Registering the sender name | Rules are tightening: Austria (October 2026) blocks unregistered names, Spain (September 2026) replaces or blocks them, and Ireland is introducing similar rules [20]. Belgium does not allow names at all [17] |
| Price | Differs about 80 times between the cheapest and dearest country |
| Law | Usually consent and opt-out rules for advertising. Shift messages to one's own crew are not advertising, but whether an opt-out line is still needed is national law. We found no clear source: ask the provider or a lawyer |
| Alphabet | See "Length" below |

The company is in **North Macedonia** (decided by the owner). For it, sources disagree about registration: LINK Mobility (April 2026) calls it mandatory on all networks, BulkGate asks for company papers and 14 to 21 working days, while Twilio and Telnyx say none is needed [21]. Plan for registration. General names like "INFO" are blocked.

**Rules for v1**
- **One-way.** A sender name cannot receive replies, so "reply STOP" does not work. The person can remove their phone number in their profile, which stops SMS; say so beside the field and in the invitation. While SMS is off, the invitation does not mention it. Twilio requires telling people how to stop before the first message [17].
- **Phone numbers** are E.164 (`+`, country code, digits), already enforced by the database. Infobip wants them without the `+` [search]. In forms, `libphonenumber-js` 1.13 turns local numbers into this form, using `companies.country`.
- **Length and cost.** A provider charges per part: 160 characters in the basic GSM-7 alphabet (153 each if longer). **One** other character, such as Cyrillic, "š" or a long dash, switches the whole message to 70 (67 each) [22]. So: replace dashes, curly quotes and Latin accents, and cut the event name until the message fits one part, or two for other alphabets. Even the time range made by JavaScript's own formatter contains such a dash [ran].
- **What fits.** The first shift with its new time, then "+ 2 more", then a new place if it changed with the times. The event's name is cut first, then the place. Old times and full lists are in the email only. If even the fixed text does not fit, send a shorter fixed text with the link or phone number; never stop with an error.
- Example, 113 characters, one part: *Shift time changed for Summer Stage: now Fri 12 Mar 18:00-23:00. Please answer again: https://crew.example.com/me*
- Without a login there is no link but the company's contact phone, 110 characters: *Shift time changed for Summer Stage: now Fri 12 Mar 18:00-23:00, + 2 more. Please call Company A: +38970123456*
- **Delivery reports.** `POST /api/sms/report` checks the signature on the unchanged body, reads company and message id from our reference, and turns `sent` into `failed` when the operator could not deliver. **One request can hold many reports** (up to 100 at Infobip [search]); handle each in its own short transaction. Lock the row first in its own statement: a report that overtook our own commit was lost without that [ran]. Final states only; no new attempt, because the operator has already retried. At Infobip, signing must be switched on for this address in the account settings [search]. Set the provider's time limit to 4 hours (assumption), so an old alert does not arrive the next day.
- **What counts as reached.** An email accepted by the mail provider counts as read. A manager sees a failed SMS on the event page, not in "Needs attention", unless email and push failed too. If nothing got through, an urgent message appears after 10 minutes, while retries go on.
- **Limits against surprise bills.** At the provider: allow only the countries where crew have numbers, prepay or set a cap, and alert on a low balance. The database already refuses SMS for messages that are not urgent.

### Email

SMTP, one provider. Replies go to the company's contact email, if set. Set up SPF, DKIM and DMARC for the sending domain, or messages land in spam. Invitation and password-reset emails are sent directly by `web` and never stored in the queue, because it would then hold a usable link.

## 7. Architecture

```mermaid
flowchart LR
  B["Browser: owner, manager"] --> C
  P["PWA: employee"] --> C
  subgraph S["One server, Docker Compose"]
    C["caddy: HTTPS"] --> W["web: Next.js"]
    W --> D[("db: PostgreSQL 18")]
    K["worker: email, push, SMS, calendars"] --> D
    M["migrate: runs once per release"] --> D
    R["backup: nightly"] --> D
  end
  K --> E["Email provider"]
  K --> U["Push services: Apple, Google, Mozilla, Microsoft"]
  U --> P
  K --> T["SMS provider"]
  K --> G["Google, if switched on"]
  W -->|"sign-in, busy times"| G
  T -->|"delivery report"| C
  W -->|"invitation, password reset"| E
  R --> O["Offsite storage"]
```

**Message flow:** the change and one `notifications` row per person are saved in one transaction (`app.tell_crew`). Database triggers decide whether it is urgent and add the delivery rows: email and push always, SMS only if urgent. The app cannot add an SMS itself. The worker sends each row on its own (section 6). Nothing is written about a tentative event; confirming it writes the messages.

## 8. Compose services

| Service | Image | Notes |
|---|---|---|
| `caddy` | `caddy:2` | Only service with public ports (80, 443). Volume `caddy_data` keeps certificates |
| `web` | our image, `node server.js` | Role `app`. Settings: SMTP (invitations, resets), public VAPID key, key for checking SMS reports. Docker health check `/health`. Stop grace 30 s |
| `worker` | same image, `node worker.mjs` | Role `app`. Settings: SMTP. The only one with the private VAPID key and the key for sending SMS (with Twilio, `web` needs that key too, to check reports). Needs outgoing HTTPS and SMTP. Restarts by itself; stop grace 30 s |
| `migrate` | same image, `node migrate.mjs` | Role `migrator`. `web` and `worker` wait for it to succeed |
| `db` | `postgres:18` (pin the minor) | No public port. Mount the volume at **`/var/lib/postgresql`**; this path changed in version 18. Names sort by the Macedonian alphabet: the cluster is created with the ICU locale `mk`, because the default of the image mixes Ѓ with Г and Ќ with К. An image with another ICU version warns about this: then run `REINDEX DATABASE` and `ALTER DATABASE ... REFRESH COLLATION VERSION` |
| `backup` | `postgres:18` + restic | Role `migrator`, the table owner; the `app` role cannot dump everything. Started by host cron: `docker compose run --rm backup` |

- **Two health addresses, both watched by the uptime monitor.** `/health`: the app answers and reaches the database; Docker uses it too. `/health/messages`: 503 when a message should have left more than 5 minutes ago (`app.message_delay()`). The second catches a worker that is stopped or crashing, a refused account and a provider that is broken or not reached, which nobody would notice otherwise. A message that the provider asked us to send later does not count. It is separate so that a worker problem does not mark `web` as broken. Neither shows any data.
- Secrets go in an `.env` file on the server, readable by root only, never in git: database passwords, `BETTER_AUTH_SECRET`, SMTP, `VAPID_PRIVATE_KEY`, `SMS_API_KEY`, `SMS_REPORT_SECRET`, restic. Twilio signs reports with the sending key, so there both are the same. Not secret: `APP_URL` (the public address, for links, push, the SMS report address and as Better Auth's base URL; used by `web` and `worker`), `VAPID_PUBLIC_KEY`, `VAPID_SUBJECT`, `SMS_PROVIDER`, `SMS_SENDER`, and `SMS_BASE_URL` (Infobip) or `SMS_ACCOUNT_ID` (Twilio). Keep a copy of the file outside the server; the VAPID pair must survive a restore.
- **Database roles come first.** `db/init/01-roles.sh` creates `eventapp_web` (no login), `migrator` (owns the database) and `app` (member of `eventapp_web`, with `ALTER ROLE app SET idle_in_transaction_session_timeout = '60s'`) when the database is first created. A restore on a new server also needs them first: dumps do not contain roles, and without them the RLS policies are not restored.
- Server commands (create a company with its first owner, country and contact phone, erase a person, change a sign-in email) run as `migrator`: `docker compose run --rm migrate node create-company.mjs`.
- **A page left open during an update can still save**, because each action has a fixed address. `next.config.ts` gives every build a number, which each request carries. If an older page sends what the app no longer understands, the app keeps what was typed and asks the person to reload. The build needs no secret: `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` is only for Server Actions, and there are none.
- Every service gets log rotation (`max-size: 10m`, `max-file: 5`) and a memory limit.
- Local development runs only `db` in Docker, plus Mailpit to catch emails. SMS uses the `log` provider. Push works on `localhost` in a desktop browser, with the production build only, because `npm run dev` has no service worker; a phone needs an HTTPS address.
- **Backups:** keep 14 daily (as the requirements say) and everything from the last 3 days, so that a second backup on one day does not remove the first. Alert if one is missed. Do a real restore before launch and every 3 months.

## 9. Repo layout

One package, not a monorepo. What is where: "Where things go" in `development.md`.

The worker and the server commands are bundled as ES modules with a `createRequire` banner (`scripts/bundle.mjs`). Without it, they stop at start with "Dynamic require of 'tty' is not supported" [ran].

## 10. Server size

| | CPU | RAM | Disk |
|---|---|---|---|
| Minimum | 1 vCPU | 2 GB (+ 2 GB swap) | 20 GB |
| **Recommended** | 2 vCPU | 4 GB | 40 GB SSD |

- These are estimates. A near-empty app used 88 to 108 MB at rest and 147 to 222 MB after a few hundred to 1,500 requests. Its build peaked near 690 MB, which is why images are built in CI.
- A 2 vCPU / 4 GB server costs roughly EUR 6 a month at a budget host, before VAT (third-party price lists, October 2026 [8]). Check the live price.
- Also needed: a domain name, an email-sending account, a prepaid SMS account, offsite backup space.
- Some hosts block outgoing email ports; DigitalOcean blocks 25, 465 and 587 by default [9]. Check this before choosing.

## 11. Deliberately not used

| Not used | Reason |
|---|---|
| Redis, BullMQ, pg-boss | The `notification_deliveries` table and a small worker cover v1's only background job, sending messages |
| OneSignal, Firebase SDK | `web-push` reaches all browsers directly, without another account |
| SMS as a reply channel, WhatsApp, Viber | Answers are given in the app, or recorded by a manager |
| Automatic switch to a second SMS provider | Email and push already carry every message |
| MinIO | Community edition was archived in 2026 [10]. No files are stored in v1 |
| Kubernetes, Swarm, microservices | One server, one team |
| Separate API, tRPC, GraphQL | Only one client |
| Native apps | The PWA was the owner's choice |
| One database or schema per company | `company_id` + RLS is simpler and SaaS-ready |
| FullCalendar premium resource timeline | Needs a paid or copyleft licence. A plain availability list does the job in v1 |
| WebSockets, live updates | Refresh on focus is enough |
| Offline editing | iOS has no Background Sync, and conflicts are hard |
| Social login, SSO, billing, public sign-up | Outside v1 |

**Phase 2:** reminders, photos (`sharp`, a volume, added to the backup).

**Later, only when needed:** S3 bucket, point-in-time recovery, error tracking, second web instance, TypeScript 7, Drizzle 1.0.

## 12. Assumptions

- Reminders and equipment photos can wait for phase 2.
- All crew have phone numbers of North Macedonia (+389). For other countries, check price and sender registration again (section 6).
- Shift messages to crew are work messages, not advertising. This is not legal advice.
- An SMS not delivered within 4 hours is dropped by the provider; email and push remain.
- One SMS sender name for the installation. A name per company comes with SaaS.
- If the provider may have accepted a message but did not answer, one repeat is acceptable and more are not.
- A message still waiting after 24 hours is worthless and is not sent.
- Losing up to one day of data in a disaster is acceptable.
- Short downtime (under a minute) during updates is acceptable.

## 13. Sources

Package versions, peer ranges and dates: `npm view`, 2026-12-28. Node dates: https://github.com/nodejs/Release

1. https://nextjs.org/docs/app/guides/progressive-web-apps [docs]
2. https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados [search]
3. https://documentation.onesignal.com/docs/en/web-push-for-ios [search]
4. https://caniuse.com/background-sync [search]
5. https://developer.apple.com/videos/play/wwdc2023/10120/ (separate cookies). The iOS 17.2 copy comes from secondary pages only
6. https://webkit.org/blog/14403/updates-to-storage-policy/ [search]
7. https://webkit.org/blog/11338/cname-cloaking-and-web-privacy/ [search]
8. https://hostingsift.com/blog/is-hetzner-still-cheapest-vps-2026 [search]
9. https://docs.digitalocean.com/support/why-is-smtp-blocked/ [search]
10. https://pinggy.io/blog/minio_archived_self_hosted_s3_alternatives/ [search]
11. https://webkit.org/?p=16535 (Declarative Web Push) [search]
12. https://blog.google/chromium/automatic-notification-permission/ and press reports for the installed-app exception [search]
13. https://developer.apple.com/documentation/usernotifications/sending-web-push-notifications-in-web-apps-and-browsers [search]
14. https://www.infobip.com/pricing/sms , https://www.infobip.com/sms/pricing [search]
15. https://www.twilio.com/en-us/sms/pricing/de (November 2026; another copy says 0.094) [search]
16. https://www.twilio.com/en-us/sms/pricing/mk (undated; 0.140 reported for October 2025) [search]
17. https://help.twilio.com/articles/223133767 (countries), https://help.twilio.com/articles/223181348 (rules for sender names) [search]
18. https://gatewayapi.com/pricing/ , https://gatewayapi.com/eu-setup/ [search]
19. https://www.seven.io/en/full-sms-pricelist/ (copy about 4 years old), https://www.seven.io/en/prices/ [search]
20. https://www.linkmobility.com/news/austria-introduces-sms-sender-id-registration-from-1-october-2026 , https://support.app.sinch.com/hc/en-us/articles/15859424533647 (Spain), https://www.comreg.ie/sms-sender-id-registry/ [search]
21. https://docs.linkmobility.com/regulatory-guidelines/sender-id/north-macedonia , https://help.bulkgate.com/docs/en/text-sender-registration-north-macedonia.html , https://www.twilio.com/en-us/guidelines/mk/sms , https://support.telnyx.com/en/articles/6675034-macedonia-north-macedonia-sms-guidelines [search]
22. https://www.twilio.com/docs/glossary/what-sms-character-limit [search]
23. https://bugs.webkit.org/show_bug.cgi?id=258922 , https://bugs.webkit.org/show_bug.cgi?id=319860 [search]

- Next.js [docs]: https://nextjs.org/docs/app/guides/self-hosting , https://nextjs.org/docs/app/api-reference/config/typescript , https://nextjs.org/docs/app/api-reference/config/eslint (TypeScript 7 lint conflict)
- Drizzle [search]: https://orm.drizzle.team/docs/kit-custom-migrations , https://orm.drizzle.team/docs/rls , https://orm.drizzle.team/docs/latest-releases
- Prisma 8 [search]: https://www.prisma.io/changelog/2026-12-25
- Better Auth: https://better-auth.com/docs/plugins/organization [docs], https://better-auth.com/docs/plugins/admin [docs], https://better-auth.com/blog/authjs-joins-better-auth [search]
- ESLint support dates [search]: https://eslint.org/version-support/
- Serwist: https://serwist.pages.dev/docs/next/turbo (not reachable; package source read instead)
- FullCalendar: MIT licence read in the package; https://fullcalendar.io/docs/timeZone [search]
- PostgreSQL image [docs]: https://github.com/docker-library/docs/blob/master/postgres/README.md
- Caddy [docs]: https://caddyserver.com/docs/automatic-https
- pgBackRest, archived April 2026 and revived in May [search]: https://pgbackrest.org/news.html
