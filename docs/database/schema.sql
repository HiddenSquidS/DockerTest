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
  updated_at     timestamptz NOT NULL DEFAULT now(),
  google_known_at timestamptz                -- ours; see know_google below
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

-- Set for good by the first Google account of a login. Only before that may the email address decide who someone is
-- (FR-ACC-7): after disconnecting, whoever holds the address at Google by then does not get in with it.
CREATE FUNCTION app.know_google() RETURNS trigger LANGUAGE plpgsql
AS $$ BEGIN
  UPDATE auth.users SET google_known_at = now() WHERE id = NEW.user_id AND google_known_at IS NULL;
  RETURN NULL;
END $$;
CREATE TRIGGER know_google AFTER INSERT ON auth.accounts FOR EACH ROW WHEN (NEW.provider_id = 'google') EXECUTE FUNCTION app.know_google();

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
  -- being asked for a shift that starts within this many hours also goes by SMS; 0 = never
  urgent_notice_hours    integer NOT NULL DEFAULT 48 CHECK (urgent_notice_hours BETWEEN 0 AND 720),
  country                text NOT NULL CHECK (country ~ '^[A-Z]{2}$'),   -- "FR"; turns local phone numbers into "+33..."
  -- what crew without a login are asked to call; nobody can reply to an SMS
  contact_phone          text NOT NULL CONSTRAINT companies_phone_international CHECK (contact_phone ~ '^\+[1-9][0-9]{6,14}$'),
  contact_email          text,                       -- also the reply address of every email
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
  phone          text CONSTRAINT employees_phone_international     -- needed for SMS: "+", country code, digits only
                 CHECK (phone ~ '^\+[1-9][0-9]{6,14}$'),
  notes          text,
  deactivated_at timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  -- for a manager: sees and plans only the events and people of the teams they are in
  sees_only_teams boolean NOT NULL DEFAULT false,
  UNIQUE (company_id, id),
  CONSTRAINT employees_one_record_per_login UNIQUE (company_id, user_id),
  CONSTRAINT employees_only_managers_are_limited CHECK (NOT sees_only_teams OR role = 'manager')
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

-- Deactivating a person or changing their email or role cancels an unused link for good: whoever holds it
-- must not get a role it was not made for. Deactivating also stops push messages to their devices and ends their
-- Google calendars. The company calendar stands in the account of an owner, so it ends when they are one no more.
CREATE FUNCTION app.close_access() RETURNS trigger LANGUAGE plpgsql
AS $$ BEGIN
  UPDATE public.invitations SET revoked_at = now()
   WHERE company_id = NEW.company_id AND employee_id = NEW.id AND accepted_at IS NULL AND revoked_at IS NULL;
  IF NEW.deactivated_at IS NOT NULL THEN
    DELETE FROM public.push_subscriptions WHERE company_id = NEW.company_id AND employee_id = NEW.id;
  END IF;
  UPDATE public.calendar_connections SET ended_at = now(), shares_busy = false, next_attempt_at = now()
   WHERE company_id = NEW.company_id AND employee_id = NEW.id AND ended_at IS NULL
     AND (NEW.deactivated_at IS NOT NULL OR kind = 'company' AND NEW.role <> 'owner');
  RETURN NULL;
END $$;
CREATE TRIGGER close_access AFTER UPDATE OF deactivated_at, email, role ON employees
  FOR EACH ROW WHEN (NEW.deactivated_at IS NOT NULL OR NEW.email IS DISTINCT FROM OLD.email OR NEW.role <> OLD.role)
  EXECUTE FUNCTION app.close_access();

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
  bulk_quantity  integer CHECK (bulk_quantity BETWEEN 0 AND 100000),   -- the limit catches typing errors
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

-- status:  tentative -> confirmed -> cancelled -> tentative (restored), and tentative -> cancelled.
-- Only a confirmed event reserves gear and only a confirmed event contacts crew. "Confirmed" has one
-- way in, so there is one place where everything is checked (trigger status_step below).
CREATE TABLE events (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id       uuid NOT NULL REFERENCES companies,
  name             text NOT NULL CHECK (btrim(name) <> ''),
  location_name    text NOT NULL CHECK (btrim(location_name) <> ''),
  location_address text,
  time_zone        text NOT NULL CHECK (app.is_time_zone(time_zone)),
  starts_at        timestamptz NOT NULL,
  ends_at          timestamptz NOT NULL,
  gear_out_at      timestamptz NOT NULL,         -- default for every gear line without its own times
  gear_back_at     timestamptz NOT NULL,
  status           text NOT NULL DEFAULT 'tentative' CHECK (status IN ('tentative','confirmed','cancelled')),
  called_off_at    timestamptz,                  -- called off with gear still out; see trigger called_off below
  notes            text,
  version          integer NOT NULL DEFAULT 1,   -- bumped on every update; used to detect a stale form
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  -- Start included, end not, so back-to-back bookings do not clash. Reversed times give 'empty' here
  -- and are then refused by the check below, which has a name the app can translate.
  gear_window      tstzrange NOT NULL GENERATED ALWAYS AS
                   (CASE WHEN gear_out_at < gear_back_at THEN tstzrange(gear_out_at, gear_back_at) ELSE 'empty' END) STORED,
  CONSTRAINT events_times_in_order
    CHECK (gear_out_at <= starts_at AND starts_at < ends_at AND ends_at <= gear_back_at),
  CONSTRAINT events_called_off CHECK (called_off_at IS NULL OR status <> 'tentative'),
  UNIQUE (company_id, id),
  UNIQUE (company_id, id, gear_window, status)       -- target for the gear lines, see section 5
);
CREATE INDEX events_calendar_idx ON events (company_id, starts_at);
CREATE INDEX events_gear_back_idx ON events (company_id, gear_back_at);

CREATE FUNCTION app.check_status_step() RETURNS trigger LANGUAGE plpgsql
AS $$ BEGIN
  IF (OLD.status, NEW.status) IN (('confirmed','tentative'), ('cancelled','confirmed')) THEN
    RAISE EXCEPTION 'An event cannot go from % to %', OLD.status, NEW.status
      USING ERRCODE = 'check_violation', CONSTRAINT = 'events_status_step';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER status_step BEFORE UPDATE OF status ON events
  FOR EACH ROW EXECUTE FUNCTION app.check_status_step();

-- An event called off with gear still out is over for good: it only waits for the gear. So it never becomes
-- tentative again (check above) and never starts later. Its gear may still come back earlier or later, and
-- cancelling it frees the gear at once.
CREATE FUNCTION app.keep_called_off() RETURNS trigger LANGUAGE plpgsql
AS $$ BEGIN
  IF NEW.called_off_at IS NULL OR NEW.starts_at > OLD.starts_at THEN
    RAISE EXCEPTION 'An event that was called off cannot take place after all'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'events_called_off';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER called_off BEFORE UPDATE ON events
  FOR EACH ROW WHEN (OLD.called_off_at IS NOT NULL) EXECUTE FUNCTION app.keep_called_off();

-- ============================================================================
-- 4. CREW: SHIFTS, ASSIGNMENTS, OVERLAPS
-- ============================================================================
-- A named working time on an event ("Stage set-up, Fri 08:00-12:00"). It may lie outside the event's
-- gear times (loading at the warehouse, for example); the app points that out but nothing forbids it.
CREATE TABLE event_shifts (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies,
  event_id   uuid NOT NULL,
  name       text NOT NULL CHECK (btrim(name) <> ''),
  starts_at  timestamptz NOT NULL,
  ends_at    timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  period     tstzrange NOT NULL GENERATED ALWAYS AS
             (CASE WHEN starts_at < ends_at THEN tstzrange(starts_at, ends_at) ELSE 'empty' END) STORED,
  CONSTRAINT event_shifts_times_in_order CHECK (starts_at < ends_at),
  UNIQUE (company_id, event_id, id),
  FOREIGN KEY (company_id, event_id) REFERENCES events (company_id, id)
);
CREATE INDEX event_shifts_ends_idx ON event_shifts (company_id, ends_at);

-- Nobody works on an event that was called off. Work already done stays, and can be corrected.
CREATE FUNCTION app.check_shift_event() RETURNS trigger LANGUAGE plpgsql
AS $$ BEGIN
  IF EXISTS (SELECT FROM public.events WHERE company_id = NEW.company_id AND id = NEW.event_id AND called_off_at IS NOT NULL) THEN
    RAISE EXCEPTION 'An event that was called off has no shifts ahead'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'events_called_off';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER event_open BEFORE INSERT OR UPDATE ON event_shifts
  FOR EACH ROW WHEN (NEW.ends_at > now()) EXECUTE FUNCTION app.check_shift_event();

