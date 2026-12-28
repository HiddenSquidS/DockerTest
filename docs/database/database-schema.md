# Database schema

PostgreSQL 16 or newer (tested on 16.16 and 18.7). Files in this folder:

- `schema.sql`: the full schema, runs on an empty database
- `run-tests.sh` with `tests.sql`: 117 checks, including simultaneous sessions. Needs a superuser connection; builds and uses its own database `eventapp_schema_test`

**In short:** 13 business tables plus 4 that belong to the login library and 1 small table for the sign-in limit. The database itself refuses to double-book gear or mix two companies' data, even if the application code has a bug.

## 1. Diagram

```mermaid
erDiagram
  companies ||--o{ employees : has
  companies ||--o{ equipment_items : owns
  companies ||--o{ events : runs
  auth_users |o--o{ employees : "logs in as"
  employees ||--o{ invitations : "invited by link"
  equipment_categories |o--o{ equipment_items : groups
  equipment_items ||--o{ equipment_units : "individual: has"
  events ||--o{ event_assignments : "crew"
  employees ||--o{ event_assignments : "works"
  event_assignments ||--o{ crew_overlap_confirmations : "2 per confirmed overlap"
  events ||--o{ event_units : "reserves"
  equipment_units ||--o{ event_units : "booked in"
  events ||--o{ event_bulk_items : "reserves"
  equipment_items ||--o{ event_bulk_items : "bulk: booked in"
  employees ||--o{ notifications : receives
  events |o--o{ notifications : about
  companies ||--o{ audit_log : records

  companies { uuid id PK
    text name
    text time_zone
    int default_prep_minutes
    int default_return_minutes }
  employees { uuid id PK
    uuid company_id FK
    text user_id FK "null = no login"
    text role "owner, manager, employee"
    text full_name
    timestamptz deactivated_at }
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
    text location_address
    text time_zone
    timestamptz starts_at
    timestamptz ends_at
    timestamptz gear_out_at
    timestamptz gear_back_at
    text status "scheduled, cancelled"
    int version
    tstzrange reservation "generated"
    boolean is_active "generated" }
  event_assignments { uuid event_id PK
    uuid employee_id PK
    text duty
    text response "pending, accepted, declined"
    timestamptz responded_at }
  crew_overlap_confirmations { uuid employee_id PK
    uuid event_id PK
    uuid other_event_id PK
    tstzrange reservation "as confirmed"
    tstzrange other_reservation "as confirmed"
    uuid confirmed_by FK
    timestamptz confirmed_at }
  event_units { uuid event_id PK
    uuid unit_id PK
    tstzrange reservation "copy"
    boolean is_active "copy" }
  event_bulk_items { uuid event_id PK
    uuid item_id PK
    int quantity
    tstzrange reservation "copy"
    boolean is_active "copy" }
```

Every table except `companies` also has `company_id`. The diagram leaves out some columns.

## 2. Tables

