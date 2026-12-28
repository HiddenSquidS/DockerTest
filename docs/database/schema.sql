-- Event and equipment management: PostgreSQL schema (16+)
-- Run once on an empty database, as the role that will OWN the tables:
--   psql -v ON_ERROR_STOP=1 -f schema.sql
-- The app must connect as a different role (a member of eventapp_web), never as the owner:
-- owners and superusers bypass row-level security.
-- If the owner role lacks CREATEROLE, create eventapp_web beforehand.

BEGIN;

CREATE EXTENSION IF NOT EXISTS btree_gist;  -- lets one GiST index combine "same unit" and "overlapping time"

DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'eventapp_web') THEN
    CREATE ROLE eventapp_web NOLOGIN;       -- deployment gives a login role membership of this
  END IF;
END $$;

CREATE SCHEMA auth;   -- owned by the auth library; we only ever reference auth.users(id)
CREATE SCHEMA app;    -- our helper functions

-- ============================================================================
-- 1. AUTH LIBRARY TABLES (stand-in, shape follows Better Auth's core tables)
--    Replace this section with whatever the chosen library generates.
-- ============================================================================
CREATE TABLE auth.users (
  id             text PRIMARY KEY,
  name           text NOT NULL,
  email          text NOT NULL,
  email_verified boolean NOT NULL DEFAULT false,
  image          text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX users_email_key ON auth.users (lower(email));

CREATE TABLE auth.sessions (
  id         text PRIMARY KEY,
  user_id    text NOT NULL REFERENCES auth.users ON DELETE CASCADE,
  token      text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  ip_address text,
  user_agent text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sessions_user_idx ON auth.sessions (user_id);

CREATE TABLE auth.accounts (
  id                       text PRIMARY KEY,
  user_id                  text NOT NULL REFERENCES auth.users ON DELETE CASCADE,
  provider_id              text NOT NULL,
  account_id               text NOT NULL,
  password                 text,             -- hash, never plain text
  access_token             text,
  refresh_token            text,
  id_token                 text,
  access_token_expires_at  timestamptz,
  refresh_token_expires_at timestamptz,
  scope                    text,
  created_at               timestamptz NOT NULL DEFAULT now(),
  updated_at               timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider_id, account_id)
);
CREATE INDEX accounts_user_idx ON auth.accounts (user_id);

CREATE TABLE auth.verifications (            -- password reset and similar one-time tokens
  id         text PRIMARY KEY,
  identifier text NOT NULL,
  value      text NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX verifications_identifier_idx ON auth.verifications (identifier);

-- Ours, not the library's: failed sign-ins per address (10 in 15 minutes). The app adds 1 before checking the
-- password and deletes the row on success. Unknown addresses count too, so the limit does not reveal accounts.
CREATE TABLE auth.login_attempts (
  email             text PRIMARY KEY,        -- lower case
  attempts          integer NOT NULL DEFAULT 1,
  window_started_at timestamptz NOT NULL DEFAULT now()
);

-- ============================================================================
-- 2. SMALL HELPERS
-- ============================================================================
-- Company and user of the current request. The app sets both at the start of every transaction:
--   SELECT set_config('app.company_id', $1, true), set_config('app.user_id', $2, true);
-- Unset gives NULL, and NULL matches no row, so forgetting it shows nothing rather than everything.
-- nullif is needed: after a transaction-local setting ends, a pooled connection reads '' not NULL.
CREATE FUNCTION app.current_company_id() RETURNS uuid LANGUAGE sql STABLE PARALLEL SAFE
AS $$ SELECT nullif(current_setting('app.company_id', true), '')::uuid $$;

CREATE FUNCTION app.current_user_id() RETURNS text LANGUAGE sql STABLE PARALLEL SAFE
AS $$ SELECT nullif(current_setting('app.user_id', true), '') $$;

-- Marked IMMUTABLE so it can be used in CHECK; time zone names do not change in practice.
-- The pattern allows "UTC" and "Area/City" only. PostgreSQL alone would also accept invented names
-- with an offset, such as "Foo5" or "UTC+3" (which it reads as 3 hours BEHIND UTC).
CREATE FUNCTION app.is_time_zone(p text) RETURNS boolean LANGUAGE plpgsql IMMUTABLE
AS $$ BEGIN
  IF p !~ '^(UTC|[A-Za-z_]+(/[A-Za-z_-]+)+)$' THEN RETURN false; END IF;
  PERFORM timestamptz '2000-01-01 00:00+00' AT TIME ZONE p;
  RETURN true;
EXCEPTION WHEN invalid_parameter_value THEN RETURN false;
END $$;

-- ============================================================================
-- 3. BUSINESS TABLES
--    Pattern: id is the primary key; UNIQUE (company_id, id) is the target of composite foreign
--    keys, so a row can only ever point at rows of its own company.
-- ============================================================================
CREATE TABLE companies (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name                   text NOT NULL CHECK (btrim(name) <> ''),
  time_zone              text NOT NULL DEFAULT 'UTC' CHECK (app.is_time_zone(time_zone)),
  default_prep_minutes   integer NOT NULL DEFAULT 0 CHECK (default_prep_minutes >= 0),
  default_return_minutes integer NOT NULL DEFAULT 0 CHECK (default_return_minutes >= 0),
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now()
);

-- Every person in a company, including the owner. Doubles as the membership:
-- user_id NULL = a record without a login; user_id set = that login may enter this company.
CREATE TABLE employees (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id     uuid NOT NULL REFERENCES companies,
  user_id        text REFERENCES auth.users ON DELETE SET NULL,
  role           text NOT NULL DEFAULT 'employee' CHECK (role IN ('owner','manager','employee')),
  full_name      text NOT NULL CHECK (btrim(full_name) <> ''),
  email          text,
  phone          text,
  notes          text,
  deactivated_at timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, id),
  CONSTRAINT employees_one_record_per_login UNIQUE (company_id, user_id)
);
CREATE INDEX employees_user_idx ON employees (user_id);

CREATE TABLE invitations (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id  uuid NOT NULL REFERENCES companies,
  employee_id uuid NOT NULL,
  email       text NOT NULL,
  token_hash  text NOT NULL UNIQUE,          -- SHA-256 of the link token; the token itself is not stored
  invited_by  uuid,
  expires_at  timestamptz NOT NULL DEFAULT now() + interval '7 days',
  accepted_at timestamptz,
  revoked_at  timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (company_id, employee_id) REFERENCES employees (company_id, id),
  FOREIGN KEY (company_id, invited_by)  REFERENCES employees (company_id, id)
);
CREATE UNIQUE INDEX invitations_one_open_per_employee ON invitations (company_id, employee_id)
  WHERE accepted_at IS NULL AND revoked_at IS NULL;

-- Deactivating a person or changing their email cancels an unused link for good.
CREATE FUNCTION app.close_invitations() RETURNS trigger LANGUAGE plpgsql
AS $$ BEGIN
  UPDATE public.invitations SET revoked_at = now()
   WHERE company_id = NEW.company_id AND employee_id = NEW.id AND accepted_at IS NULL AND revoked_at IS NULL;
  RETURN NULL;
END $$;
CREATE TRIGGER close_invitations AFTER UPDATE OF deactivated_at, email ON employees
  FOR EACH ROW WHEN (NEW.deactivated_at IS NOT NULL OR NEW.email IS DISTINCT FROM OLD.email)
  EXECUTE FUNCTION app.close_invitations();

CREATE TABLE equipment_categories (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies,
  name       text NOT NULL CHECK (btrim(name) <> ''),
  UNIQUE (company_id, id)
);
CREATE UNIQUE INDEX equipment_categories_name_key ON equipment_categories (company_id, lower(name));

-- A kind of equipment ("Shure SM58"). tracking decides where its stock lives:
--   individual: one row per physical piece in equipment_units
--   bulk:       a single number here, bulk_quantity
CREATE TABLE equipment_items (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id     uuid NOT NULL REFERENCES companies,
  category_id    uuid,
  item_group     text NOT NULL CHECK (item_group IN ('musical','miscellaneous')),
  name           text NOT NULL CHECK (btrim(name) <> ''),
  brand          text,
  model          text,
  tracking       text NOT NULL CHECK (tracking IN ('individual','bulk')),
  bulk_quantity  integer CHECK (bulk_quantity >= 0),
  notes          text,
  archived_at    timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, id),
  UNIQUE (company_id, id, tracking),         -- target for "must be a bulk/individual item" keys
  CONSTRAINT equipment_items_quantity_only_for_bulk
    CHECK ((tracking = 'bulk') = (bulk_quantity IS NOT NULL)),
  FOREIGN KEY (company_id, category_id) REFERENCES equipment_categories (company_id, id)
    ON DELETE SET NULL (category_id)
);
CREATE INDEX equipment_items_category_idx ON equipment_items (company_id, category_id);

CREATE TABLE equipment_units (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id    uuid NOT NULL REFERENCES companies,
  item_id       uuid NOT NULL,
  -- Constant. With the key below it means: units can only exist under an individually tracked item,
  -- and an item cannot switch tracking while it has units.
  tracking      text NOT NULL GENERATED ALWAYS AS ('individual') STORED,
  asset_label   text NOT NULL CHECK (btrim(asset_label) <> ''),
  serial_number text,
  condition     text NOT NULL DEFAULT 'good' CHECK (condition IN ('good','worn','damaged')),
  status        text NOT NULL DEFAULT 'in_service'
                CHECK (status IN ('in_service','out_of_service','retired')),
  notes         text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, id),
  FOREIGN KEY (company_id, item_id, tracking) REFERENCES equipment_items (company_id, id, tracking)
);
CREATE UNIQUE INDEX equipment_units_label_key ON equipment_units (company_id, lower(asset_label));
CREATE INDEX equipment_units_item_idx ON equipment_units (company_id, item_id);