-- One person on one shift, with their own answer. Several shifts = several rows.
-- asked_at says whether the person has been told: NULL means never, for example while the event is
-- tentative. Triggers maintain it, and app.tell_crew() writes the messages.
CREATE TABLE shift_assignments (
  company_id    uuid NOT NULL REFERENCES companies,
  event_id      uuid NOT NULL,
  shift_id      uuid NOT NULL,
  employee_id   uuid NOT NULL,
  duty          text,                        -- "Sound", free text
  response      text NOT NULL DEFAULT 'pending' CHECK (response IN ('pending','accepted','declined')),
  asked_at      timestamptz,
  asked_because text NOT NULL DEFAULT 'assigned'   -- why the answer is (or was last) pending
                CHECK (asked_because IN ('assigned','times_changed','restored','asked_again')),
  responded_at  timestamptz,
  responded_by  uuid,                        -- differs from employee_id when a manager recorded the answer
  answered_at   timestamptz,                 -- the last answer, kept when a change undoes it. By trigger; see app.untold()
  assigned_by   uuid,
  created_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, shift_id, employee_id),
  CONSTRAINT shift_assignments_answer_has_time CHECK ((response = 'pending') = (responded_at IS NULL)),
  CONSTRAINT shift_assignments_asked_before_yes CHECK (response <> 'accepted' OR asked_at IS NOT NULL),
  FOREIGN KEY (company_id, event_id, shift_id) REFERENCES event_shifts (company_id, event_id, id) ON DELETE CASCADE,
  FOREIGN KEY (company_id, employee_id)  REFERENCES employees (company_id, id),
  FOREIGN KEY (company_id, responded_by) REFERENCES employees (company_id, id),
  FOREIGN KEY (company_id, assigned_by)  REFERENCES employees (company_id, id)
);
CREATE INDEX shift_assignments_employee_idx ON shift_assignments (company_id, employee_id);
CREATE INDEX shift_assignments_event_idx ON shift_assignments (company_id, event_id, shift_id);

-- Asked right away if the event is confirmed: a new assignment; someone who had declined and is asked again;
-- and someone who was never asked but says yes (declined on their behalf during planning, for example).
-- On a tentative event asked_at stays empty, so the check above refuses the yes.
-- The share lock makes this and a simultaneous confirmation or time change take turns.
CREATE FUNCTION app.ask_when_assigned() RETURNS trigger LANGUAGE plpgsql
AS $$ BEGIN
  SELECT CASE WHEN e.status = 'confirmed' THEN now() END INTO NEW.asked_at
    FROM public.events e WHERE e.company_id = NEW.company_id AND e.id = NEW.event_id FOR SHARE;
  IF TG_OP = 'UPDATE' AND NEW.response = 'pending' THEN NEW.asked_because := 'asked_again'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER ask BEFORE INSERT ON shift_assignments
  FOR EACH ROW EXECUTE FUNCTION app.ask_when_assigned();
CREATE TRIGGER ask_again BEFORE UPDATE OF response ON shift_assignments
  FOR EACH ROW WHEN (OLD.response = 'declined' AND NEW.response = 'pending' OR OLD.asked_at IS NULL AND NEW.response = 'accepted')
  EXECUTE FUNCTION app.ask_when_assigned();

CREATE FUNCTION app.keep_answer_time() RETURNS trigger LANGUAGE plpgsql
AS $$ BEGIN
  NEW.answered_at := coalesce(NEW.responded_at, OLD.answered_at);
  RETURN NEW;
END $$;
CREATE TRIGGER keep_answer_time BEFORE INSERT OR UPDATE ON shift_assignments
  FOR EACH ROW EXECUTE FUNCTION app.keep_answer_time();

-- For a restored event: an old yes does not count any more, a no stays, and nobody counts as asked until the
-- event is confirmed again. Like the next one, it only touches shifts that are not over: work already done keeps
-- its answer.
CREATE FUNCTION app.forget_answers(p_company uuid, p_event uuid) RETURNS void LANGUAGE sql
AS $$
  UPDATE public.shift_assignments a
     SET asked_at      = NULL,
         response      = CASE a.response WHEN 'declined' THEN 'declined' ELSE 'pending' END,
         responded_at  = CASE a.response WHEN 'declined' THEN a.responded_at END,
         responded_by  = CASE a.response WHEN 'declined' THEN a.responded_by END,
         asked_because = CASE a.response WHEN 'declined' THEN a.asked_because ELSE 'restored' END
    FROM public.event_shifts s
   WHERE s.id = a.shift_id AND s.ends_at > now()
     AND a.company_id = p_company AND a.event_id = p_event AND a.asked_at IS NOT NULL
$$;

-- Event confirmed: everyone still pending is asked now.
CREATE FUNCTION app.ask_when_confirmed() RETURNS trigger LANGUAGE plpgsql
AS $$ BEGIN
  IF NEW.status = 'confirmed' THEN
    UPDATE public.shift_assignments a SET asked_at = now()
      FROM public.event_shifts s
     WHERE s.id = a.shift_id AND s.ends_at > now()
       AND a.company_id = NEW.company_id AND a.event_id = NEW.id AND a.response = 'pending';
  ELSIF NEW.status = 'tentative' THEN
    PERFORM app.forget_answers(NEW.company_id, NEW.id);
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER ask AFTER UPDATE OF status ON events
  FOR EACH ROW WHEN (NEW.status <> OLD.status) EXECUTE FUNCTION app.ask_when_confirmed();

-- Shift moved: an old yes never counts for new times. Only this shift's people are asked again, and
-- only if the old or the new start is still ahead (a shift already running just ends later or earlier).
-- A shift that was over and now is not: someone never asked, because it was over when the event was confirmed,
-- is asked for the first time; on a restored event, the answers are forgotten as they were for the other shifts;
-- and whoever was deactivated since is declined, as they were for the other shifts, by the one who moves it.
CREATE FUNCTION app.ask_when_shift_moves() RETURNS trigger LANGUAGE plpgsql
AS $$ DECLARE v_status text;
BEGIN
  SELECT status INTO v_status FROM public.events WHERE company_id = NEW.company_id AND id = NEW.event_id;
  UPDATE public.shift_assignments a
     SET response = 'declined', responded_at = now(),
         responded_by = (SELECT id FROM public.employees WHERE company_id = NEW.company_id AND user_id = app.current_user_id())
    FROM public.employees p
   WHERE p.company_id = a.company_id AND p.id = a.employee_id AND p.deactivated_at IS NOT NULL AND NEW.ends_at > now()
     AND a.company_id = NEW.company_id AND a.shift_id = NEW.id AND a.response <> 'declined';
  IF v_status = 'confirmed' THEN
    UPDATE public.shift_assignments a
       SET response = 'pending', responded_at = NULL, responded_by = NULL, asked_at = now(),
           asked_because = CASE WHEN a.asked_at IS NULL THEN a.asked_because ELSE 'times_changed' END
     WHERE a.company_id = NEW.company_id AND a.shift_id = NEW.id AND a.response <> 'declined'
       AND (a.asked_at IS NULL OR greatest(OLD.starts_at, NEW.starts_at) > now());
  ELSIF v_status = 'tentative' THEN
    PERFORM app.forget_answers(NEW.company_id, NEW.event_id);
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER ask AFTER UPDATE OF starts_at, ends_at ON event_shifts
  FOR EACH ROW WHEN (NEW.period <> OLD.period AND
                     (greatest(OLD.starts_at, NEW.starts_at) > now() OR OLD.ends_at <= now() AND NEW.ends_at > now()))
  EXECUTE FUNCTION app.ask_when_shift_moves();

-- A manager accepted that one person is on two overlapping shifts, of one event or of two. One row per
-- person and pair. It keeps both shift times as they were: if either has moved since, the row no longer
-- matches and the overlap counts as unconfirmed again. Taking the person off a shift removes the row.
CREATE TABLE crew_overlap_confirmations (
  company_id     uuid NOT NULL REFERENCES companies,
  employee_id    uuid NOT NULL,
  shift_id       uuid NOT NULL,              -- the smaller id of the two, so a pair is stored once
  other_shift_id uuid NOT NULL,
  period         tstzrange NOT NULL,
  other_period   tstzrange NOT NULL,
  confirmed_by   uuid NOT NULL,
  confirmed_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, employee_id, shift_id, other_shift_id),
  CONSTRAINT crew_overlap_pair_in_order CHECK (shift_id < other_shift_id),
  FOREIGN KEY (company_id, shift_id, employee_id)
    REFERENCES shift_assignments (company_id, shift_id, employee_id) ON DELETE CASCADE,
  FOREIGN KEY (company_id, other_shift_id, employee_id)
    REFERENCES shift_assignments (company_id, shift_id, employee_id) ON DELETE CASCADE,
  FOREIGN KEY (company_id, confirmed_by) REFERENCES employees (company_id, id)
);

