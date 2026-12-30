# Database schema

PostgreSQL 16 or newer. Files in this folder:

- `schema.sql`: the full schema, runs on an empty database
- `run-tests.sh` with `tests-setup.sql`, `tests.sql` and `tests-load.sql`: 411 checks, including simultaneous sessions and random load. Six parts run side by side, each in its own throwaway database, in under a minute. `./run-tests.sh rules` runs one part. Needs a superuser connection

Tested on PostgreSQL 18.7, the version planned for production, and on 16.16: all checks pass on both.

**In short:** 21 business tables and 1 small one against saving twice, plus 4 that belong to the login library and 1 small table for the sign-in limit. The database itself refuses to double-book the gear of confirmed events or to mix two companies' data, even if the application code has a bug.

## 1. Diagram

```mermaid
erDiagram
  companies ||--o{ employees : has
  companies ||--o{ equipment_items : owns
  companies ||--o{ events : runs
  auth_users |o--o{ employees : "logs in as"
  employees ||--o{ invitations : "invited by link"
  employees ||--o{ push_subscriptions : "devices"
  equipment_categories |o--o{ equipment_items : groups
  equipment_items ||--o{ equipment_units : "individual: has"
  events ||--o{ event_shifts : "crew times"
  event_shifts ||--o{ shift_assignments : "crew"
  employees ||--o{ shift_assignments : "works"
  shift_assignments ||--o{ crew_overlap_confirmations : "2 per confirmed overlap"
  events ||--o{ event_units : "gear lines"
  equipment_units ||--o{ event_units : "booked in"
  events ||--o{ event_bulk_items : "gear lines"
  equipment_items ||--o{ event_bulk_items : "bulk: booked in"
  events ||--o{ notifications : about
  employees ||--o{ notifications : receives
  notifications ||--|{ notification_deliveries : "one per channel"
  companies ||--o{ teams : has
  teams ||--o{ team_members : "people, leaders"
  employees ||--o{ team_members : "is in"
  events ||--o{ event_teams : "worked by"
  teams ||--o{ event_teams : "works on"
  employees ||--o{ calendar_connections : "Google Calendar"
  calendar_connections ||--o{ calendar_entries : "as last sent"
  companies ||--o{ audit_log : records
  companies ||--o{ saved_requests : "saved once"

  companies { uuid id PK
    text name
    text time_zone
    int default_prep_minutes
    int default_return_minutes
    int urgent_notice_hours "default 48"
    text country "two letters"
    text contact_phone
    text contact_email }
  employees { uuid id PK
    uuid company_id FK
    text user_id FK "null = no login"
    text role "owner, manager, employee"
    text full_name
    text email
    text phone "with country code"
    timestamptz deactivated_at
    boolean sees_only_teams "managers only" }
  equipment_items { uuid id PK
    uuid company_id FK
    text item_group "musical, miscellaneous"
    text name
    text tracking "individual, bulk"
    int bulk_quantity "bulk only"
    timestamptz archived_at }
  equipment_units { uuid id PK
    uuid item_id FK
    text asset_label
    text serial_number
    text condition "good, worn, damaged"
    text status "in_service, out_of_service, retired" }
  events { uuid id PK
    uuid company_id FK
    text name
    text location_name
    text time_zone
    timestamptz starts_at
    timestamptz ends_at
    timestamptz gear_out_at "default for its lines"
    timestamptz gear_back_at "default for its lines"
    text status "tentative, confirmed, cancelled"
    timestamptz called_off_at
    int version
    tstzrange gear_window "generated" }
  event_shifts { uuid id PK
    uuid event_id FK
    text name
    timestamptz starts_at
    timestamptz ends_at
    tstzrange period "generated" }
  shift_assignments { uuid shift_id PK
    uuid employee_id PK
    uuid event_id FK
    text duty
    text response "pending, accepted, declined"
    timestamptz asked_at "null = not told yet"
    text asked_because
    timestamptz responded_at }
  crew_overlap_confirmations { uuid employee_id PK
    uuid shift_id PK
    uuid other_shift_id PK
    tstzrange period "as confirmed"
    tstzrange other_period "as confirmed"
    uuid confirmed_by FK }
  event_units { uuid id PK
    uuid event_id FK
    uuid unit_id FK
    timestamptz own_gear_out_at "null = event's"
    timestamptz own_gear_back_at "null = event's"
    tstzrange event_window "copy"
    text event_status "copy"
    tstzrange booked_window "generated" }
  event_bulk_items { uuid id PK
    uuid event_id FK
    uuid item_id FK
    int quantity
    timestamptz own_gear_out_at "null = event's"
    timestamptz own_gear_back_at "null = event's"
    tstzrange event_window "copy"
    text event_status "copy"
    tstzrange booked_window "generated" }
  push_subscriptions { uuid id PK
    uuid employee_id FK
    text endpoint
    text p256dh
    text auth }
  notifications { uuid id PK
    uuid event_id FK
    uuid employee_id FK
    text kind
    timestamptz shift_starts_at
    boolean is_urgent "set by trigger"
    jsonb data
    timestamptz handled_at }
  notification_deliveries { uuid notification_id PK
    text channel PK "email, push, sms"
    text status "pending, sent, failed, skipped"
    int attempts
    timestamptz next_attempt_at
    uuid[] told_shifts "what the text said" }
  teams { uuid id PK
    uuid company_id FK
    text name }
  team_members { uuid team_id PK
    uuid employee_id PK
    boolean is_leader }
  event_teams { uuid event_id PK
    uuid team_id PK }
  calendar_connections { uuid id PK
    uuid employee_id FK
    text kind "personal, company"
    text google_sub
    text google_email
    text refresh_token "encrypted"
    boolean shares_busy
    text calendar_id "null until made"
    text calendar_label "name and time zone it has"
    timestamptz ended_at
    timestamptz refused_at }
  calendar_entries { uuid connection_id PK
    uuid subject_id PK "shift or event"
    text content_hash
    timestamptz ends_at }
  saved_requests { text user_id PK
    uuid key PK
    timestamptz created_at }
```