CREATE TABLE events (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id       uuid NOT NULL REFERENCES companies,
  name             text NOT NULL CHECK (btrim(name) <> ''),
  location_name    text NOT NULL CHECK (btrim(location_name) <> ''),
  location_address text,
  time_zone        text NOT NULL CHECK (app.is_time_zone(time_zone)),
  starts_at        timestamptz NOT NULL,
  ends_at          timestamptz NOT NULL,
  gear_out_at      timestamptz NOT NULL,
  gear_back_at     timestamptz NOT NULL,
  status           text NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','cancelled')),
  notes            text,
  version          integer NOT NULL DEFAULT 1,   -- bumped on every update; used to detect a stale form
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  -- '[)': start included, end not, so back-to-back events do not clash.
  reservation      tstzrange NOT NULL GENERATED ALWAYS AS (tstzrange(gear_out_at, gear_back_at, '[)')) STORED,
  is_active        boolean   NOT NULL GENERATED ALWAYS AS (status <> 'cancelled') STORED,
  CONSTRAINT events_times_in_order
    CHECK (gear_out_at <= starts_at AND starts_at < ends_at AND ends_at <= gear_back_at),
  UNIQUE (company_id, id),
  UNIQUE (company_id, id, reservation, is_active)    -- target for the booking tables, see section 4
);
CREATE INDEX events_calendar_idx ON events (company_id, starts_at);