-- ============================================================================
-- 5. EQUIPMENT ON EVENTS
--    Each line is booked for the event's gear times, or for its own times if it has them.
--    event_window and event_status are copies of the event, because a constraint can only look at its
--    own table. The copies cannot drift: they are part of the foreign key, so PostgreSQL itself
--    rewrites them (ON UPDATE CASCADE) when the event changes, and re-checks every rule below. If one
--    line does not fit, the whole change to the event is rolled back.
--    booked_window is what counts everywhere: own times if set, else the event's.
--    Only lines of a confirmed event reserve anything.
--    The rules that compare lines with each other are DEFERRABLE: normally checked at the end of each
--    statement, but a transaction that changes several lines or the event as well can postpone them
--    with SET CONSTRAINTS ALL DEFERRED, so half-moved lines never trip over each other.
-- ============================================================================
CREATE TABLE event_units (                   -- specific physical units
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id       uuid NOT NULL REFERENCES companies,
  event_id         uuid NOT NULL,
  unit_id          uuid NOT NULL,
  own_gear_out_at  timestamptz,              -- both NULL: this line follows the event
  own_gear_back_at timestamptz,
  event_window     tstzrange NOT NULL,       -- filled by trigger, then maintained by the foreign key
  event_status     text NOT NULL,            -- same
  booked_window    tstzrange NOT NULL GENERATED ALWAYS AS
                   (CASE WHEN own_gear_out_at < own_gear_back_at THEN tstzrange(own_gear_out_at, own_gear_back_at)
                         ELSE event_window END) STORED,
  created_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT event_units_own_times_in_order CHECK (
    (own_gear_out_at IS NULL AND own_gear_back_at IS NULL)
    OR (own_gear_out_at IS NOT NULL AND own_gear_back_at IS NOT NULL AND own_gear_out_at < own_gear_back_at)),
  FOREIGN KEY (company_id, unit_id) REFERENCES equipment_units (company_id, id),
  FOREIGN KEY (company_id, event_id, event_window, event_status)
    REFERENCES events (company_id, id, gear_window, status) ON UPDATE CASCADE,
  -- the same unit may be on one event twice, at different times
  CONSTRAINT event_units_line_not_repeated
    UNIQUE NULLS NOT DISTINCT (company_id, event_id, unit_id, own_gear_out_at, own_gear_back_at) DEFERRABLE,
  CONSTRAINT event_units_no_double_booking
    EXCLUDE USING gist (unit_id WITH =, booked_window WITH &&) WHERE (event_status = 'confirmed') DEFERRABLE
);
CREATE INDEX event_units_unit_idx ON event_units (company_id, unit_id);
CREATE INDEX event_units_own_back_idx ON event_units (company_id, own_gear_back_at) WHERE own_gear_back_at IS NOT NULL;

CREATE TABLE event_bulk_items (              -- a quantity of a bulk item
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id       uuid NOT NULL REFERENCES companies,
  event_id         uuid NOT NULL,
  item_id          uuid NOT NULL,
  tracking         text NOT NULL GENERATED ALWAYS AS ('bulk') STORED,   -- only bulk items allowed here
  quantity         integer NOT NULL CHECK (quantity BETWEEN 1 AND 100000),
  own_gear_out_at  timestamptz,
  own_gear_back_at timestamptz,
  event_window     tstzrange NOT NULL,
  event_status     text NOT NULL,
  booked_window    tstzrange NOT NULL GENERATED ALWAYS AS
                   (CASE WHEN own_gear_out_at < own_gear_back_at THEN tstzrange(own_gear_out_at, own_gear_back_at)
                         ELSE event_window END) STORED,
  created_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT event_bulk_items_own_times_in_order CHECK (
    (own_gear_out_at IS NULL AND own_gear_back_at IS NULL)
    OR (own_gear_out_at IS NOT NULL AND own_gear_back_at IS NOT NULL AND own_gear_out_at < own_gear_back_at)),
  FOREIGN KEY (company_id, item_id, tracking) REFERENCES equipment_items (company_id, id, tracking),
  FOREIGN KEY (company_id, event_id, event_window, event_status)
    REFERENCES events (company_id, id, gear_window, status) ON UPDATE CASCADE,
  -- lines of one item may overlap (10 all weekend and 5 more on Saturday); their quantities add up
  CONSTRAINT event_bulk_items_line_not_repeated
    UNIQUE NULLS NOT DISTINCT (company_id, event_id, item_id, own_gear_out_at, own_gear_back_at) DEFERRABLE
);
CREATE INDEX event_bulk_items_booking_idx ON event_bulk_items USING gist (item_id, booked_window)
  WHERE (event_status <> 'cancelled');
CREATE INDEX event_bulk_items_item_idx ON event_bulk_items (company_id, item_id);
CREATE INDEX event_bulk_items_own_back_idx ON event_bulk_items (company_id, own_gear_back_at) WHERE own_gear_back_at IS NOT NULL;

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
-- needs it as its first step: the trigger comes too late if an earlier step already locked a row (for
-- example renaming the event, then adding gear). app.start_change() in section 6 includes it.
CREATE FUNCTION app.lock_gear() RETURNS void LANGUAGE sql
AS $$ SELECT FROM public.companies WHERE id = app.current_company_id() FOR NO KEY UPDATE $$;
CREATE FUNCTION app.lock_gear_trigger() RETURNS trigger LANGUAGE plpgsql
AS $$ BEGIN PERFORM app.lock_gear(); RETURN NULL; END $$;
CREATE TRIGGER a_turn BEFORE INSERT OR DELETE OR UPDATE OF own_gear_out_at, own_gear_back_at ON event_units
  FOR EACH STATEMENT EXECUTE FUNCTION app.lock_gear_trigger();
CREATE TRIGGER a_turn BEFORE INSERT OR DELETE OR UPDATE OF quantity, own_gear_out_at, own_gear_back_at ON event_bulk_items
  FOR EACH STATEMENT EXECUTE FUNCTION app.lock_gear_trigger();
CREATE TRIGGER a_turn BEFORE UPDATE OF gear_out_at, gear_back_at, status ON events
  FOR EACH STATEMENT EXECUTE FUNCTION app.lock_gear_trigger();
CREATE TRIGGER a_turn BEFORE UPDATE OF bulk_quantity, archived_at ON equipment_items
  FOR EACH STATEMENT EXECUTE FUNCTION app.lock_gear_trigger();
CREATE TRIGGER a_turn BEFORE UPDATE OF status, item_id ON equipment_units
  FOR EACH STATEMENT EXECUTE FUNCTION app.lock_gear_trigger();

-- Copy window and status from the event. The key-share lock makes a concurrent change of the event and
-- this insert wait for each other, so the copy is never stale. Caller-supplied values are overwritten.
CREATE FUNCTION app.fill_from_event() RETURNS trigger LANGUAGE plpgsql
AS $$ BEGIN
  SELECT e.gear_window, e.status INTO NEW.event_window, NEW.event_status
    FROM public.events e
   WHERE e.company_id = NEW.company_id AND e.id = NEW.event_id
     FOR KEY SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Event not found' USING ERRCODE = 'foreign_key_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER fill_from_event BEFORE INSERT ON event_units
  FOR EACH ROW EXECUTE FUNCTION app.fill_from_event();
CREATE TRIGGER fill_from_event BEFORE INSERT ON event_bulk_items
  FOR EACH ROW EXECUTE FUNCTION app.fill_from_event();

-- New line on a confirmed event, or event confirmed: the unit must be in service and its item not
-- archived. Line or event moved: a unit out of service may move along (it is flagged), but a retired
-- unit or an archived item may not, and a booking already over is judged like a new one.
-- The share lock stops the unit being retired, or the item archived, at the same moment.
CREATE FUNCTION app.check_unit_bookable() RETURNS trigger LANGUAGE plpgsql
AS $$ DECLARE u record;
  -- OLD is NULL on insert. A booking that was already over counts as new when it is brought back.
  v_new boolean := OLD.event_status IS DISTINCT FROM 'confirmed' OR upper(OLD.booked_window) <= now();
BEGIN
  IF upper(NEW.booked_window) <= now() THEN RETURN NULL; END IF;       -- history is not re-judged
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
CREATE TRIGGER unit_bookable AFTER INSERT OR UPDATE ON event_units
  FOR EACH ROW WHEN (NEW.event_status = 'confirmed') EXECUTE FUNCTION app.check_unit_bookable();

-- Highest quantity of a bulk item booked at any single moment of a window. Counts confirmed events,
-- plus the lines of p_with_event as if it were confirmed, plus all tentative events if asked to.
-- Walks starts (+quantity) and ends (-quantity) in time order and takes the highest running total;
-- at equal times, ends come first. Bookings that overlap the window and all overlap each other also
-- share a moment inside the window, so the bookings need no clipping to it.
-- Runs as the owner: row-level security lets no range condition use an index, and this would then read the
-- item's whole history. So it must filter on the company itself, and counts nothing if none is set.
CREATE FUNCTION app.bulk_peak(p_item uuid, p_window tstzrange, p_with_event uuid DEFAULT NULL,
                              p_with_tentative boolean DEFAULT false)
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
  WITH b AS (
    SELECT booked_window, quantity FROM public.event_bulk_items
     WHERE company_id = app.current_company_id() AND item_id = p_item AND event_status <> 'cancelled' AND booked_window && p_window
       AND (event_status = 'confirmed' OR event_id = p_with_event OR p_with_tentative)
  ), change AS (
    SELECT lower(booked_window) AS at, quantity AS delta FROM b
    UNION ALL
    SELECT upper(booked_window), -quantity FROM b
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
    FROM public.equipment_items WHERE company_id = app.current_company_id() AND id = p_item AND tracking = 'bulk' FOR NO KEY UPDATE;
  -- Never return quietly here. This can run at COMMIT; if the company setting was changed meanwhile, the
  -- bookings are not counted, and the check would be skipped.
  IF NOT FOUND THEN RAISE EXCEPTION 'Bulk item not found' USING ERRCODE = 'foreign_key_violation'; END IF;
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
  PERFORM app.check_bulk_stock(NEW.item_id, NEW.booked_window);
  RETURN NULL;
END $$;
-- Also fires when the foreign key cascades a move or a confirmation.
CREATE CONSTRAINT TRIGGER bulk_stock AFTER INSERT OR UPDATE ON event_bulk_items DEFERRABLE
  FOR EACH ROW WHEN (NEW.event_status = 'confirmed') EXECUTE FUNCTION app.check_bulk_booking();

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
                  AND b.event_status = 'confirmed' AND upper(b.booked_window) > now()) THEN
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
                  WHERE b.unit_id = NEW.id AND b.event_status = 'confirmed' AND upper(b.booked_window) > now()) THEN
    RAISE EXCEPTION 'Unit "%" is booked on a current or future event', NEW.asset_label
      USING ERRCODE = 'check_violation', CONSTRAINT = 'equipment_still_booked';
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER unit_change AFTER UPDATE OF status, item_id ON equipment_units
  FOR EACH ROW WHEN (NEW.status = 'retired' OR NEW.item_id <> OLD.item_id)
  EXECUTE FUNCTION app.check_unit_change();