Every table except `companies` also has `company_id`. The diagram leaves out some columns.

## 2. Tables

| Table | Purpose |
|---|---|
| `companies` | One row per company: default time zone, default preparation and return minutes, `urgent_notice_hours` (how close to a shift a new assignment also goes by SMS), the country (turns local phone numbers into international ones) and a contact phone and email. Crew without a login are asked to call that phone, because nobody can reply to an SMS |
| `employees` | Every person, the owner included, with their role. **It is also the membership:** if `user_id` is set, that login may enter this company. One table fewer, and past assignments stay when someone gets a login later |
| `invitations` | Single-use link, 7 days. Only a hash of the token is stored. One open invitation per person: to send a new one, set `revoked_at` on the old one first, even if it has expired. Deactivating the person or changing their email or role revokes it automatically |
| `equipment_categories` | The company's own list, optional on an item |
| `equipment_items` | A kind of equipment. `tracking` says whether stock is counted by units or by `bulk_quantity` |
| `equipment_units` | One physical piece: label, serial number, condition, status |
| `events` | Name, place, time zone, event times, default gear times, status. `called_off_at` is set when it is called off while gear is still out: it stays confirmed until the gear is back, but never takes place |
| `event_shifts` | A named working time on an event, for example "Stage set-up". May lie outside the event's gear times |
| `shift_assignments` | A person on a shift, their duty and their own answer to that shift. `asked_at` is empty until the person is asked; `asked_because` gives the reason, for the "time changed" mark. To move someone to another shift, delete and insert: a yes cannot be carried over |
| `crew_overlap_confirmations` | A manager accepted that one person is on two overlapping shifts. One row per person and pair, with both shift times as they were. If either shift moves, the row no longer matches and the overlap counts as unconfirmed again |
| `event_units` | Gear lines: a specific unit on an event |
| `event_bulk_items` | Gear lines: a quantity of a bulk item on an event |
| `push_subscriptions` | One browser or installed app that agreed to receive push messages. A person can have several |
| `notifications` | One message about an event to one person. Stores values, not finished text, so it can be translated. Invitation and password-reset emails never go here, because the queue would then hold a usable link |
| `notification_deliveries` | The sending queue: one row per message and channel, each with its own status, attempts and next try |
| `teams`, `team_members` | Named groups of people. A person can be in several, and a team can have several leaders (`is_leader`). `employees.sees_only_teams` limits a manager to the teams they are in. It is a switch of its own, so that leaving the last team shows such a manager nothing, not everything |
| `event_teams` | The teams that work on an event. Decides which team leaders and limited managers see it |
| `calendar_connections` | Permission to write into one Google account: a person's own shifts, or the company calendar. The app ends one by setting `ended_at`; the worker then empties the calendar, gives the permission back and deletes the row |
| `calendar_entries` | What stands in a Google calendar, as last sent. `app.calendar_changes($connection)` compares it with what should stand there, so no code has to remember to report a change. The worker marks a row before it asks Google and again after the answer, so an answer that is lost leaves a difference, never a wrong record |
| `audit_log` | Who changed what on events, shifts, crew, gear and people. Written by triggers; the app can only read it. This is how "who changed it, and when" (NFR-11) is kept; v1 has no screen for it |
| `saved_requests` | The key of each press of a button that saved something, in the same transaction as the change. When the same press arrives again, its key is refused and the whole transaction with it. The worker deletes keys after two days |
| `auth.users`, `sessions`, `accounts`, `verifications` | **Owned by the login library** (a stand-in shaped like Better Auth's tables). Generate the real ones with the library. Our tables only refer to `auth.users(id)` |
| `auth.login_attempts` | Ours. Failed sign-ins per address, for the limit of 10 in 15 minutes |

**Messages.** Every save on an event has the same frame: `app.start_change` first, then the changes, then `app.tell_crew` (query 5.10). `start_change` locks the event and returns what the crew know so far. `tell_crew` compares that with the new state and writes at most one message per person, listing everything that changed for them. So there is one place that decides who is told what, not one recipe per kind of save.

| `kind` | Sent when | Urgent (SMS too) |
|---|---|---|
| `cancelled` | The event is cancelled, or a whole shift is deleted | Always |
| `times_changed` | A shift's times change, also while it is running | Always |
| `assigned` | Put on a shift of a confirmed event, or the event is confirmed | If the shift starts within `urgent_notice_hours` |
| `asked_again` | A manager asks again, or a restored event is confirmed again | Same |
| `removed` | Someone is taken off a shift | Never |
| `location_changed` | The place changes | Never |
| `declined` | To the manager: an employee said no. Written by query 5.9 | Never |

- **Several changes in one save:** `kind` is the first that applies, in the order of this table. So an SMS is never lost because something less important changed too.
- **`data`** holds only what can no longer be read later: per shift its id, what changed, its name and times before the save, with `old_time_zone` if the event's time zone changed too (show the old times in that zone), and whether their yes was undone, plus the old place. Current times and names are read when sending.
- **Nothing is sent** about a tentative event or a shift that is over (both before and after the change), or to inactive people. One exception: someone who has not heard yet that a shift was moved into the past, and is taken off it now, is told. Only people who had been asked and had not declined hear about a change or cancellation.
- **Outdated messages.** A retry can come hours later. `app.live_changes` returns the part of a message that is still true, or NULL. The worker calls it just before each send. Example: the time changes while the SMS provider is down, then the event is cancelled. When the provider is back, only the cancellation goes out. If the event was restored and confirmed again meanwhile, "cancelled" is dropped instead.
- **What someone still has to be told.** `app.untold($employee, $event)` compares what they know with what is true, by the rule in FR-EVT-7 of the requirements: one row per shift with a change they have not heard of, and one for the place. It is the only place with this rule. The worker, "Needs attention" (query 5.13) and `app.tell_crew` all ask it. It relies on what each delivery stores when it is `sent`: `told_shifts` and `told_place` (what the text named; if none named the place, they know the one of the time when they first heard) and `told_until` (the last message to this person or change of the event that the text took into account, because a retry says what is true by then). `shift_assignments.answered_at` keeps the last answer when a change undoes it. The place they know is read from the audit log, because a new place is not always told: not while the event is tentative, not after a no.

A trigger decides `is_urgent` and adds the delivery rows: `email` and `push` always, `sms` only if urgent. `shift_starts_at` holds the start of the earliest shift concerned; it is required for `assigned` and `asked_again`. A delivery is `pending`, then `sent` (accepted by the provider), `failed` (given up after 24 hours) or `skipped` (outdated, or nowhere to send it).

The view `event_equipment` merges both kinds of gear line into one list, with the times that count, and marks units that need replacing.

## 3. How gear booking works

**Three windows on each gear line.** `event_window` and `event_status` are a **copy** of the event, because a constraint can only look at its own table. The copy is part of the foreign key to `events`, with `ON UPDATE CASCADE`, so PostgreSQL updates it whenever the event changes and re-checks every rule. The copy cannot be wrong: the foreign key would reject it. The line's own times are empty or both set. `booked_window` is generated: own times if set, else the event's. It is the only window the rules look at.

**Status.** Only lines with `event_status = 'confirmed'` take part in the rules. So confirming is one `UPDATE` of the event: every line is checked, and if one does not fit, nothing changes. A cancelled event returns to tentative, and a confirmed one can only be cancelled. That leaves one way into "confirmed", and crew are never left with a yes to an event that silently became uncertain.

**Decisions on own gear times**

| Question | Decision | Why |
|---|---|---|
| Must they lie inside the event's gear times? | No. The app only points it out | The event's times are the *usual* ones. If they had to cover the exceptions, one PA leaving on Friday would force Friday on every other line. A replacement or an early return also has no natural relation to them |
| May the same unit or item be on one event twice? | Yes, with different times. A unit's lines may not overlap; overlapping bulk quantities add up | Out Friday, home Saturday, out again Sunday. Also makes a replacement on a running event possible, with no second event |
| Can only one of the two times be set? | No, both or none | A half-set line could turn upside down when the event moves |

An identical line twice is refused, on tentative events too, so a double click does no harm.

**Moving a whole event** changes the event, the own-times lines and the shifts, in several statements. Halfway, a line that has moved can collide with one that has not. The two rules that compare lines (`event_units_no_double_booking` and the bulk rule) are therefore `DEFERRABLE`: normally they are checked after each statement, and `SET CONSTRAINTS ALL DEFERRED` postpones them to the end of the transaction. They cannot be skipped, only postponed (query 5.5).

Windows include their start but not their end. Gear back at 18:00 can go out again at 18:00.

**Bulk uses the peak, not the sum.** Stock 10, event A has 6 from 09:00 to 12:00, event B has 6 from 13:00 to 16:00. An event from 09:00 to 16:00 can take 4, because at most 6 are out at any moment. `app.bulk_peak()` walks through starts and ends in time order and keeps the highest running total.

**Why a booking names specific units, not "any 2 of this model".** Counting is not enough once some bookings name a unit. Example with 2 units: unit 1 is booked Monday, unit 2 is booked Wednesday, and someone wants "any 1" from Monday to Wednesday. One unit is free on each day, so a count says yes, but no single unit is free for all three days. Instead, the user types "2" and the app picks two free units (query 5.4). The effort for the user is the same.

## 4. Rules and where they are enforced

| Rule | Enforced by |
|---|---|
| A record can only refer to records of its own company | Composite foreign keys `(company_id, …)` |
| A company only sees its own rows | Row-level security (RLS) |
| **Gear** | |
| A unit is never in two overlapping lines of confirmed events | Exclusion constraint `event_units_no_double_booking` |
| Booked bulk quantity never exceeds stock, now or later | Constraint trigger, name `bulk_stock_not_exceeded`; locks the item row |
| Stock cannot drop below the booked peak from now on; a booked bulk item cannot be archived | Same rule, checked on the item (archived counts as stock 0) |
| No line or stock above 100,000 pieces, so that a typing error on one plan cannot break the sums of others (the number is an assumption) | Checks on both tables |
| Move, confirm and cancel carry the gear lines along, all or nothing | Foreign key with `ON UPDATE CASCADE` |
| A new line on a confirmed event, confirming, or bringing back a line that was over, needs units in service | Trigger `event_units_unit_bookable` |
| A past booking cannot be moved to the future with a unit that was retired or archived since | Same trigger |
| A unit can go out of service while booked, but cannot be retired or moved to an archived item | Trigger `equipment_still_booked`; the view flags the first case. Tentative events do not count as booked |
| Own gear times: both or none, in order; the same line not twice | `event_units_own_times_in_order`, `event_units_line_not_repeated`, and the same names with `event_bulk_items_` |
| Units only under individual items, quantities only for bulk items, no switching once used | Foreign key that includes `tracking` |
| **Events and crew** | |
| Gear out ≤ start < end ≤ gear back; shift start < end | `events_times_in_order`, `event_shifts_times_in_order` |
| Confirmed cannot become tentative; cancelled cannot jump to confirmed | Trigger `events_status_step` |
| An event that was called off is never restored, starts no later and gets no shift that is not over; its gear times can still change, and cancelling frees the gear | `events_called_off`: a check, and triggers on `events` and `event_shifts` |
| One person once per shift | Primary key |
| Nobody is asked while the event is tentative; everyone not declined is asked when it is confirmed, except for shifts already over | Triggers `ask` maintain `asked_at` |
| Changing a shift's times sets that shift's yes answers back to pending, unless it has started before and after. If a shift that was over is not over any more, those never asked are asked, and anyone deactivated since is declined | Trigger `ask` on `event_shifts` |
| Restoring sets every yes back to pending and nobody counts as asked, except for shifts already over | Trigger `ask` on `events` |
| No yes while the event is tentative | `shift_assignments_asked_before_yes` |
| A yes cannot move to another shift or person | The app role may not update those columns |
| **Messages** | |
| No message about a tentative event; no message without its list of changes | Trigger `notifications_not_while_tentative`, check `notifications_list_changes` |
| Email and push for every message, SMS only if urgent | Triggers; the app role cannot add delivery rows or mark a message urgent |
| Phone number in international form | `employees_phone_international`, `companies_phone_international` |
| **Other** | |
| At least one active owner with a login; one login once per company | Trigger `company_keeps_an_owner`, unique constraint |
| Team names are unique, whatever their capitals; nobody is in a team twice | `teams_name_key`, primary key |
| Only managers can be limited to teams | `employees_only_managers_are_limited`: set the switch off in the same update as a new role |
| One Google calendar per person, one per company | Partial unique indexes on `calendar_connections` |
| Deactivating a person ends their calendars; the company calendar ends with its owner's role | Trigger `close_access` |
| Time zone is `UTC` or a real `Area/City` name | Check on `events` and `companies`. Offsets like `UTC+3` are refused: PostgreSQL would read that one as 3 hours behind UTC |
| Two people editing one event | App: `UPDATE … WHERE id = $1 AND version = $2`; 0 rows means "reload". Shifts and own gear times: compare with the old times in the same way (query 5.5) |
| **App only, on purpose** | Role permissions; what limited managers and team leaders see and may do (`src/db/scope.ts`); crew overlap warning; hiding tentative events from employees; read-only after closing or while cancelled; no assigning deactivated people; gear back not earlier than now; time limits for cancelling and restoring; declining the shifts ahead of a person who is deactivated; which shifts and own times move along with an event; local times skipped or repeated when clocks change; calling `app.start_change` and `app.tell_crew`. Each needs its own test |

**What the app must do**

- **Start every save on an event with `app.start_change($event)`**, whatever it changes: details, times, status, gear, shifts or crew. Stop if the status it returns does not allow the change. If crew are affected, end with `app.tell_crew`. Without the first call, a shift could be moved at the same moment as someone is assigned to it, and that person would never hear of the new times.
- An employee's answer does not need it (query 5.9). Neither does a change to stock or units, unless it takes several statements: then start with `SELECT app.lock_gear();`.
- Keep transactions short (nothing is sent inside), and **retry any transaction once on error `40P01`** (deadlock).
- Map the constraint names above to friendly messages. Always run `app.gear_clashes` first to show details; the constraints are the safety net.
- Use the default transaction level, READ COMMITTED. Bookings in a stricter level are refused, because the checks would read old data.
- Work out moved times on the local clock of the event's time zone, so that 08:00 stays 08:00 when clocks change in between, and send the resulting times. Which times stay where they are is in FR-EVT-4 of the requirements.

**Taking turns.** Gear changes and event saves of one company run one after another, a few milliseconds each. `app.start_change` takes that turn with `app.lock_gear()`; triggers do it for single statements on gear. The gear rules hold without it; it prevents deadlocks, and keeps the list from `app.gear_clashes` true until the commit. The test script runs the random load both ways: with turns nothing deadlocks; without turns some changes do, and still no rule is broken.

## 5. Important queries

Run after the company is set (section 7). Names starting with `$` are values from the app. The test script runs every query below.

```sql
-- 5.1 Free units of a model from $out to $back. wanted: also on a tentative event at that time
SELECT u.id, u.asset_label, EXISTS (SELECT FROM event_units w WHERE w.unit_id = u.id
    AND w.event_status = 'tentative' AND w.event_id IS DISTINCT FROM $event AND w.booked_window && tstzrange($out, $back)) AS wanted
FROM equipment_units u JOIN equipment_items i ON i.id = u.item_id AND i.archived_at IS NULL
WHERE u.item_id = $unit_item AND u.status = 'in_service'
  AND NOT EXISTS (SELECT FROM event_units b WHERE b.unit_id = u.id
    AND (b.event_status = 'confirmed' OR b.event_id = $event) AND b.booked_window && tstzrange($out, $back));

-- 5.2 Pieces of a bulk item that can still be added to $event. free: hard limit; free_if_all: if every tentative event goes ahead
SELECT s.stock - app.bulk_peak(i.id, w.span, $event) AS free, s.stock - app.bulk_peak(i.id, w.span, $event, true) AS free_if_all
FROM equipment_items i
CROSS JOIN LATERAL (SELECT CASE WHEN i.archived_at IS NULL THEN i.bulk_quantity ELSE 0 END AS stock) s
CROSS JOIN (SELECT tstzrange($out, $back) * tstzrange(now(), NULL) AS span) w
WHERE i.id = $item;

-- 5.3 Everything wrong with an event's gear, judged as if it were confirmed: warnings, and what blocks confirming
SELECT * FROM app.gear_clashes($event);
--   booked, too_few      block confirming, and moving a confirmed event
--   not_in_service       blocks confirming; on a confirmed event the unit only counts as out of service
--   also_tentative       never blocks: a tentative event wants the same gear

-- 5.4 "Add any 2" with the event's times: lock first, as its own statement, so the pick sees the latest bookings
SELECT app.start_change($event);
INSERT INTO event_units (company_id, event_id, unit_id)
SELECT e.company_id, e.id, u.id FROM events e JOIN equipment_units u ON u.item_id = $unit_item
JOIN equipment_items i ON i.id = u.item_id AND i.archived_at IS NULL
WHERE e.id = $event AND u.status = 'in_service' AND NOT EXISTS (SELECT FROM event_units b WHERE b.unit_id = u.id
    AND (b.event_status = 'confirmed' OR b.event_id = e.id) AND b.booked_window && e.gear_window)
ORDER BY u.asset_label LIMIT 2;          -- fewer than 2 rows inserted: roll back and say how many are free

-- 5.5 Move or edit an event: any mix of times, place, gear lines and shifts. All or nothing
BEGIN;
SELECT app.start_change($event) AS before;                 -- locks; returns what the crew know so far
SET CONSTRAINTS ALL DEFERRED;
UPDATE events SET starts_at = $start, ends_at = $end, gear_out_at = $out, gear_back_at = $back
WHERE id = $event AND version = $version;                  -- 0 rows: someone else saved first, reload
UPDATE event_units SET own_gear_out_at = $out, own_gear_back_at = $back                    -- each line with own times;
WHERE id = $line AND own_gear_out_at IS NOT DISTINCT FROM $old_out                         -- event_bulk_items the same way
  AND own_gear_back_at IS NOT DISTINCT FROM $old_back;                                     -- 0 rows: reload
UPDATE event_shifts SET starts_at = $start, ends_at = $end                                 -- each shift
WHERE id = $shift AND starts_at = $old_start AND ends_at = $old_end;                       -- 0 rows: reload
--   Move event only. Shifts and own-times lines the form did not show would be left behind: any row means reload
SELECT id FROM event_shifts WHERE event_id = $event AND id <> ALL ($shown)
UNION ALL SELECT id FROM event_units WHERE event_id = $event AND own_gear_out_at IS NOT NULL AND id <> ALL ($shown)
UNION ALL SELECT id FROM event_bulk_items WHERE event_id = $event AND own_gear_out_at IS NOT NULL AND id <> ALL ($shown);
SELECT * FROM app.gear_clashes($event) WHERE problem IN ('booked', 'too_few');
--   any row on a confirmed event: ROLLBACK and show them. On a tentative event they are warnings; it may be saved
SELECT app.tell_crew($event, $before);                     -- number of people told
SET CONSTRAINTS ALL IMMEDIATE;                             -- safety net: checks now, with a named error
COMMIT;
--   Preview: the same, always ending in ROLLBACK. It also shows how many people would be told.

-- 5.6 Before assigning $employee to $shift: shifts that overlap, on this event or another
SELECT o.name, o.starts_at, o.ends_at, e.name AS event_name, e.status
FROM event_shifts me
JOIN shift_assignments a ON a.employee_id = $employee AND a.shift_id <> me.id AND a.response <> 'declined'
JOIN event_shifts o ON o.id = a.shift_id AND o.period && me.period
JOIN events e ON e.id = o.event_id AND e.status <> 'cancelled'
WHERE me.id = $shift;

-- 5.7 Overlaps nobody has confirmed ("Needs attention"). Confirmed events only
WITH busy AS MATERIALIZED (             -- first mark shifts that start before an earlier one of the same person ends
  SELECT a.employee_id, s.id AS shift_id, s.event_id, s.period,
         max(s.ends_at) OVER (PARTITION BY a.employee_id ORDER BY s.starts_at, s.id
                              ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) > s.starts_at AS clashes
  FROM shift_assignments a JOIN event_shifts s ON s.id = a.shift_id AND s.ends_at > now()
  JOIN events e ON e.id = s.event_id AND e.status = 'confirmed'
  WHERE a.response <> 'declined')
SELECT y.employee_id, x.event_id, x.shift_id, y.event_id AS other_event_id, y.shift_id AS other_shift_id
FROM busy y JOIN busy x ON x.employee_id = y.employee_id AND x.period && y.period
                       AND (lower(x.period), x.shift_id) < (lower(y.period), y.shift_id)
WHERE y.clashes AND NOT EXISTS (SELECT FROM crew_overlap_confirmations c WHERE c.employee_id = y.employee_id
  AND (c.shift_id, c.period, c.other_shift_id, c.other_period)
      IN ((x.shift_id, x.period, y.shift_id, y.period), (y.shift_id, y.period, x.shift_id, x.period)));

-- 5.8 Confirm the overlap of shifts $s1 and $s2 (after both assignments are saved)
INSERT INTO crew_overlap_confirmations
  (company_id, employee_id, shift_id, other_shift_id, period, other_period, confirmed_by)
SELECT x.company_id, $employee, x.id, y.id, x.period, y.period, $manager
FROM event_shifts x, event_shifts y WHERE x.id = least($s1, $s2) AND y.id = greatest($s1, $s2)
ON CONFLICT (company_id, employee_id, shift_id, other_shift_id) DO UPDATE
  SET period = excluded.period, other_period = excluded.other_period,
      confirmed_by = excluded.confirmed_by, confirmed_at = now();

-- 5.9 Employee answers one shift, in one transaction. The locks must come first: folded into the UPDATE as
-- conditions, a move or a deactivation happening at that moment is missed and a yes counts that should not.
SELECT id FROM employees WHERE id = $employee AND deactivated_at IS NULL FOR SHARE;   -- no row: refuse
SELECT s.starts_at, s.ends_at, e.status, e.location_name, e.location_address FROM events e JOIN event_shifts s ON s.event_id = e.id WHERE s.id = $shift FOR SHARE;
--   times or place differ from what the page showed, the shift is over, or status is not confirmed: refuse and show the new state
UPDATE shift_assignments SET response = $answer, responded_at = now(), responded_by = $employee
WHERE shift_id = $shift AND employee_id = $employee;

--   declined: tell the manager who assigned them; all other owners if that is the person themselves or no longer an active owner or manager
INSERT INTO notifications (company_id, event_id, employee_id, kind, data)
SELECT a.company_id, a.event_id, m.id, 'declined', jsonb_build_object('employee_id', a.employee_id,
       'changes', jsonb_build_array(jsonb_build_object('shift_id', a.shift_id, 'change', 'declined')))
FROM shift_assignments a JOIN employees m ON m.id <> a.employee_id AND m.role <> 'employee' AND m.deactivated_at IS NULL
WHERE a.shift_id = $shift AND a.employee_id = $employee AND a.response = 'declined'
  AND (m.id = a.assigned_by OR m.role = 'owner' AND NOT EXISTS (SELECT FROM employees x
       WHERE x.id = a.assigned_by AND x.id <> a.employee_id AND x.role <> 'employee' AND x.deactivated_at IS NULL));

-- 5.10 Confirm. The list comes before the UPDATE, which would stop at the first problem and name only that one
BEGIN;
SELECT app.start_change($event) AS before;
SELECT * FROM app.gear_clashes($event) WHERE problem <> 'also_tentative';                  -- any row: ROLLBACK, show them all
UPDATE events SET status = 'confirmed' WHERE id = $event AND version = $version;           -- 0 rows: reload
SELECT app.tell_crew($event, $before);
COMMIT;
--   Same frame, without the gear list: cancel, restore, assign, take off, ask again, add, change or delete a shift, new place

-- 5.11 Unit on $line failed: replace it with $new_unit from now on, on the same event
SELECT app.start_change($event);
INSERT INTO event_units (company_id, event_id, unit_id, own_gear_out_at, own_gear_back_at)
SELECT company_id, event_id, $new_unit, greatest(now(), lower(booked_window)), upper(booked_window) FROM event_units WHERE id = $line;
UPDATE event_units SET own_gear_out_at = lower(booked_window), own_gear_back_at = now()
WHERE id = $line AND lower(booked_window) < now();         -- 0 rows: it had not left yet, so delete the line instead

-- 5.12 Open events, for the upcoming list
SELECT id, name, status, starts_at, app.event_closes_at(id) AS closes_at FROM events
WHERE status <> 'cancelled' AND id IN (SELECT app.open_events()) ORDER BY starts_at;

-- 5.13 What people still have to be told because no message about it reached them ("Needs attention"). One entry per
-- person and event, with all their rows, if one is overdue: every channel has given up or has nowhere to send it, or the
-- message is urgent and older than 10 minutes, and no message of the last 10 minutes is about to say the same. Someone
-- asked by "+ 2 more" in an SMS (partly) stands under "No answer yet" instead
WITH overdue AS MATERIALIZED (            -- first the few messages that did not get through, then ask what the people do not know
  SELECT n.id, n.employee_id, n.event_id, EXISTS (SELECT FROM notification_deliveries d WHERE d.notification_id = n.id AND d.status = 'sent') AS partly
  FROM notifications n
  WHERE n.handled_at IS NULL AND n.kind <> 'declined' AND n.event_id IN (SELECT app.open_events())
    AND NOT EXISTS (SELECT FROM notification_deliveries d WHERE d.notification_id = n.id AND d.status = 'sent'
                       AND cardinality(d.told_shifts) >= jsonb_array_length(n.data -> 'changes'))
    AND (n.is_urgent AND n.created_at < now() - interval '10 minutes'
         OR NOT EXISTS (SELECT FROM notification_deliveries d WHERE d.notification_id = n.id AND d.status = 'pending')))
SELECT t.employee_id, t.event_id, u.*,
       EXISTS (SELECT FROM overdue o WHERE o.id = ANY (u.message_ids) AND NOT (o.partly AND a.response IS NOT DISTINCT FROM 'pending'))
       AND NOT EXISTS (SELECT FROM notifications n JOIN notification_deliveries d ON d.notification_id = n.id AND d.status = 'pending'
                       WHERE n.employee_id = t.employee_id AND n.event_id = t.event_id AND n.kind <> 'declined' AND n.created_at > now() - interval '10 minutes'
                         AND (u.shift_id IS NULL OR n.data @> jsonb_build_object('changes', jsonb_build_array(jsonb_build_object('shift_id', u.shift_id))))) AS overdue
FROM (SELECT DISTINCT employee_id, event_id FROM overdue) t JOIN employees p ON p.id = t.employee_id AND p.deactivated_at IS NULL
CROSS JOIN LATERAL app.untold(t.employee_id, t.event_id) u
LEFT JOIN shift_assignments a ON a.shift_id = u.shift_id AND a.employee_id = t.employee_id
WHERE u.change IS NOT NULL;

-- 5.14 The worker takes one due delivery of its channel; two workers never get the same one
SELECT d.notification_id, d.attempts, n.kind, n.is_urgent, n.employee_id, n.event_id, n.data, app.live_changes(n.id) AS changes,
       n.created_at < now() - interval '24 hours' AS expired
FROM notification_deliveries d JOIN notifications n ON n.id = d.notification_id
WHERE d.status = 'pending' AND d.channel = $channel AND d.next_attempt_at <= now()
ORDER BY d.next_attempt_at, n.created_at LIMIT 1 FOR UPDATE OF d SKIP LOCKED;
--   changes is null: store 'skipped', 'outdated' ('unknown_' before this and every later code if a try got no answer). expired: store 'failed', 'expired'. Otherwise send what is in changes
```

## 6. Indexes and speed

Primary keys and unique constraints already cover most lookups. Extra indexes:

| Index | For |
|---|---|
| GiST `(unit_id, booked_window)` where confirmed | Created by the exclusion constraint; unit clashes |
| GiST `(item_id, booked_window)` where not cancelled | Bulk peak: only reads bookings that overlap. See below |
| `events (company_id, starts_at)` | Calendar and event lists |
| `events (company_id, gear_back_at)`, `event_shifts (company_id, ends_at)`, and `(company_id, own_gear_back_at)` where set on both gear tables | `app.open_events()`: reads only what is still ahead |
| `shift_assignments (company_id, employee_id)`, `(company_id, event_id, shift_id)` | "My shifts" and overlap warning; crew of an event |
| `event_units (company_id, unit_id)`, `event_bulk_items (company_id, item_id)` | An item's booking history, cancelled ones included |
| `equipment_units (company_id, item_id)`, `audit_log (company_id, subject_id, id)` and the other foreign key indexes | Item page, event history, fast foreign key checks |
| `notification_deliveries (company_id, next_attempt_at)` where pending | The worker |

There is no search index. A company's 2,000 items are few enough to scan.

**Under row-level security, a condition on ranges (`&&`) cannot use an index**, because PostgreSQL only trusts operators marked "leakproof" to run before the policy. The rules are not affected: constraints ignore RLS. Queries for units also have `unit_id`, which leaves few rows. `app.bulk_peak` would read the item's whole history, so it runs as the owner (`SECURITY DEFINER`).

Measured on PostgreSQL 18.7 with 3 companies of 5,000 events (600 of them open, 150 tentative), 100,000 unit lines, 50,000 bulk lines, 60,000 shift assignments and 58,000 messages each, as the app role, one user at a time. Median of 15:

| Action | Time |
|---|---|
| Free units of one model | 1 ms |
| Free quantity for all 500 bulk items at once | 14 ms |
| Free counts for all 1,500 unit-tracked items at once | 23 ms |
| All warnings for one event with 30 gear lines | 4 ms |
| All warnings for all 150 open tentative events | 150 ms |
| Unconfirmed crew overlaps of the whole company | 19 ms |
| `app.open_events()` / list of all open events (5.12) | 2 ms / 3 ms |
| Add one bulk line / one unit | 1 ms each |
| Move or confirm an event with 30 gear lines | 3 to 4 ms |
| `app.start_change` / `app.tell_crew`, event with 120 assignments, all shifts moved | 2 ms / 17 ms |
| "Needs attention" messages (5.13); when a quarter of the crew got nothing for two months | 30 ms; 100 ms |
| The worker looks for a due delivery | 1 ms |

Before `app.bulk_peak` ran as the owner, the warnings for all tentative events took 900 ms, and before `app.open_events()`, finding the open events took 160 ms and grew with every past event.

A plain self-join for the overlaps took 1.2 seconds, which is why query 5.7 marks candidates first. In the same way, query 5.13 first finds the few people whom a message did not reach, and asks `app.untold` only for them. The overlaps of one event (5.6) start from the shifts at the same time, not from the people: reading every shift its crew ever had took 140 ms for an event with 120 assignments after five years, instead of 5 ms.

## 7. Many companies in one database

Two independent layers, so one mistake is not enough to leak data:

1. **Composite foreign keys** make it impossible to link records of two companies.
2. **RLS** hides other companies' rows from every query. Each transaction starts with
   `SELECT set_config('app.company_id', $1, true), set_config('app.user_id', $2, true);`
   If the app forgets, it sees **nothing**, not everything.

Details that matter:

- **Two database roles.** The owner role runs migrations and backups. Web and worker use a login that is a member of `eventapp_web`. Never connect the app as the owner: owners skip RLS.
- The app must take the company from the session on the server, never from the browser. RLS trusts the value it is given.
- **RLS separates companies, not roles.** That an employee sees only confirmed events they are on is checked in the app.
- The login library's tables have no RLS, because the company is unknown until after login.
- Five functions work before a company is known: `companies_of_user`, `find_invitation`, `accept_invitation`, `company_ids`, which the message worker uses to visit each company in turn, and `message_delay`, which tells the health check how long the oldest due message has been waiting. `message_delay` counts a message that failed on our side or the provider's from when it was written, not from its next try. The invitation is accepted only by a login with the invited email. `find_invitation` also tells whether that email has no login, a login left over from a failed attempt, or one already in use.
- New companies are created by a server command as the owner role, with country and contact phone. There is no public signup.
- One login can already belong to several companies. Going SaaS needs signup, billing and a company switcher, not a change to these tables.
- `app.bulk_peak` also runs as the owner, for speed (section 6), and filters on `app.current_company_id()` itself. Without a company it counts nothing, so the bulk rule refuses every booking then, for the owner role too.
- **Every new table** needs `company_id`, composite keys, a policy and grants. The test script fails if RLS or a company key is missing.

## 8. Left out of v1

| Left out | How it fits later |
|---|---|
| Check-out and return | Columns on `event_units` and `event_bulk_items` |
| Reminders | One more message kind, also in `app.live_changes`, and a timed job that writes `notifications` |
| "Crew needed" numbers | A column on `event_shifts` |
| Saved places | A `locations` table; picking one copies its name and address into the event |
| Photos | A file path on `equipment_items` or `equipment_units` |
| Kits | Two tables that expand into normal lines |
| Hired-in gear, prices, customers | New tables. For now, add hired gear as temporary stock |

**Removing a former employee's personal details (NFR-7).** Clear `full_name` (to a placeholder), `email`, `phone` and `notes` in `employees`, delete the login in `auth.users`, and delete their rows in `push_subscriptions`, `team_members`, `calendar_connections`, `invitations`, `auth.login_attempts` and `auth.verifications`. Keep people's names, phone numbers and addresses out of `notifications.data` and `notification_deliveries.last_error`; `data` does hold shift names and the event's old place. The audit log leaves out names, emails, phone numbers and notes of people, but it does record the free text in event names, shift names and notes.