CREATE TABLE event_assignments (
  company_id           uuid NOT NULL REFERENCES companies,
  event_id             uuid NOT NULL,
  employee_id          uuid NOT NULL,
  duty                 text,                 -- "Sound", free text
  response             text NOT NULL DEFAULT 'pending' CHECK (response IN ('pending','accepted','declined')),
  asked_because        text NOT NULL DEFAULT 'assigned'   -- why the answer is (or was last) pending
                       CHECK (asked_because IN ('assigned','times_changed','restored','asked_again')),
  responded_at         timestamptz,
  responded_by         uuid,                 -- differs from employee_id when a manager recorded the answer
  assigned_by          uuid,
  created_at           timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, event_id, employee_id),
  CONSTRAINT event_assignments_answer_has_time CHECK ((response = 'pending') = (responded_at IS NULL)),
  FOREIGN KEY (company_id, event_id)     REFERENCES events (company_id, id),
  FOREIGN KEY (company_id, employee_id)  REFERENCES employees (company_id, id),
  FOREIGN KEY (company_id, responded_by) REFERENCES employees (company_id, id),
  FOREIGN KEY (company_id, assigned_by)  REFERENCES employees (company_id, id)
);
CREATE INDEX event_assignments_employee_idx ON event_assignments (company_id, employee_id);

-- A manager accepted that one person is on two overlapping events. One row per person and pair.
-- It keeps the two windows as they were: if either event has moved since, the row no longer matches
-- and the overlap counts as unconfirmed again. Removing the person from an event removes the row.
CREATE TABLE crew_overlap_confirmations (
  company_id        uuid NOT NULL REFERENCES companies,
  employee_id       uuid NOT NULL,
  event_id          uuid NOT NULL,           -- the smaller id of the two, so a pair is stored once
  other_event_id    uuid NOT NULL,
  reservation       tstzrange NOT NULL,
  other_reservation tstzrange NOT NULL,
  confirmed_by      uuid NOT NULL,
  confirmed_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, employee_id, event_id, other_event_id),
  CONSTRAINT crew_overlap_pair_in_order CHECK (event_id < other_event_id),
  FOREIGN KEY (company_id, event_id, employee_id)
    REFERENCES event_assignments (company_id, event_id, employee_id) ON DELETE CASCADE,
  FOREIGN KEY (company_id, other_event_id, employee_id)
    REFERENCES event_assignments (company_id, event_id, employee_id) ON DELETE CASCADE,
  FOREIGN KEY (company_id, confirmed_by) REFERENCES employees (company_id, id)
);

-- ============================================================================
-- 4. EQUIPMENT ON EVENTS
--    Both tables carry a copy of the event's reservation window and active flag, because a
--    constraint can only look at its own table. The copy cannot drift: it is part of the foreign
--    key, so PostgreSQL itself rewrites it (ON UPDATE CASCADE) when the event is rescheduled,
--    cancelled or restored, and re-checks every rule below. If one line does not fit, the whole
--    change to the event is rolled back.
-- ============================================================================
CREATE TABLE event_units (                   -- specific physical units
  company_id  uuid NOT NULL REFERENCES companies,
  event_id    uuid NOT NULL,
  unit_id     uuid NOT NULL,
  reservation tstzrange NOT NULL,            -- filled by trigger, then maintained by the foreign key
  is_active   boolean   NOT NULL,            -- same
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, event_id, unit_id),
  FOREIGN KEY (company_id, unit_id) REFERENCES equipment_units (company_id, id),
  FOREIGN KEY (company_id, event_id, reservation, is_active)
    REFERENCES events (company_id, id, reservation, is_active) ON UPDATE CASCADE,
  CONSTRAINT event_units_no_double_booking
    EXCLUDE USING gist (unit_id WITH =, reservation WITH &&) WHERE (is_active)
);
CREATE INDEX event_units_unit_idx ON event_units (company_id, unit_id);