-- Everything that is wrong, or may become wrong, with one event's gear, judged as if it were confirmed.
-- One function for the warnings on a tentative event, the check before confirming and the check before
-- a move (change the rows first, call this, then keep or roll back). One row per line and other event.
--   booked          the unit is taken by a confirmed event, or twice at once on this one
--   too_few         more pieces are needed than owned at the busiest moment (needed, stock)
--   not_in_service  the unit is out of service or retired, or its item is archived
--   also_tentative  fits now, but a tentative event wants the same gear: a warning, never a refusal
CREATE FUNCTION app.gear_clashes(p_event uuid)
RETURNS TABLE (line_id uuid, item_name text, asset_label text, problem text, needed integer, stock integer,
               other_event_id uuid, other_event_name text, other_out_at timestamptz, other_back_at timestamptz)
LANGUAGE sql STABLE
AS $$
  SELECT m.id, i.name, u.asset_label,
         CASE WHEN b.event_status = 'tentative' AND b.event_id <> m.event_id THEN 'also_tentative' ELSE 'booked' END,
         NULL::integer, NULL::integer, o.id, o.name, lower(b.booked_window), upper(b.booked_window)
    FROM public.event_units m
    JOIN public.event_units b ON b.company_id = m.company_id AND b.unit_id = m.unit_id AND b.id <> m.id
                             AND b.booked_window && m.booked_window
                             AND (b.event_status <> 'cancelled' OR b.event_id = m.event_id)
    JOIN public.events o ON o.id = b.event_id
    JOIN public.equipment_units u ON u.id = m.unit_id
    JOIN public.equipment_items i ON i.id = u.item_id
   WHERE m.event_id = p_event
  UNION ALL
  SELECT m.id, i.name, u.asset_label, 'not_in_service', NULL, NULL, NULL, NULL, NULL, NULL
    FROM public.event_units m
    JOIN public.equipment_units u ON u.id = m.unit_id
    JOIN public.equipment_items i ON i.id = u.item_id
   WHERE m.event_id = p_event AND upper(m.booked_window) > now()
     AND (u.status <> 'in_service' OR i.archived_at IS NOT NULL)
  UNION ALL
  SELECT m.id, i.name, NULL, CASE WHEN p.firm > p.stock THEN 'too_few' ELSE 'also_tentative' END,
         CASE WHEN p.firm > p.stock THEN p.firm ELSE p.everyone END, p.stock,
         o.id, o.name, lower(b.booked_window), upper(b.booked_window)
    FROM public.event_bulk_items m
    JOIN public.equipment_items i ON i.id = m.item_id
   CROSS JOIN LATERAL (SELECT m.booked_window * tstzrange(now(), NULL) AS span) w
   CROSS JOIN LATERAL (SELECT CASE WHEN i.archived_at IS NULL THEN i.bulk_quantity ELSE 0 END AS stock,
                              app.bulk_peak(m.item_id, w.span, p_event) AS firm,
                              app.bulk_peak(m.item_id, w.span, p_event, true) AS everyone) p
    LEFT JOIN public.event_bulk_items b ON b.item_id = m.item_id AND b.event_id <> m.event_id
                             AND b.booked_window && w.span AND b.event_status <> 'cancelled'
                             AND b.event_status = CASE WHEN p.firm > p.stock THEN 'confirmed' ELSE 'tentative' END
    LEFT JOIN public.events o ON o.id = b.event_id
   WHERE m.event_id = p_event AND p.everyone > p.stock
$$;

-- One list for screens. security_invoker is essential: without it the view would bypass RLS.
CREATE VIEW event_equipment WITH (security_invoker = true) AS
  SELECT b.company_id, b.event_id, b.id AS line_id, i.id AS item_id, i.name AS item_name, u.id AS unit_id,
         u.asset_label, 1 AS quantity, lower(b.booked_window) AS gear_out_at, upper(b.booked_window) AS gear_back_at,
         b.own_gear_out_at IS NOT NULL AS has_own_times,
         (u.status <> 'in_service' OR i.archived_at IS NOT NULL) AND upper(b.booked_window) > now() AS needs_replacement
    FROM event_units b
    JOIN equipment_units u ON u.company_id = b.company_id AND u.id = b.unit_id
    JOIN equipment_items i ON i.company_id = u.company_id AND i.id = u.item_id
  UNION ALL
  SELECT b.company_id, b.event_id, b.id, i.id, i.name, NULL, NULL, b.quantity, lower(b.booked_window), upper(b.booked_window),
         b.own_gear_out_at IS NOT NULL,
         i.archived_at IS NOT NULL AND upper(b.booked_window) > now()
    FROM event_bulk_items b
    JOIN equipment_items i ON i.company_id = b.company_id AND i.id = b.item_id;

-- An event closes (becomes read-only) when its last gear is back and its last shift is over.
CREATE FUNCTION app.event_closes_at(p_event uuid) RETURNS timestamptz LANGUAGE sql STABLE
AS $$
  SELECT greatest(e.gear_back_at,
    (SELECT max(own_gear_back_at) FROM public.event_units      WHERE company_id = e.company_id AND event_id = e.id),
    (SELECT max(own_gear_back_at) FROM public.event_bulk_items WHERE company_id = e.company_id AND event_id = e.id),
    (SELECT max(ends_at)          FROM public.event_shifts     WHERE company_id = e.company_id AND event_id = e.id))
  FROM public.events e WHERE e.id = p_event
$$;

-- All events that are not closed, cancelled ones included. Asking event_closes_at() for every event the company
-- ever had takes longer each year; this reads only what is still ahead.
CREATE FUNCTION app.open_events() RETURNS SETOF uuid LANGUAGE sql STABLE
AS $$
  SELECT id       FROM public.events           WHERE gear_back_at > now()
  UNION SELECT event_id FROM public.event_shifts     WHERE ends_at > now()
  UNION SELECT event_id FROM public.event_units      WHERE own_gear_back_at > now()
  UNION SELECT event_id FROM public.event_bulk_items WHERE own_gear_back_at > now()
$$;

-- ============================================================================
-- 6. MESSAGES AND AUDIT
-- ============================================================================
-- One browser or installed app that agreed to receive push messages. A person can have several.
-- Deleted when they sign out there, when the push service says it is gone (404 or 410), or when the
-- person is deactivated.
CREATE TABLE push_subscriptions (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id  uuid NOT NULL REFERENCES companies,
  employee_id uuid NOT NULL,
  endpoint    text NOT NULL,                 -- address given by the browser
  p256dh      text NOT NULL,                 -- the browser's public key
  auth        text NOT NULL,                 -- shared secret, also from the browser
  device_name text,                          -- "iPhone", for the person's own device list
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, endpoint),             -- same device, next person signs in: the row changes owner
  FOREIGN KEY (company_id, employee_id) REFERENCES employees (company_id, id)
);
CREATE INDEX push_subscriptions_employee_idx ON push_subscriptions (company_id, employee_id);

-- The key of each press of a button that saved something, written in the same transaction as the change. A browser
-- or a person may send the same press again when the answer got lost: the primary key makes the second one fail as
-- a whole. Deleted by the worker after two days.
CREATE TABLE saved_requests (
  company_id  uuid NOT NULL REFERENCES companies,
  user_id     text NOT NULL,
  key         uuid NOT NULL,                 -- random, made by the browser
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, user_id, key)
);