| Table | Purpose |
|---|---|
| `companies` | One row per company, with its default time zone and default preparation and return minutes |
| `employees` | Every person, the owner included, with their role. **It is also the membership:** if `user_id` is set, that login may enter this company. One table fewer, and past assignments stay when someone gets a login later |
| `invitations` | Single-use link, 7 days. Only a hash of the token is stored. One open invitation per person: to send a new one, set `revoked_at` on the old one first, even if it has expired. Deactivating the person or changing their email revokes it automatically |
| `equipment_categories` | The company's own list, optional on an item |
| `equipment_items` | A kind of equipment. `tracking` says whether stock is counted by units or by `bulk_quantity` |
| `equipment_units` | One physical piece: label, serial number, condition, status |
| `events` | Name, place (name and optional address), time zone, event times, gear times, status |
| `event_assignments` | A person on an event, their duty, their answer and who recorded it, and why they were last asked (`asked_because`, for the "time changed" mark) |
| `crew_overlap_confirmations` | A manager accepted that one person is on two overlapping events. One row per person and pair, with both windows as they were. If either event moves, the row no longer matches and the overlap counts as unconfirmed again |
| `event_units` | Specific units on an event |
| `event_bulk_items` | Quantity of a bulk item on an event |
| `notifications` | One message about an event to one person, and also the email queue: status, number of attempts, next try. Stores a kind and values, not finished text, so it can be translated. Kinds: assigned, asked_again, times_changed, location_changed, cancelled, restored, removed, declined. Invitation and password-reset emails never go here, because the queue would then hold a usable link |
| `audit_log` | Who changed what on events, crew, gear and people. Written by triggers; the app can only read it. This is how "who changed it, and when" (NFR-11) is kept; v1 has no screen for it |
| `auth.users`, `sessions`, `accounts`, `verifications` | **Owned by the login library** (a stand-in shaped like Better Auth's tables). Generate the real ones with the library. Our tables only refer to `auth.users(id)` |
| `auth.login_attempts` | Ours. Failed sign-ins per address, for the limit of 10 in 15 minutes |

The view `event_equipment` merges both kinds of gear into one list and marks units that need replacing.

## 3. How gear booking works

The two booking tables hold a **copy** of the event's reservation window and active flag, because a constraint can only look at its own table. The copy is part of the foreign key to `events`, with `ON UPDATE CASCADE`. So PostgreSQL updates it whenever the event is moved, cancelled or restored, and re-checks every rule. If one line does not fit, the whole change is undone. The copy cannot be wrong: the foreign key would reject it.

Windows include their start but not their end. Gear back at 18:00 can go out again at 18:00.

**Bulk uses the peak, not the sum.** Stock 10, event A has 6 from 09:00 to 12:00, event B has 6 from 13:00 to 16:00. An event from 09:00 to 16:00 can take 4, because at most 6 are out at any moment. `app.bulk_peak()` walks through starts and ends in time order and keeps the highest running total.

**Why a booking names specific units, not "any 2 of this model".** Counting is not enough once some bookings name a unit. Example with 2 units: unit 1 is booked Monday, unit 2 is booked Wednesday, and someone wants "any 1" from Monday to Wednesday. One unit is free on each day, so a count says yes, but no single unit is free for all three days. Doing it properly needs an assignment algorithm inside the database. Instead, the user types "2" and the app picks two free units (query 5.4). The effort for the user is the same.

## 4. Rules and where they are enforced

| Rule | Enforced by |
|---|---|
| A record can only refer to records of its own company | Composite foreign keys `(company_id, …)` |
| A company only sees its own rows | Row-level security (RLS) |
| A unit is never on two overlapping events | Exclusion constraint `event_units_no_double_booking` |
| Booked bulk quantity never exceeds stock, now or later | Trigger, constraint name `bulk_stock_not_exceeded`; locks the item row |
| Stock cannot drop below the booked peak from now on; a booked bulk item cannot be archived | Same rule, checked on the item (archived counts as stock 0) |
| Move, cancel and restore carry the bookings along, all or nothing | Foreign key with `ON UPDATE CASCADE` |
| New booking or restore needs a unit in service | Trigger `event_units_unit_bookable` |
| A past event cannot be moved to the future with a unit that was retired or archived since | Same trigger |
| A unit can go out of service while booked, but cannot be retired or moved to an archived item | Trigger `equipment_still_booked`; the view flags the first case |
| Units only under individual items, quantities only for bulk items, no switching once used | Foreign key that includes `tracking` |
| Gear out ≤ start < end ≤ gear back | Check `events_times_in_order` |
| One person once per event; one login once per company | Primary key, unique constraint |
| At least one active owner with a login | Trigger `company_keeps_an_owner` |
| Time zone is `UTC` or a real `Area/City` name | Check on `events` and `companies`. Offsets like `UTC+3` are refused: PostgreSQL would read that one as 3 hours behind UTC |
| Two people editing one event | App: `UPDATE … WHERE id = $1 AND version = $2`; 0 rows means "reload" |
| **App only, on purpose** | Role permissions; crew overlap warning; answers going back to pending after a time change; read-only after closing or while cancelled; no assigning deactivated people; gear back not earlier than now; time limits for cancelling and restoring; declining a deactivated person's assignments; accepted answers returning to pending after a restore; local times skipped or repeated when clocks change. Each needs its own test |

**What the app must do**

- Map the constraint names above to friendly messages. Always run the conflict query first to show details; the constraint is the safety net for simultaneous clicks.
- Check on the form that gear back is after gear out. If reversed, PostgreSQL stops while building the time range (error `22000`), before it reaches the named check.
- Use the default transaction level, READ COMMITTED. Bookings in a stricter level are refused, because the bulk check would read old data.
- **Start every transaction that changes gear or event times, and does anything else as well, with `SELECT app.lock_gear();`.** Then keep it short (no email inside), and retry once on error `40P01` (deadlock).
- Change the times of one event per statement. Shifting two back-to-back events that share a unit in one `UPDATE` is refused, because the first one moved touches the other one's old time.

**Taking turns.** Gear changes of one company run one after another, a few milliseconds each. Triggers call `app.lock_gear()` for single statements. The rules hold without it; it only prevents deadlocks. The trigger comes too late when an earlier step already locked something, for example "rename the event, then add gear" while someone else moves that event. In a deliberately harsh test (24 sessions, 3 random changes per transaction), 19 of about 3,500 transactions deadlocked without the call at the start, and none of about 12,500 with it.

## 5. Important queries

Run after the company is set (section 7). `$1`, `$2` = window start and end, `$event` = the event being edited or NULL.

```sql
-- 5.1 Free units of a model
SELECT u.id, u.asset_label FROM equipment_units u
JOIN equipment_items i ON i.id = u.item_id AND i.archived_at IS NULL
WHERE u.item_id = $item AND u.status = 'in_service'
  AND NOT EXISTS (SELECT FROM event_units b
    WHERE b.unit_id = u.id AND b.is_active AND b.event_id IS DISTINCT FROM $event
      AND b.reservation && tstzrange($1, $2));

-- 5.2 Free quantity of a bulk item. Like the database rule: archived counts as 0, and only from now on
SELECT CASE WHEN archived_at IS NULL THEN bulk_quantity ELSE 0 END
       - app.bulk_peak(id, tstzrange($1, $2) * tstzrange(now(), NULL), $event) AS free
FROM equipment_items WHERE id = $item;

-- 5.3 Before moving or restoring an event: which units clash, with what
SELECT u.asset_label, o.name, o.gear_out_at, o.gear_back_at
FROM event_units mine
JOIN event_units b ON b.unit_id = mine.unit_id AND b.event_id <> mine.event_id
                  AND b.is_active AND b.reservation && tstzrange($1, $2)
JOIN events o ON o.id = b.event_id
JOIN equipment_units u ON u.id = mine.unit_id
WHERE mine.event_id = $event;
-- (for a restore, also show lines the event_equipment view marks needs_replacement)
-- and which bulk lines no longer fit
SELECT i.name, l.quantity, f.free
FROM event_bulk_items l JOIN equipment_items i ON i.id = l.item_id
CROSS JOIN LATERAL (SELECT CASE WHEN i.archived_at IS NULL THEN i.bulk_quantity ELSE 0 END
  - app.bulk_peak(i.id, tstzrange($1, $2) * tstzrange(now(), NULL), $event) AS free) f
WHERE l.event_id = $event AND l.quantity > f.free;

-- 5.4 "Add any 2": lock first, as its own statement, so the pick sees the latest bookings
SELECT app.lock_gear();
INSERT INTO event_units (company_id, event_id, unit_id)
SELECT e.company_id, e.id, u.id FROM events e JOIN equipment_units u ON u.item_id = $item
JOIN equipment_items i ON i.id = u.item_id AND i.archived_at IS NULL
WHERE e.id = $event AND u.status = 'in_service'
  AND NOT EXISTS (SELECT FROM event_units b
    WHERE b.unit_id = u.id AND (b.event_id = e.id OR b.is_active AND b.reservation && e.reservation))
ORDER BY u.asset_label LIMIT 2;          -- fewer than 2 rows inserted: roll back and say how many are free

-- 5.5 Crew overlap warning (uses the gear window: crew normally do set-up and return)
SELECT o.name, o.starts_at, o.ends_at
FROM events me
JOIN event_assignments a ON a.employee_id = $employee AND a.event_id <> me.id AND a.response <> 'declined'
JOIN events o ON o.id = a.event_id AND o.is_active AND o.reservation && me.reservation
WHERE me.id = $event;

-- 5.6 Overlaps nobody has confirmed ("Needs attention")
SELECT a.employee_id, x.id, x.name, y.id, y.name
FROM event_assignments a
JOIN event_assignments b ON b.employee_id = a.employee_id AND b.event_id > a.event_id AND b.response <> 'declined'
JOIN events x ON x.id = a.event_id AND x.is_active AND x.ends_at > now()
JOIN events y ON y.id = b.event_id AND y.is_active AND y.ends_at > now() AND y.reservation && x.reservation
WHERE a.response <> 'declined' AND NOT EXISTS (SELECT FROM crew_overlap_confirmations c
  WHERE c.employee_id = a.employee_id AND c.event_id = x.id AND c.other_event_id = y.id
    AND c.reservation = x.reservation AND c.other_reservation = y.reservation);

-- 5.7 Confirm the overlap of events $e1 and $e2 (after both assignments are saved)
INSERT INTO crew_overlap_confirmations
  (company_id, employee_id, event_id, other_event_id, reservation, other_reservation, confirmed_by)
SELECT x.company_id, $employee, x.id, y.id, x.reservation, y.reservation, $manager
FROM events x, events y WHERE x.id = least($e1, $e2) AND y.id = greatest($e1, $e2)
ON CONFLICT (company_id, employee_id, event_id, other_event_id) DO UPDATE
  SET reservation = excluded.reservation, other_reservation = excluded.other_reservation,
      confirmed_by = excluded.confirmed_by, confirmed_at = now();

-- 5.8 Employee answers. Two statements in one transaction. The lock must come first: folded into the
-- UPDATE as a condition, a move happening at that moment is missed and the old yes counts for new times.
SELECT starts_at, ends_at, gear_out_at, gear_back_at, status FROM events WHERE id = $event FOR SHARE;
--   the app compares these with what the page showed; different: refuse and show the new times
UPDATE event_assignments SET response = $answer, responded_at = now(), responded_by = $employee
WHERE event_id = $event AND employee_id = $employee;
```

## 6. Indexes and speed

Primary keys and unique constraints already cover most lookups. Extra indexes:

| Index | For |
|---|---|
| GiST `(unit_id, reservation)` where active | Created by the exclusion constraint; unit clashes |
| GiST `(item_id, reservation)` where active | Bulk peak: only reads bookings that overlap |
| `events (company_id, starts_at)` | Calendar and upcoming list |
| `event_assignments (company_id, employee_id)` | "My events", overlap warning |
| `event_units (company_id, unit_id)`, `event_bulk_items (company_id, item_id)` | An item's booking history, cancelled ones included |
| `equipment_units (company_id, item_id)`, `audit_log (company_id, subject_id, id)` and the other foreign key indexes | Item page, event history, fast foreign key checks |
| `notifications (company_id, next_attempt_at)` where pending | The email worker |

There is no search index. A company's 2,000 items are few enough to scan.

Measured on 25 companies, 75,000 events and 1.5 million unit bookings, as the app role, one user at a time:

| Action | Time |
|---|---|
| Free units of one model | 2 ms |
| Free quantity for all 500 bulk items at once | 41 ms |
| Free counts for all 1,500 unit-tracked items at once | 123 ms |
| Attach one bulk line / one unit | 5 ms / 2 ms |
| Move an event with 25 gear lines | 4 to 12 ms |

These times were measured before the last review changed the check on moved units. A smaller test (80,000 unit bookings) showed no large difference for a 25-line move: 5.9 ms before, 6 to 7 ms after.

That move took 190 ms at first, because PostgreSQL chose a poor index. `schema.sql` contains a one-line planner hint per booking table that fixes it.

## 7. Many companies in one database

Two independent layers, so one mistake is not enough to leak data:

1. **Composite foreign keys** make it impossible to link records of two companies.
2. **RLS** hides other companies' rows from every query. Each transaction starts with
   `SELECT set_config('app.company_id', $1, true), set_config('app.user_id', $2, true);`
   If the app forgets, it sees **nothing**, not everything.

Details that matter:

- **Two database roles.** The owner role runs migrations and backups. Web and worker use a login that is a member of `eventapp_web`. Never connect the app as the owner: owners skip RLS.
- The app must take the company from the session on the server, never from the browser. RLS trusts the value it is given.
- **RLS separates companies, not roles.** That an employee sees only their own events is checked in the app.
- The login library's tables have no RLS, because the company is unknown until after login.
- Four functions work before a company is known: `companies_of_user`, `find_invitation`, `accept_invitation`, and `company_ids`, which the email worker uses to visit each company in turn. The invitation is accepted only by a login with the invited email. `find_invitation` also tells whether that email has no login, a login left over from a failed attempt, or one already in use.
- New companies are created by a server command as the owner role. There is no public signup.
- One login can already belong to several companies. Going SaaS needs signup, billing and a company switcher, not a change to these tables.
- **Every new table** needs `company_id`, composite keys, a policy and grants. The test script fails if RLS or a company key is missing.

## 8. Left out of v1

| Left out | How it fits later |
|---|---|
| Check-out and return | Columns on `event_units` and `event_bulk_items` |
| Saved places | A `locations` table; picking one copies its name and address into the event |
| Push notifications | A table of devices per employee |
| Photos | A file path on `equipment_items` or `equipment_units` |
| Kits | Two tables that expand into normal lines |
| Hired-in gear, prices, customers | New tables. For now, add hired gear as temporary stock |
| Separate times per person or per gear line | Would need a window on each line instead of a copy of the event's. This is the one real rework, so confirm it before building |

**Removing a former employee's personal details (NFR-7).** Clear `full_name` (to a placeholder), `email`, `phone` and `notes` in `employees`, delete the login in `auth.users`, and delete their rows in `invitations`, `auth.login_attempts` and `auth.verifications`, which can hold the email address. Keep names out of `notifications.data`. The audit log leaves out names, emails, phone numbers and notes of people, but it does record the free text in event and equipment notes.