CREATE TABLE event_bulk_items (              -- a quantity of a bulk item
  company_id  uuid NOT NULL REFERENCES companies,
  event_id    uuid NOT NULL,
  item_id     uuid NOT NULL,
  tracking    text NOT NULL GENERATED ALWAYS AS ('bulk') STORED,   -- only bulk items allowed here
  quantity    integer NOT NULL CHECK (quantity > 0),
  reservation tstzrange NOT NULL,
  is_active   boolean   NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, event_id, item_id),
  FOREIGN KEY (company_id, item_id, tracking) REFERENCES equipment_items (company_id, id, tracking),
  FOREIGN KEY (company_id, event_id, reservation, is_active)
    REFERENCES events (company_id, id, reservation, is_active) ON UPDATE CASCADE
);
CREATE INDEX event_bulk_items_booking_idx ON event_bulk_items USING gist (item_id, reservation) WHERE (is_active);
CREATE INDEX event_bulk_items_item_idx ON event_bulk_items (company_id, item_id);

-- Planner hint. PostgreSQL guesses that a range value is nearly unique, so for the cascade it picked
-- the GiST index and read every company's bookings with the same times (190 ms for a 25-line event
-- on a large test set). Telling it that times repeat makes it use the primary key (about 10 ms).
ALTER TABLE event_units      ALTER COLUMN reservation SET (n_distinct = 100);
ALTER TABLE event_bulk_items ALTER COLUMN reservation SET (n_distinct = 100);