-- One row per message to one person, written in the same transaction as the change it reports.
-- One save = at most one message per person, even if several of their shifts changed.
-- Stores values, never finished text and nothing personal. data holds only what cannot be read later:
--   changes: [{shift_id, change, name, old_starts_at, old_ends_at, old_time_zone, undid_yes}]  one entry per shift, soonest
--            first; change is one of the kinds below, name and old times are those before the save, and
--            old_time_zone is the event's before the save, only if it changed
--            undid_yes: true, if they had said yes before the save
--   old_place: [name, address]                                       only if the place changed
--   employee_id                                                      only for 'declined': who said no
-- kind is the most important change in the list and decides about SMS.
CREATE TABLE notifications (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id      uuid NOT NULL REFERENCES companies,
  employee_id     uuid NOT NULL,             -- who gets it
  event_id        uuid NOT NULL,
  kind            text NOT NULL,
  shift_starts_at timestamptz,               -- start of the earliest shift the message is about
  data            jsonb NOT NULL,
  is_urgent       boolean NOT NULL DEFAULT false,   -- set by trigger, whatever the caller says
  handled_at      timestamptz,               -- a manager pressed "I told them"
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, id),
  CONSTRAINT notifications_kind_known CHECK (kind IN ('assigned','asked_again','times_changed',
    'location_changed','cancelled','removed','declined')),
  -- without the list, app.live_changes() would take the message for outdated and it would never be sent
  CONSTRAINT notifications_list_changes CHECK (data @? '$.changes[*].shift_id'),
  CONSTRAINT notifications_ask_has_shift
    CHECK (kind NOT IN ('assigned','asked_again') OR shift_starts_at IS NOT NULL),
  FOREIGN KEY (company_id, employee_id) REFERENCES employees (company_id, id),
  FOREIGN KEY (company_id, event_id)    REFERENCES events (company_id, id)
);
CREATE INDEX notifications_employee_idx ON notifications (company_id, employee_id, created_at DESC);
CREATE INDEX notifications_event_idx ON notifications (company_id, event_id);

-- The queue: one row per message and channel, each with its own status and retries. The worker takes due
-- rows with FOR UPDATE SKIP LOCKED, sends, and stores the outcome. A failure never undoes the change.
CREATE TABLE notification_deliveries (
  company_id      uuid NOT NULL REFERENCES companies,
  notification_id uuid NOT NULL,
  channel         text NOT NULL CHECK (channel IN ('email','push','sms')),
  status          text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sent','failed','skipped')),
  attempts        integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),   -- set later after a failure; give up after 24 h
  sent_at         timestamptz,
  last_error      text,                      -- a short code such as 'no_address', never a name or number
  -- What the text said, because a retry says what is true by then, and push and SMS name only some shifts:
  told_until      timestamptz,               -- the text says how things were at this moment
  told_shifts     uuid[],                    -- the shifts it named; see app.untold()
  told_place      boolean,                   -- it named the place
  PRIMARY KEY (company_id, notification_id, channel),
  CONSTRAINT notification_deliveries_sent_has_time CHECK ((status = 'sent') = (sent_at IS NOT NULL)),
  CONSTRAINT notification_deliveries_sent_says_what CHECK (status <> 'sent' OR num_nulls(told_until, told_shifts, told_place) = 0),
  FOREIGN KEY (company_id, notification_id) REFERENCES notifications (company_id, id) ON DELETE CASCADE
);
CREATE INDEX notification_deliveries_due_idx ON notification_deliveries (company_id, next_attempt_at)
  WHERE status = 'pending';

-- The urgency rule, in one place. Cancellations and time changes are always urgent; being asked is
-- urgent when the shift starts within the company's urgent_notice_hours. Everything else never is.
-- Nothing at all may be sent about a tentative event.
CREATE FUNCTION app.prepare_notification() RETURNS trigger LANGUAGE plpgsql
AS $$ BEGIN
  IF EXISTS (SELECT FROM public.events
              WHERE company_id = NEW.company_id AND id = NEW.event_id AND status = 'tentative') THEN
    RAISE EXCEPTION 'No messages about a tentative event'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'notifications_not_while_tentative';
  END IF;
  NEW.is_urgent := NEW.kind IN ('cancelled','times_changed')
    OR NEW.kind IN ('assigned','asked_again') AND EXISTS (SELECT FROM public.companies
         WHERE id = NEW.company_id AND urgent_notice_hours > 0
           AND NEW.shift_starts_at <= now() + make_interval(hours => urgent_notice_hours));
  RETURN NEW;
END $$;
CREATE TRIGGER prepare BEFORE INSERT ON notifications
  FOR EACH ROW EXECUTE FUNCTION app.prepare_notification();

-- Email and push always, SMS only if urgent. The app role cannot add delivery rows itself, so no
-- bug in the app can send an SMS (which costs money) for anything else.
CREATE FUNCTION app.queue_deliveries() RETURNS trigger LANGUAGE plpgsql
SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$ BEGIN
  INSERT INTO public.notification_deliveries (company_id, notification_id, channel)
  SELECT NEW.company_id, NEW.id, c FROM unnest(ARRAY['email','push','sms']) c WHERE c <> 'sms' OR NEW.is_urgent;
  RETURN NULL;
END $$;
CREATE TRIGGER queue AFTER INSERT ON notifications
  FOR EACH ROW EXECUTE FUNCTION app.queue_deliveries();

-- Append-only: the app role can read it but not write it. Rows come only from the triggers further below.
CREATE TABLE audit_log (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  company_id    uuid NOT NULL REFERENCES companies,
  at            timestamptz NOT NULL DEFAULT clock_timestamp(),   -- not now(): see written_at in app.tell_crew()
  actor_user_id text,                        -- no foreign key: history outlives the login
  table_name    text NOT NULL,
  subject_id    uuid NOT NULL,               -- the record; for shifts, crew, gear lines and teams of an event, the event; for a team member, the person
  action        text NOT NULL CHECK (action IN ('insert','update','delete')),
  changes       jsonb NOT NULL               -- insert/delete: the row; update: {"column": [old, new]}
);
CREATE INDEX audit_log_subject_idx ON audit_log (company_id, subject_id, id DESC);

-- Every save that changes an event or anything on it has this frame, in one transaction:
--   before := app.start_change(event);   make the changes;   app.tell_crew(event, before);
-- start_change takes the locks, always in the same order (company, event), so that simultaneous saves of
-- one event take turns. Without the event lock, a shift moved while the event is being confirmed or a
-- person assigned would miss that person: new times, but no message. It returns the event's status and
-- what the crew know so far; NULL if there is no such event.
CREATE FUNCTION app.start_change(p_event uuid) RETURNS jsonb LANGUAGE plpgsql
AS $$ BEGIN
  PERFORM app.require_read_committed();      -- the read below must see what others saved while we waited
  PERFORM app.lock_gear();
  PERFORM FROM public.events WHERE id = p_event FOR NO KEY UPDATE;
  RETURN (SELECT jsonb_build_object('status', e.status, 'time_zone', e.time_zone, 'place', jsonb_build_array(e.location_name, e.location_address),
            'crew', (SELECT coalesce(jsonb_agg(jsonb_build_object('employee_id', a.employee_id, 'shift_id', s.id, 'name', s.name,
                              'starts_at', s.starts_at, 'ends_at', s.ends_at, 'asked_at', a.asked_at, 'response', a.response)), '[]')
                       FROM public.shift_assignments a JOIN public.event_shifts s ON s.id = a.shift_id
                      WHERE a.company_id = e.company_id AND a.event_id = e.id))
            FROM public.events e WHERE e.id = p_event);
END $$;

-- What a person still has to be told about an event: the difference between what they know and what is true.
-- One rule for the text of every message, for "Needs attention" and for app.tell_crew. One row per shift with a
-- change they have not heard of, and one with shift_id NULL if they do not know the new place.
--   They know of a shift, up to the moment it stands for:
--     what a text that got through said about it (notification_deliveries.told_until and told_shifts)
--     what a manager told them ("I told them": all up to that message)
--     how it was when they, or a manager for them, last answered for it
--   They know the place from any of these about any shift of the event, but from a text only if told_place. If none said
--   it, they looked it up when they first heard of the event.
--   So the times they know are the old times of the first message after that moment, and the place is read from the
--   audit log, because a new place is not told to everyone: not while the event is tentative, not after a no.
--   change: what to say. NULL: nothing, for example because all was changed back, or they never knew of the shift
--   and are not on it either.
--   old_*: what they know; NULL if they do not expect to come. message_ids: the messages that did not reach them.
CREATE FUNCTION app.untold(p_employee uuid, p_event uuid)
RETURNS TABLE (shift_id uuid, change text, name text, old_starts_at timestamptz, old_ends_at timestamptz, old_time_zone text,
               old_place jsonb, message_ids uuid[])
LANGUAGE sql STABLE
AS $$
  WITH m AS MATERIALIZED (
    SELECT id, created_at, handled_at, data FROM public.notifications
     WHERE employee_id = p_employee AND event_id = p_event AND kind <> 'declined'
  ), x AS MATERIALIZED (
    SELECT m.id, m.created_at, m.handled_at, (c.entry ->> 'shift_id')::uuid AS shift_id, c.entry
      FROM m, jsonb_array_elements(m.data -> 'changes') c(entry)
  ), a AS MATERIALIZED (
    SELECT * FROM public.shift_assignments WHERE employee_id = p_employee AND event_id = p_event
  ), told AS MATERIALIZED (
    SELECT d.* FROM m JOIN public.notification_deliveries d ON d.notification_id = m.id AND d.status = 'sent'
  ), spoken AS MATERIALIZED (
    SELECT x.shift_id, x.created_at AS until FROM x WHERE x.handled_at IS NOT NULL
    UNION ALL SELECT a.shift_id, a.answered_at FROM a
    UNION ALL SELECT (l.changes ->> 'shift_id')::uuid, (l.changes ->> 'answered_at')::timestamptz FROM public.audit_log l    -- since taken off
               WHERE l.subject_id = p_event AND l.table_name = 'shift_assignments' AND l.action = 'delete' AND l.changes ->> 'employee_id' = p_employee::text
  ), knows AS (
    SELECT h.shift_id, max(h.until) AS until FROM (SELECT * FROM spoken UNION ALL SELECT s, told.told_until FROM told, unnest(told.told_shifts) s) h
     WHERE h.until IS NOT NULL GROUP BY h.shift_id
  ), knows_place AS MATERIALIZED (
    SELECT coalesce(max(h.until) FILTER (WHERE h.place), min(h.until)) AS until
      FROM (SELECT until, true AS place FROM spoken UNION ALL SELECT told_until, told_place FROM told) h
  ), missed AS (
    SELECT x.shift_id, k.until, min(x.created_at) AS since, (array_agg(x.entry ORDER BY x.created_at))[1] AS first, array_agg(x.id ORDER BY x.created_at) AS ids,
           (array_agg(x.entry ->> 'name' ORDER BY x.created_at DESC))[1] AS name,
           (array_agg(x.entry ->> 'old_time_zone' ORDER BY x.created_at) FILTER (WHERE x.entry ? 'old_time_zone'))[1] AS old_time_zone,
           (array_agg(x.entry ->> 'change' ORDER BY x.created_at DESC) FILTER (WHERE x.entry ->> 'change' IN ('assigned', 'asked_again')))[1] AS question,
           bool_or(x.entry ? 'undid_yes') AS yes_undone
      FROM x LEFT JOIN knows k ON k.shift_id = x.shift_id
     WHERE x.created_at > coalesce(k.until, '-infinity') GROUP BY x.shift_id, k.until
  ), shifts AS (
    SELECT missed.*, o.*, e.status = 'confirmed' AS confirmed, s.id IS NOT NULL AS there, s.starts_at, s.ends_at, s.ends_at > now() AS ahead, a.response,
           CASE WHEN missed.old_time_zone <> e.time_zone THEN missed.old_time_zone END AS other_zone
      FROM missed JOIN public.events e ON e.id = p_event
      LEFT JOIN public.event_shifts s ON s.id = missed.shift_id
      LEFT JOIN a ON a.shift_id = missed.shift_id
      -- They expect to come if they knew of the shift and the first news they missed was not a question. Nor is a shift that
      -- was over and is now ahead a change to them: it is asked anew.
      LEFT JOIN LATERAL (SELECT (missed.first ->> 'old_starts_at')::timestamptz AS old_starts_at, (missed.first ->> 'old_ends_at')::timestamptz AS old_ends_at
                          WHERE missed.until IS NOT NULL AND missed.first ->> 'change' NOT IN ('assigned', 'asked_again')
                            AND NOT (a.response = 'pending' AND (missed.first ->> 'old_ends_at')::timestamptz <= missed.since)) o ON true
  ), place AS (
    SELECT jsonb_build_array(coalesce((array_agg(l.changes -> 'location_name' -> 0 ORDER BY l.id) FILTER (WHERE l.changes ? 'location_name'))[1], to_jsonb(e.location_name)),
                             coalesce((array_agg(l.changes -> 'location_address' -> 0 ORDER BY l.id) FILTER (WHERE l.changes ? 'location_address'))[1], to_jsonb(e.location_address))) AS known
      FROM public.events e JOIN public.audit_log l ON l.subject_id = e.id AND l.table_name = 'events' AND l.action = 'update'
                                                  AND l.changes ?| ARRAY['location_name', 'location_address'] AND l.at > (SELECT until FROM knows_place)
     WHERE e.id = p_event GROUP BY e.id
  )
  SELECT s.shift_id,
         CASE WHEN s.response = 'declined' THEN NULL
              WHEN s.response IS NULL OR NOT s.confirmed
                THEN CASE WHEN s.old_ends_at > now() THEN CASE WHEN s.there AND s.confirmed THEN 'removed' ELSE 'cancelled' END END
              WHEN NOT s.ahead THEN CASE WHEN s.old_ends_at > now() THEN 'times_changed' END
              WHEN s.response = 'pending' AND s.old_ends_at IS NULL THEN coalesce(s.question, CASE WHEN s.until IS NULL THEN 'assigned' ELSE 'asked_again' END)
              WHEN (s.starts_at, s.ends_at) <> (s.old_starts_at, s.old_ends_at) THEN 'times_changed'
              WHEN s.response = 'pending' AND s.yes_undone THEN 'asked_again' END,     -- moved and moved back, for example: only their yes is gone
         s.name, s.old_starts_at, s.old_ends_at, CASE WHEN s.old_ends_at IS NOT NULL THEN s.other_zone END, NULL, s.ids
    FROM shifts s
  UNION ALL
  SELECT NULL, CASE WHEN p.known <> jsonb_build_array(e.location_name, e.location_address)
                     AND e.status = 'confirmed' AND EXISTS (SELECT FROM a JOIN public.event_shifts s ON s.id = a.shift_id WHERE a.response <> 'declined' AND s.ends_at > now())
                    THEN 'location_changed' END, NULL, NULL, NULL, NULL, p.known,
         ARRAY(SELECT m.id FROM m WHERE m.created_at > (SELECT until FROM knows_place))
    FROM place p JOIN public.events e ON e.id = p_event
$$;

-- Compares the crew now with app.start_change() and writes one message per person, listing all that
-- changed for them. Covers confirming, cancelling, assigning, taking off, asking again, moving or
-- deleting shifts and a new place. Returns the number of messages; no difference, no message.
--   Nothing about a tentative event, about a shift over both before and after, or to inactive people. But someone who
--   has not heard yet that a shift was moved into the past, and is taken off it now, still expects to come: they are
--   told, with the times they know.
--   Only people who had been asked and had not declined hear about a change or cancellation.
CREATE FUNCTION app.tell_crew(p_event uuid, p_before jsonb) RETURNS integer LANGUAGE sql STRICT
AS $$
  WITH o AS (
    SELECT *, p_before ->> 'status' = 'confirmed' AND asked_at IS NOT NULL AND response <> 'declined' AS told
      FROM jsonb_to_recordset(p_before -> 'crew') AS x(employee_id uuid, shift_id uuid, name text, starts_at timestamptz,
                                                       ends_at timestamptz, asked_at timestamptz, response text)
  ), a AS (
    SELECT * FROM public.shift_assignments WHERE event_id = p_event
  ), known AS (                                 -- who still expects to come, although the shift was over before this save
    SELECT p.employee_id, u.shift_id, u.old_starts_at, u.old_ends_at
      FROM (SELECT DISTINCT employee_id FROM o WHERE told AND ends_at <= now()) p CROSS JOIN LATERAL app.untold(p.employee_id, p_event) u
     WHERE u.change IN ('cancelled', 'removed')
  ), c AS (
    SELECT e.company_id, coalesce(o.employee_id, a.employee_id) AS employee_id, coalesce(o.shift_id, a.shift_id) AS shift_id,
           o.name, coalesce(known.old_starts_at, o.starts_at) AS old_starts_at, coalesce(known.old_ends_at, o.ends_at) AS old_ends_at, o.told AND o.response = 'accepted' AS yes,
           coalesce(known.old_starts_at, s.starts_at, o.starts_at) AS starts_at,
           CASE WHEN o.shift_id IS NOT NULL AND e.time_zone <> p_before ->> 'time_zone' THEN p_before ->> 'time_zone' END AS old_time_zone,
           jsonb_build_array(e.location_name, e.location_address) <> p_before -> 'place' AS new_place,
           CASE WHEN o.told AND (e.status = 'cancelled' OR s.id IS NULL) THEN 'cancelled'
                WHEN o.told AND a.shift_id IS NULL THEN 'removed'
                WHEN o.told AND a.response <> 'declined' AND (s.starts_at, s.ends_at) <> (o.starts_at, o.ends_at) THEN 'times_changed'
                WHEN a.response = 'pending' AND a.asked_at IS DISTINCT FROM o.asked_at
                  THEN CASE WHEN o.asked_at IS NULL AND a.asked_because NOT IN ('restored', 'asked_again') THEN 'assigned' ELSE 'asked_again' END
                WHEN o.told AND a.response <> 'declined' AND jsonb_build_array(e.location_name, e.location_address) <> p_before -> 'place'
                  THEN 'location_changed' END AS change
      FROM o FULL JOIN a ON a.employee_id = o.employee_id AND a.shift_id = o.shift_id
      JOIN public.events e ON e.id = p_event AND e.status <> 'tentative'
      LEFT JOIN public.event_shifts s ON s.id = coalesce(o.shift_id, a.shift_id)
      LEFT JOIN known ON known.employee_id = o.employee_id AND known.shift_id = o.shift_id AND o.told AND o.ends_at <= now()
     WHERE greatest(o.ends_at, s.ends_at, known.old_ends_at) > now()
  ), t AS MATERIALIZED (
    SELECT clock_timestamp() AS written_at     -- not now(): saves that waited for each other must be in the order in which they happened
  ), n AS (
    INSERT INTO public.notifications (company_id, event_id, employee_id, kind, shift_starts_at, created_at, data)
    SELECT c.company_id, p_event, c.employee_id, k.kinds[min(array_position(k.kinds, c.change))], min(c.starts_at), t.written_at,
           jsonb_strip_nulls(jsonb_build_object(
             'changes', jsonb_agg(jsonb_build_object('shift_id', c.shift_id, 'change', c.change, 'name', c.name,
                                    'old_starts_at', c.old_starts_at, 'old_ends_at', c.old_ends_at,
                                    'old_time_zone', c.old_time_zone, 'undid_yes', nullif(c.yes, false)) ORDER BY c.starts_at, c.shift_id),
             'old_place', CASE WHEN bool_or(c.new_place AND c.change IN ('times_changed', 'location_changed')) THEN p_before -> 'place' END))
      FROM c JOIN public.employees p ON p.id = c.employee_id AND p.deactivated_at IS NULL
     CROSS JOIN (SELECT ARRAY['cancelled','times_changed','assigned','asked_again','removed','location_changed']) k(kinds)
     CROSS JOIN t
     WHERE c.change IS NOT NULL
     GROUP BY c.company_id, c.employee_id, k.kinds, t.written_at
    RETURNING 1
  )
  SELECT count(*)::integer FROM n