-- The checks below lock a row and then re-read bookings. That needs a fresh snapshot after the
-- lock, which only READ COMMITTED (PostgreSQL's default) gives. Refuse to run otherwise.
CREATE FUNCTION app.require_read_committed() RETURNS void LANGUAGE plpgsql
AS $$ BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'Equipment bookings must run in READ COMMITTED transactions'
      USING ERRCODE = 'feature_not_supported';
  END IF;
END $$;

-- Gear changes of one company take turns, a few milliseconds each. The rules below are already safe
-- without this; it exists because changes touching several items could otherwise deadlock each other.
-- Statement-level, so it runs before that statement locks any row. A transaction with several steps
-- must call app.lock_gear() itself as its first step: the trigger comes too late if an earlier step
-- already locked a row (for example renaming the event, then adding gear).
CREATE FUNCTION app.lock_gear() RETURNS void LANGUAGE sql
AS $$ SELECT FROM public.companies WHERE id = app.current_company_id() FOR NO KEY UPDATE $$;
CREATE FUNCTION app.lock_gear_trigger() RETURNS trigger LANGUAGE plpgsql
AS $$ BEGIN PERFORM app.lock_gear(); RETURN NULL; END $$;
CREATE TRIGGER a_turn BEFORE INSERT OR DELETE ON event_units
  FOR EACH STATEMENT EXECUTE FUNCTION app.lock_gear_trigger();
CREATE TRIGGER a_turn BEFORE INSERT OR DELETE OR UPDATE OF quantity ON event_bulk_items
  FOR EACH STATEMENT EXECUTE FUNCTION app.lock_gear_trigger();
CREATE TRIGGER a_turn BEFORE UPDATE OF gear_out_at, gear_back_at, status ON events
  FOR EACH STATEMENT EXECUTE FUNCTION app.lock_gear_trigger();
CREATE TRIGGER a_turn BEFORE UPDATE OF bulk_quantity, archived_at ON equipment_items
  FOR EACH STATEMENT EXECUTE FUNCTION app.lock_gear_trigger();
CREATE TRIGGER a_turn BEFORE UPDATE OF status, item_id ON equipment_units
  FOR EACH STATEMENT EXECUTE FUNCTION app.lock_gear_trigger();

-- Copy window and flag from the event. The key-share lock makes a concurrent reschedule and this
-- insert wait for each other, so the copy is never stale. Caller-supplied values are overwritten.
CREATE FUNCTION app.fill_booking_window() RETURNS trigger LANGUAGE plpgsql
AS $$ BEGIN
  SELECT e.reservation, e.is_active INTO NEW.reservation, NEW.is_active
    FROM public.events e
   WHERE e.company_id = NEW.company_id AND e.id = NEW.event_id
     FOR KEY SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Event not found' USING ERRCODE = 'foreign_key_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER fill_window BEFORE INSERT ON event_units
  FOR EACH ROW EXECUTE FUNCTION app.fill_booking_window();
CREATE TRIGGER fill_window BEFORE INSERT ON event_bulk_items
  FOR EACH ROW EXECUTE FUNCTION app.fill_booking_window();

-- New booking, or event restored: the unit must be in service and its item not archived.
-- Event moved: a unit out of service may move along (it is flagged), but a retired unit or an
-- archived item may not. That happens when an event already over is moved to the future.
-- The share lock stops the unit being retired, or the item archived, at the same moment.
CREATE FUNCTION app.check_unit_bookable() RETURNS trigger LANGUAGE plpgsql
AS $$ DECLARE u record; v_new boolean := OLD.is_active IS NOT TRUE;   -- OLD is NULL on insert
BEGIN
  IF NOT v_new AND upper(NEW.reservation) <= now() THEN RETURN NULL; END IF;
  PERFORM app.require_read_committed();
  SELECT x.asset_label, x.status, i.archived_at INTO u
    FROM public.equipment_units x
    JOIN public.equipment_items i ON i.company_id = x.company_id AND i.id = x.item_id
   WHERE x.company_id = NEW.company_id AND x.id = NEW.unit_id
     FOR SHARE;
  IF FOUND AND (u.status = 'retired' OR u.archived_at IS NOT NULL
                OR (v_new AND u.status <> 'in_service')) THEN
    RAISE EXCEPTION 'Unit "%" is not in service, or its item is archived', u.asset_label
      USING ERRCODE = 'check_violation', CONSTRAINT = 'event_units_unit_bookable';
  END IF;
  RETURN NULL;                               -- not found: the foreign key reports it
END $$;
CREATE TRIGGER unit_bookable_on_insert AFTER INSERT ON event_units
  FOR EACH ROW EXECUTE FUNCTION app.check_unit_bookable();
CREATE TRIGGER unit_bookable_on_update AFTER UPDATE ON event_units
  FOR EACH ROW WHEN (NEW.is_active) EXECUTE FUNCTION app.check_unit_bookable();

-- Highest quantity of a bulk item booked at any single moment of a window.
-- Walks starts (+quantity) and ends (-quantity) in time order and takes the highest running total;
-- at equal times, ends come first. Bookings that overlap the window and all overlap each other also
-- share a moment inside the window, so the bookings need no clipping to it.
CREATE FUNCTION app.bulk_peak(p_item uuid, p_window tstzrange, p_except_event uuid DEFAULT NULL)
RETURNS integer LANGUAGE sql STABLE
AS $$
  WITH b AS (
    SELECT reservation, quantity FROM public.event_bulk_items
     WHERE item_id = p_item AND is_active AND reservation && p_window
       AND event_id IS DISTINCT FROM p_except_event
  ), change AS (
    SELECT lower(reservation) AS at, quantity AS delta FROM b
    UNION ALL
    SELECT upper(reservation), -quantity FROM b
  ), running AS (
    SELECT sum(delta) OVER (ORDER BY at, delta ROWS UNBOUNDED PRECEDING) AS booked FROM change
  )
  SELECT coalesce(max(booked), 0)::integer FROM running
$$;

-- The one bulk rule: from now on, booked quantity never exceeds stock. An archived item has stock 0.
-- Locking the item row makes all bookings and stock changes of one item take turns.
CREATE FUNCTION app.check_bulk_stock(p_item uuid, p_window tstzrange) RETURNS void LANGUAGE plpgsql
AS $$
DECLARE i record; v_peak integer; v_stock integer;
BEGIN
  p_window := p_window * tstzrange(now(), NULL);
  IF isempty(p_window) THEN RETURN; END IF;  -- entirely in the past: history is not re-judged
  PERFORM app.require_read_committed();
  SELECT name, bulk_quantity, archived_at INTO i
    FROM public.equipment_items WHERE id = p_item AND tracking = 'bulk' FOR NO KEY UPDATE;
  IF NOT FOUND THEN RETURN; END IF;          -- the foreign key reports it
  v_stock := CASE WHEN i.archived_at IS NULL THEN i.bulk_quantity ELSE 0 END;
  v_peak  := app.bulk_peak(p_item, p_window);
  IF v_peak > v_stock THEN
    RAISE EXCEPTION 'Not enough "%": % in stock, % needed at the busiest moment', i.name, v_stock, v_peak
      USING ERRCODE = 'check_violation', CONSTRAINT = 'bulk_stock_not_exceeded',
            DETAIL = json_build_object('item_id', p_item, 'stock', v_stock, 'peak', v_peak)::text;
  END IF;
END $$;

CREATE FUNCTION app.check_bulk_booking() RETURNS trigger LANGUAGE plpgsql
AS $$ BEGIN
  PERFORM app.check_bulk_stock(NEW.item_id, NEW.reservation);
  RETURN NULL;
END $$;
-- Also fires when the foreign key cascades a reschedule or restore.
CREATE TRIGGER bulk_stock AFTER INSERT OR UPDATE ON event_bulk_items
  FOR EACH ROW WHEN (NEW.is_active) EXECUTE FUNCTION app.check_bulk_booking();

-- Reducing bulk stock below what is already booked, or archiving an item still booked: refused.
CREATE FUNCTION app.check_item_change() RETURNS trigger LANGUAGE plpgsql
AS $$ BEGIN
  IF NEW.tracking = 'bulk' THEN
    PERFORM app.check_bulk_stock(NEW.id, tstzrange(now(), NULL));
  ELSIF NEW.archived_at IS NOT NULL THEN
    PERFORM app.require_read_committed();
    IF EXISTS (SELECT FROM public.event_units b
                 JOIN public.equipment_units u ON u.company_id = b.company_id AND u.id = b.unit_id
                WHERE u.company_id = NEW.company_id AND u.item_id = NEW.id
                  AND b.is_active AND upper(b.reservation) > now()) THEN
      RAISE EXCEPTION '"%" is booked on a current or future event', NEW.name
        USING ERRCODE = 'check_violation', CONSTRAINT = 'equipment_still_booked';
    END IF;
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER item_change AFTER UPDATE OF bulk_quantity, archived_at ON equipment_items
  FOR EACH ROW EXECUTE FUNCTION app.check_item_change();

-- Out of service is always allowed (it records a fact). A unit that is still booked cannot be
-- retired, nor moved to an archived item.
CREATE FUNCTION app.check_unit_change() RETURNS trigger LANGUAGE plpgsql
AS $$ DECLARE v_archived_at timestamptz;
BEGIN
  PERFORM app.require_read_committed();
  -- Lock first, judge after: archived_at in the WHERE would miss an archiving still in progress.
  SELECT archived_at INTO v_archived_at FROM public.equipment_items
   WHERE company_id = NEW.company_id AND id = NEW.item_id FOR SHARE;
  IF (NEW.status = 'retired' OR v_archived_at IS NOT NULL)
     AND EXISTS (SELECT FROM public.event_units b
                  WHERE b.unit_id = NEW.id AND b.is_active AND upper(b.reservation) > now()) THEN
    RAISE EXCEPTION 'Unit "%" is booked on a current or future event', NEW.asset_label
      USING ERRCODE = 'check_violation', CONSTRAINT = 'equipment_still_booked';
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER unit_change AFTER UPDATE OF status, item_id ON equipment_units
  FOR EACH ROW WHEN (NEW.status = 'retired' OR NEW.item_id <> OLD.item_id)
  EXECUTE FUNCTION app.check_unit_change();

-- One list for screens. security_invoker is essential: without it the view would bypass RLS.
CREATE VIEW event_equipment WITH (security_invoker = true) AS
  SELECT b.company_id, b.event_id, i.id AS item_id, i.name AS item_name, u.id AS unit_id,
         u.asset_label, 1 AS quantity,
         (u.status <> 'in_service' OR i.archived_at IS NOT NULL) AND upper(b.reservation) > now() AS needs_replacement
    FROM event_units b
    JOIN equipment_units u ON u.company_id = b.company_id AND u.id = b.unit_id
    JOIN equipment_items i ON i.company_id = u.company_id AND i.id = u.item_id
  UNION ALL
  SELECT b.company_id, b.event_id, i.id, i.name, NULL, NULL, b.quantity,
         i.archived_at IS NOT NULL AND upper(b.reservation) > now()
    FROM event_bulk_items b
    JOIN equipment_items i ON i.company_id = b.company_id AND i.id = b.item_id;

-- ============================================================================
-- 5. MESSAGES AND AUDIT
-- ============================================================================
-- One row per message to one person, written in the same transaction as the change it reports.
-- The table is also the queue: the worker takes due rows with FOR UPDATE SKIP LOCKED, sends the email
-- and stores the outcome, so managers can see "not delivered". A mail failure never undoes the change.
CREATE TABLE notifications (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id      uuid NOT NULL REFERENCES companies,
  employee_id     uuid NOT NULL,
  event_id        uuid,
  kind            text NOT NULL,             -- event emails only, see the CHECK below
  data            jsonb NOT NULL DEFAULT '{}',  -- values for the text; wording lives in translation files
  delivery_status text NOT NULL DEFAULT 'pending'
                  CHECK (delivery_status IN ('pending','sent','failed','skipped')),
  attempts        integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),   -- set later after a failure; give up after 24 h
  created_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT notifications_kind_known CHECK (kind IN ('assigned','asked_again','times_changed',
    'location_changed','cancelled','restored','removed','declined')),
  FOREIGN KEY (company_id, employee_id) REFERENCES employees (company_id, id),
  FOREIGN KEY (company_id, event_id)    REFERENCES events (company_id, id)
);
CREATE INDEX notifications_employee_idx ON notifications (company_id, employee_id, created_at DESC);
CREATE INDEX notifications_event_idx ON notifications (company_id, event_id);
CREATE INDEX notifications_due_idx ON notifications (company_id, next_attempt_at)
  WHERE delivery_status = 'pending';