$$;

-- What of a message is still true; NULL = outdated, and it is not sent. Asked by the worker just before each send,
-- because a retry can come hours later. app.untold() then adds what else the person missed about these shifts.
--   cancelled, removed               the person is not (again) expected on that shift, and it was not over
--   assigned, asked_again            still waiting for the answer
--   times_changed, location_changed  still expected on that shift; new times also if it is over by them but
--                                    not by the old ones, or the person would still come
--   declined (to a manager)          the no still stands
-- "Expected" needs a confirmed event and a shift that is ahead, which means not over.
CREATE FUNCTION app.live_changes(p_notification uuid) RETURNS jsonb LANGUAGE sql STABLE
AS $$
  WITH c AS MATERIALIZED (     -- unpacked first: under row-level security, a join on a cast from JSON cannot use an index
    SELECT n.company_id, coalesce((n.data ->> 'employee_id')::uuid, n.employee_id) AS employee_id, x.nr, x.entry,
           (x.entry ->> 'shift_id')::uuid AS shift_id, x.entry ->> 'change' AS change, (x.entry ->> 'old_ends_at')::timestamptz AS old_ends_at
      FROM public.notifications n, jsonb_array_elements(n.data -> 'changes') WITH ORDINALITY x(entry, nr)
     WHERE n.id = p_notification
  )
  SELECT jsonb_agg(c.entry ORDER BY c.nr)
    FROM c LEFT JOIN LATERAL (SELECT a.response, s.ends_at > now() AS ahead
                                FROM public.shift_assignments a
                                JOIN public.event_shifts s ON s.id = a.shift_id
                                JOIN public.events e ON e.id = s.event_id AND e.status = 'confirmed'
                               WHERE a.company_id = c.company_id AND a.shift_id = c.shift_id AND a.employee_id = c.employee_id
                               LIMIT 1) expected ON true
   WHERE CASE WHEN c.change IN ('cancelled', 'removed') THEN (expected.ahead AND expected.response <> 'declined') IS NOT TRUE AND c.old_ends_at > now()
              WHEN c.change IN ('assigned', 'asked_again') THEN expected.ahead AND expected.response = 'pending'
              WHEN c.change = 'declined' THEN expected.ahead AND expected.response = 'declined'
              WHEN c.change = 'times_changed' THEN (expected.ahead OR c.old_ends_at > now()) AND expected.response <> 'declined'
              ELSE expected.ahead AND expected.response <> 'declined' END
$$;

-- Trigger arguments are columns to leave out (noise, or personal data we may have to erase later).
CREATE FUNCTION app.write_audit() RETURNS trigger LANGUAGE plpgsql
SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  o jsonb := CASE WHEN TG_OP <> 'INSERT' THEN to_jsonb(OLD) - coalesce(TG_ARGV::text[], '{}') END;
  n jsonb := CASE WHEN TG_OP <> 'DELETE' THEN to_jsonb(NEW) - coalesce(TG_ARGV::text[], '{}') END;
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
          coalesce(r ->> 'event_id', r ->> 'id', r ->> 'employee_id')::uuid, lower(TG_OP), c);
  RETURN NULL;
END $$;

CREATE TRIGGER audit AFTER INSERT OR UPDATE ON events FOR EACH ROW
  EXECUTE FUNCTION app.write_audit('created_at','updated_at','version','gear_window');
CREATE TRIGGER audit AFTER INSERT OR UPDATE OR DELETE ON event_shifts FOR EACH ROW
  EXECUTE FUNCTION app.write_audit('created_at','period');
CREATE TRIGGER audit AFTER INSERT OR UPDATE OR DELETE ON shift_assignments FOR EACH ROW
  EXECUTE FUNCTION app.write_audit('created_at');
CREATE TRIGGER audit AFTER INSERT OR DELETE OR UPDATE OF own_gear_out_at, own_gear_back_at ON event_units FOR EACH ROW
  EXECUTE FUNCTION app.write_audit('created_at','event_window','event_status','booked_window');
CREATE TRIGGER audit AFTER INSERT OR DELETE OR UPDATE OF quantity, own_gear_out_at, own_gear_back_at ON event_bulk_items FOR EACH ROW
  EXECUTE FUNCTION app.write_audit('created_at','event_window','event_status','booked_window','tracking');
CREATE TRIGGER audit AFTER INSERT OR UPDATE OR DELETE ON equipment_items FOR EACH ROW
  EXECUTE FUNCTION app.write_audit('created_at','updated_at');
CREATE TRIGGER audit AFTER INSERT OR UPDATE OR DELETE ON equipment_units FOR EACH ROW
  EXECUTE FUNCTION app.write_audit('created_at','updated_at','tracking');
CREATE TRIGGER audit AFTER INSERT OR UPDATE OR DELETE ON employees FOR EACH ROW
  EXECUTE FUNCTION app.write_audit('created_at','updated_at','full_name','email','phone','notes');

-- ============================================================================
-- 7. TEAMS
-- ============================================================================
-- A named group of people ("Sound crew"). A person can be in several.
CREATE TABLE teams (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies,
  name       text NOT NULL CHECK (btrim(name) <> ''),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, id)
);
CREATE UNIQUE INDEX teams_name_key ON teams (company_id, lower(name));

-- A leader without any other right may assign this team's people and answer for them, on the events of the team.
CREATE TABLE team_members (
  company_id  uuid NOT NULL REFERENCES companies,
  team_id     uuid NOT NULL,
  employee_id uuid NOT NULL,
  is_leader   boolean NOT NULL DEFAULT false,
  PRIMARY KEY (company_id, team_id, employee_id),
  FOREIGN KEY (company_id, team_id)     REFERENCES teams (company_id, id) ON DELETE CASCADE,
  FOREIGN KEY (company_id, employee_id) REFERENCES employees (company_id, id)
);
CREATE INDEX team_members_employee_idx ON team_members (company_id, employee_id);

-- Whoever becomes a leader gets more rights, as with a new role: a link that a manager made before must not carry them.
CREATE FUNCTION app.new_leader() RETURNS trigger LANGUAGE plpgsql
AS $$ BEGIN
  UPDATE public.invitations SET revoked_at = now()
   WHERE company_id = NEW.company_id AND employee_id = NEW.employee_id AND accepted_at IS NULL AND revoked_at IS NULL;
  RETURN NULL;
END $$;
CREATE TRIGGER new_leader_added AFTER INSERT ON team_members FOR EACH ROW WHEN (NEW.is_leader) EXECUTE FUNCTION app.new_leader();
CREATE TRIGGER new_leader AFTER UPDATE ON team_members FOR EACH ROW WHEN (NEW.is_leader AND NOT OLD.is_leader) EXECUTE FUNCTION app.new_leader();

-- The teams that work on an event. Decides who sees it: leaders, and managers with sees_only_teams.
CREATE TABLE event_teams (
  company_id uuid NOT NULL REFERENCES companies,
  event_id   uuid NOT NULL,
  team_id    uuid NOT NULL,
  PRIMARY KEY (company_id, event_id, team_id),
  FOREIGN KEY (company_id, event_id) REFERENCES events (company_id, id),
  FOREIGN KEY (company_id, team_id)  REFERENCES teams (company_id, id) ON DELETE CASCADE
);
CREATE INDEX event_teams_team_idx ON event_teams (company_id, team_id);

-- ============================================================================
-- 8. GOOGLE CALENDAR
-- ============================================================================
-- Permission to write into one Google account. The app makes a calendar of its own there and touches no other.
--   personal  the shifts of this person
--   company   all confirmed events; employee_id is the owner who connected it
-- A connection is never deleted by the app itself: it sets ended_at, and the worker then takes what is still ahead
-- out of the calendar, gives the permission back to Google and deletes the row.
CREATE TABLE calendar_connections (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id      uuid NOT NULL REFERENCES companies,
  employee_id     uuid NOT NULL,
  kind            text NOT NULL CHECK (kind IN ('personal','company')),
  google_sub      text NOT NULL,             -- Google's own number of the account; the address can change
  google_email    text NOT NULL,             -- only to show which account it is
  refresh_token   text NOT NULL,             -- encrypted by the app, see src/lib/secret-box.ts
  shares_busy     boolean NOT NULL DEFAULT false,   -- agreed that planners see when they are busy
  calendar_id     text,                      -- the calendar the app made; NULL until then
  calendar_label  text,                      -- the company's name and time zone as that calendar has them; NULL: not known
  ended_at        timestamptz,
  refused_at      timestamptz,               -- Google no longer accepts the permission: waits until it is given again
  attempts        integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  last_error      text,                      -- a short code
  synced_at       timestamptz,               -- when everything was last in place
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, id),
  CONSTRAINT calendar_connections_busy_is_personal CHECK (kind = 'personal' OR NOT shares_busy),
  FOREIGN KEY (company_id, employee_id) REFERENCES employees (company_id, id)
);
CREATE UNIQUE INDEX calendar_connections_one_per_person ON calendar_connections (company_id, employee_id)
  WHERE kind = 'personal' AND ended_at IS NULL;
CREATE UNIQUE INDEX calendar_connections_one_per_company ON calendar_connections (company_id)
  WHERE kind = 'company' AND ended_at IS NULL;

-- What stands in the calendar, as last sent. subject_id is the shift or, in the company calendar, the event.
-- content_hash begins with '?' from just before Google is asked until its answer is stored: the entry may stand there or
-- not, so it counts as different from everything until that is known.
CREATE TABLE calendar_entries (
  company_id    uuid NOT NULL REFERENCES companies,
  connection_id uuid NOT NULL,
  subject_id    uuid NOT NULL,
  content_hash  text NOT NULL,
  ends_at       timestamptz NOT NULL,
  PRIMARY KEY (company_id, connection_id, subject_id),
  FOREIGN KEY (company_id, connection_id) REFERENCES calendar_connections (company_id, id) ON DELETE CASCADE
);

-- The difference between what should stand in the calendars and what does. No other code has to remember to report a
-- change, so none can be forgotten. content NULL: take it out. Entries that are over are left as they are, a record.
CREATE FUNCTION app.calendar_changes(p_connection uuid)
RETURNS TABLE (subject_id uuid, content jsonb, content_hash text, ends_at timestamptz, is_new boolean)
LANGUAGE sql STABLE
AS $$
  WITH c AS MATERIALIZED (
    SELECT * FROM public.calendar_connections WHERE id = p_connection
  ), wanted AS (
    SELECT s.id AS subject_id, s.ends_at, jsonb_build_object('event_id', e.id, 'event', e.name, 'shift', s.name, 'duty', a.duty,
             'answered', a.response = 'accepted', 'place', e.location_name, 'address', e.location_address, 'time_zone', e.time_zone,
             'starts_at', extract(epoch FROM s.starts_at), 'ends_at', extract(epoch FROM s.ends_at)) AS content
      FROM c JOIN public.shift_assignments a ON a.company_id = c.company_id AND a.employee_id = c.employee_id
                                            AND a.response <> 'declined' AND a.asked_at IS NOT NULL
      JOIN public.event_shifts s ON s.id = a.shift_id
      JOIN public.events e ON e.id = s.event_id AND e.status = 'confirmed'
     WHERE c.kind = 'personal' AND c.ended_at IS NULL
    UNION ALL
    SELECT e.id, e.ends_at, jsonb_build_object('event_id', e.id, 'event', e.name, 'place', e.location_name, 'address', e.location_address,
             'time_zone', e.time_zone, 'starts_at', extract(epoch FROM e.starts_at), 'ends_at', extract(epoch FROM e.ends_at))
      FROM c JOIN public.events e ON e.company_id = c.company_id AND e.status = 'confirmed' AND e.called_off_at IS NULL
     WHERE c.kind = 'company' AND c.ended_at IS NULL
  )
  SELECT coalesce(w.subject_id, x.subject_id), w.content, md5(w.content::text), coalesce(w.ends_at, x.ends_at), x.subject_id IS NULL
    FROM wanted w FULL JOIN (SELECT n.* FROM public.calendar_entries n JOIN c ON n.company_id = c.company_id AND n.connection_id = c.id) x
      ON x.subject_id = w.subject_id
   WHERE greatest(w.ends_at, x.ends_at) > now() AND md5(w.content::text) IS DISTINCT FROM x.content_hash
   ORDER BY 4, 1
$$;

CREATE TRIGGER audit AFTER INSERT OR UPDATE OR DELETE ON teams FOR EACH ROW EXECUTE FUNCTION app.write_audit('created_at');
CREATE TRIGGER audit AFTER INSERT OR UPDATE OR DELETE ON team_members FOR EACH ROW EXECUTE FUNCTION app.write_audit();
CREATE TRIGGER audit AFTER INSERT OR DELETE ON event_teams FOR EACH ROW EXECUTE FUNCTION app.write_audit();

-- ============================================================================
-- 9. HOUSEKEEPING AND ACCESS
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

-- Five functions that must work before a company is known. SECURITY DEFINER = run as the owner.
-- For the worker: it goes through the companies one by one, setting app.company_id for each.
CREATE FUNCTION app.company_ids() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$ SELECT id FROM public.companies $$;

-- For the health check: how long the oldest message that should have left by now has been waiting. Grows
-- when the worker is stopped or stuck, which the worker itself could not report. A message that failed because
-- our account was refused, or the provider was broken or not reached, counts from when it was written: its next
-- try is always ahead. One that a provider asked us to send later (429, or email with 4xx) waits on purpose.
CREATE FUNCTION app.message_delay() RETURNS interval
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$ SELECT greatest(max(now() - CASE WHEN d.last_error ~ '_(401|403|408|5\d\d|[a-z]+)$' THEN n.created_at ELSE d.next_attempt_at END), '0')
        FROM public.notification_deliveries d JOIN public.notifications n ON n.id = d.notification_id
       WHERE d.status = 'pending' $$;

-- only_teams: NULL = no limit. leads: the teams this person leads.
CREATE FUNCTION app.companies_of_user(p_user text)
RETURNS TABLE (company_id uuid, company_name text, employee_id uuid, role text, only_teams uuid[], leads uuid[])
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$ SELECT c.id, c.name, e.id, e.role,
             CASE WHEN e.sees_only_teams THEN ARRAY(SELECT m.team_id FROM public.team_members m WHERE m.company_id = e.company_id AND m.employee_id = e.id) END,
             ARRAY(SELECT m.team_id FROM public.team_members m WHERE m.company_id = e.company_id AND m.employee_id = e.id AND m.is_leader)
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
-- Triggers fire without this right. With it, the app role could attach these functions to a temporary
-- table of its own and write any audit row or queue any SMS it likes.
REVOKE EXECUTE ON FUNCTION app.write_audit(), app.queue_deliveries() FROM eventapp_web;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA auth TO eventapp_web;

GRANT SELECT, UPDATE ON companies TO eventapp_web;                 -- created by a server command only
GRANT SELECT, INSERT, UPDATE ON events, employees TO eventapp_web; -- cancelled or deactivated, not deleted
GRANT SELECT, INSERT, UPDATE, DELETE ON invitations, equipment_categories, equipment_items, equipment_units,
  event_shifts, crew_overlap_confirmations, push_subscriptions TO eventapp_web;
-- Not shift_id or employee_id: a yes must never move to another shift or person. That is delete plus insert.
GRANT SELECT, INSERT, DELETE, UPDATE (duty, response, responded_at, responded_by, asked_at, asked_because)
  ON shift_assignments TO eventapp_web;
GRANT SELECT, INSERT, DELETE ON event_units, event_bulk_items TO eventapp_web;     -- never the copied columns
GRANT SELECT, INSERT, DELETE ON saved_requests TO eventapp_web;
GRANT UPDATE (own_gear_out_at, own_gear_back_at) ON event_units TO eventapp_web;
GRANT UPDATE (own_gear_out_at, own_gear_back_at, quantity) ON event_bulk_items TO eventapp_web;
GRANT SELECT, INSERT, UPDATE (handled_at) ON notifications TO eventapp_web;
GRANT SELECT, UPDATE (status, attempts, next_attempt_at, sent_at, last_error, told_until, told_shifts, told_place) ON notification_deliveries TO eventapp_web;
GRANT SELECT ON audit_log, event_equipment TO eventapp_web;
GRANT SELECT, INSERT, UPDATE, DELETE ON teams, team_members, calendar_connections, calendar_entries TO eventapp_web;
GRANT SELECT, INSERT, DELETE ON event_teams TO eventapp_web;

COMMIT;