-- Append-only: the app role can read it but not write it. Rows come only from the trigger below.
CREATE TABLE audit_log (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  company_id    uuid NOT NULL REFERENCES companies,
  at            timestamptz NOT NULL DEFAULT now(),
  actor_user_id text,                        -- no foreign key: history outlives the login
  table_name    text NOT NULL,
  subject_id    uuid NOT NULL,               -- the record; for crew and gear lines, the event
  action        text NOT NULL CHECK (action IN ('insert','update','delete')),
  changes       jsonb NOT NULL               -- insert/delete: the row; update: {"column": [old, new]}
);
CREATE INDEX audit_log_subject_idx ON audit_log (company_id, subject_id, id DESC);

-- Trigger arguments are columns to leave out (noise, or personal data we may have to erase later).
CREATE FUNCTION app.write_audit() RETURNS trigger LANGUAGE plpgsql
SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  o jsonb := CASE WHEN TG_OP <> 'INSERT' THEN to_jsonb(OLD) - TG_ARGV::text[] END;
  n jsonb := CASE WHEN TG_OP <> 'DELETE' THEN to_jsonb(NEW) - TG_ARGV::text[] END;
  r jsonb := coalesce(n, o);
  c jsonb := r;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    SELECT jsonb_object_agg(key, jsonb_build_array(o -> key, value)) INTO c
      FROM jsonb_each(n) WHERE value IS DISTINCT FROM o -> key;
    IF c IS NULL THEN RETURN NULL; END IF;   -- nothing worth recording
  END IF;
  INSERT INTO public.audit_log (company_id, actor_user_id, table_name, subject_id, action, changes)
  VALUES ((r ->> 'company_id')::uuid, app.current_user_id(), TG_TABLE_NAME,
          coalesce(r ->> 'id', r ->> 'event_id')::uuid, lower(TG_OP), c);
  RETURN NULL;
END $$;

CREATE TRIGGER audit AFTER INSERT OR UPDATE ON events FOR EACH ROW
  EXECUTE FUNCTION app.write_audit('created_at','updated_at','version','reservation','is_active');
CREATE TRIGGER audit AFTER INSERT OR UPDATE OR DELETE ON event_assignments FOR EACH ROW
  EXECUTE FUNCTION app.write_audit('created_at');
CREATE TRIGGER audit AFTER INSERT OR DELETE ON event_units FOR EACH ROW
  EXECUTE FUNCTION app.write_audit('created_at','reservation','is_active');
CREATE TRIGGER audit AFTER INSERT OR DELETE OR UPDATE OF quantity ON event_bulk_items FOR EACH ROW
  EXECUTE FUNCTION app.write_audit('created_at','reservation','is_active','tracking');
CREATE TRIGGER audit AFTER INSERT OR UPDATE OR DELETE ON equipment_items FOR EACH ROW
  EXECUTE FUNCTION app.write_audit('created_at','updated_at');
CREATE TRIGGER audit AFTER INSERT OR UPDATE OR DELETE ON equipment_units FOR EACH ROW
  EXECUTE FUNCTION app.write_audit('created_at','updated_at','tracking');
CREATE TRIGGER audit AFTER INSERT OR UPDATE OR DELETE ON employees FOR EACH ROW
  EXECUTE FUNCTION app.write_audit('created_at','updated_at','full_name','email','phone','notes');

-- ============================================================================
-- 6. HOUSEKEEPING AND ACCESS
-- ============================================================================
CREATE FUNCTION app.touch() RETURNS trigger LANGUAGE plpgsql
AS $$ BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END $$;
CREATE TRIGGER touch BEFORE UPDATE ON companies       FOR EACH ROW EXECUTE FUNCTION app.touch();
CREATE TRIGGER touch BEFORE UPDATE ON employees       FOR EACH ROW EXECUTE FUNCTION app.touch();
CREATE TRIGGER touch BEFORE UPDATE ON equipment_items FOR EACH ROW EXECUTE FUNCTION app.touch();
CREATE TRIGGER touch BEFORE UPDATE ON equipment_units FOR EACH ROW EXECUTE FUNCTION app.touch();

CREATE FUNCTION app.touch_event() RETURNS trigger LANGUAGE plpgsql
AS $$ BEGIN
  NEW.updated_at := now();
  NEW.version := OLD.version + 1;
  RETURN NEW;
END $$;
CREATE TRIGGER touch BEFORE UPDATE ON events FOR EACH ROW EXECUTE FUNCTION app.touch_event();

-- A company never loses its last active owner who can sign in. The company row lock makes two
-- simultaneous demotions take turns.
CREATE FUNCTION app.keep_an_owner() RETURNS trigger LANGUAGE plpgsql
AS $$ BEGIN
  PERFORM app.require_read_committed();
  PERFORM FROM public.companies WHERE id = OLD.company_id FOR NO KEY UPDATE;
  IF NOT EXISTS (SELECT FROM public.employees
                  WHERE company_id = OLD.company_id AND role = 'owner'
                    AND user_id IS NOT NULL AND deactivated_at IS NULL) THEN
    RAISE EXCEPTION 'A company must keep at least one active owner with a login'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'company_keeps_an_owner';
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER keep_an_owner AFTER DELETE OR UPDATE OF role, user_id, deactivated_at ON employees
  FOR EACH ROW WHEN (OLD.role = 'owner' AND OLD.user_id IS NOT NULL AND OLD.deactivated_at IS NULL)
  EXECUTE FUNCTION app.keep_an_owner();

-- Row-level security: second layer behind the app's own filters and the composite keys.
-- Not FORCEd on purpose: the owner role runs migrations, backups and company creation.
ALTER TABLE companies ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_isolation ON companies TO eventapp_web
  USING (id = app.current_company_id()) WITH CHECK (id = app.current_company_id());
DO $$ DECLARE t regclass; BEGIN
  FOR t IN SELECT a.attrelid::regclass FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid
            WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r'
              AND a.attname = 'company_id' LOOP
    EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY company_isolation ON %s TO eventapp_web
      USING (company_id = app.current_company_id()) WITH CHECK (company_id = app.current_company_id())', t);
  END LOOP;
END $$;

-- Four functions that must work before a company is known. SECURITY DEFINER = run as the owner.
-- For the worker: it goes through the companies one by one, setting app.company_id for each.
CREATE FUNCTION app.company_ids() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$ SELECT id FROM public.companies $$;

CREATE FUNCTION app.companies_of_user(p_user text)
RETURNS TABLE (company_id uuid, company_name text, employee_id uuid, role text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$ SELECT c.id, c.name, e.id, e.role
        FROM public.employees e JOIN public.companies c ON c.id = e.company_id
       WHERE e.user_id = p_user AND e.deactivated_at IS NULL $$;

-- login_id without login_is_linked = left over from an accept that failed halfway: delete it and start again.
CREATE FUNCTION app.find_invitation(p_token_hash text)
RETURNS TABLE (company_name text, full_name text, email text, login_id text, login_is_linked boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$ SELECT c.name, e.full_name, i.email, u.id,
             EXISTS (SELECT FROM public.employees x WHERE x.user_id = u.id)
        FROM public.invitations i
        JOIN public.companies c ON c.id = i.company_id
        JOIN public.employees e ON e.id = i.employee_id
        LEFT JOIN auth.users u ON lower(u.email) = lower(i.email)
       WHERE i.token_hash = p_token_hash AND i.accepted_at IS NULL AND i.revoked_at IS NULL
         AND i.expires_at > now() AND e.deactivated_at IS NULL $$;

-- Links a login to the existing employee record. Single use: the row lock makes a second click lose.
CREATE FUNCTION app.accept_invitation(p_token_hash text, p_user text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$ DECLARE i record;
BEGIN
  SELECT * INTO i FROM public.invitations
   WHERE token_hash = p_token_hash AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > now()
     FOR UPDATE;
  IF NOT FOUND OR NOT EXISTS (SELECT FROM auth.users u
                               WHERE u.id = p_user AND lower(u.email) = lower(i.email)) THEN
    RAISE EXCEPTION 'Invitation is not valid' USING ERRCODE = 'invalid_authorization_specification';
  END IF;
  PERFORM set_config('app.user_id', p_user, true);   -- so the audit log names the right person
  UPDATE public.employees SET user_id = p_user
   WHERE id = i.employee_id AND user_id IS NULL AND deactivated_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invitation is not valid' USING ERRCODE = 'invalid_authorization_specification';
  END IF;
  UPDATE public.invitations SET accepted_at = now() WHERE id = i.id;
  RETURN i.company_id;
END $$;

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA app FROM PUBLIC;
GRANT USAGE ON SCHEMA public, app, auth TO eventapp_web;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA app TO eventapp_web;
-- Triggers fire without this right. With it, the app role could attach the function to a temporary
-- table of its own and write any audit row it likes.
REVOKE EXECUTE ON FUNCTION app.write_audit() FROM eventapp_web;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA auth TO eventapp_web;

GRANT SELECT, UPDATE ON companies TO eventapp_web;                 -- created by a server command only
GRANT SELECT, INSERT, UPDATE ON events, employees TO eventapp_web; -- cancelled or deactivated, not deleted
GRANT SELECT, INSERT, UPDATE, DELETE ON invitations, equipment_categories, equipment_items,
  equipment_units, event_assignments, crew_overlap_confirmations, notifications TO eventapp_web;
GRANT SELECT, INSERT, DELETE ON event_units, event_bulk_items TO eventapp_web;
GRANT UPDATE (quantity) ON event_bulk_items TO eventapp_web;       -- never the copied window
GRANT SELECT ON audit_log, event_equipment TO eventapp_web;

COMMIT;
