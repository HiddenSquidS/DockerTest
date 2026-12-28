-- Teams, team leaders, managers limited to teams, and Google Calendar.
ALTER TABLE employees ADD COLUMN sees_only_teams boolean NOT NULL DEFAULT false;
ALTER TABLE employees ADD CONSTRAINT employees_only_managers_are_limited CHECK (NOT sees_only_teams OR role = 'manager');

ALTER TABLE auth.users ADD COLUMN google_known_at timestamptz;
-- Set for good by the first Google account of a login. Only before that may the email address decide who someone is
-- (FR-ACC-7): after disconnecting, whoever holds the address at Google by then does not get in with it.
CREATE FUNCTION app.know_google() RETURNS trigger LANGUAGE plpgsql
AS $$ BEGIN
  UPDATE auth.users SET google_known_at = now() WHERE id = NEW.user_id AND google_known_at IS NULL;
  RETURN NULL;
END $$;
CREATE TRIGGER know_google AFTER INSERT ON auth.accounts FOR EACH ROW WHEN (NEW.provider_id = 'google') EXECUTE FUNCTION app.know_google();

-- ============================================================================
-- Teams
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
-- Google Calendar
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

-- Deactivating a person or changing their email or role cancels an unused link for good: whoever holds it
-- must not get a role it was not made for. Deactivating also stops push messages to their devices and ends their
-- Google calendars. The company calendar stands in the account of an owner, so it ends when they are one no more.
CREATE OR REPLACE FUNCTION app.close_access() RETURNS trigger LANGUAGE plpgsql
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

CREATE OR REPLACE FUNCTION app.write_audit() RETURNS trigger LANGUAGE plpgsql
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

CREATE TRIGGER audit AFTER INSERT OR UPDATE OR DELETE ON teams FOR EACH ROW EXECUTE FUNCTION app.write_audit('created_at');
CREATE TRIGGER audit AFTER INSERT OR UPDATE OR DELETE ON team_members FOR EACH ROW EXECUTE FUNCTION app.write_audit();
CREATE TRIGGER audit AFTER INSERT OR DELETE ON event_teams FOR EACH ROW EXECUTE FUNCTION app.write_audit();

DROP FUNCTION app.companies_of_user(text);
-- only_teams: NULL = no limit. leads: the teams this person leads.
CREATE FUNCTION app.companies_of_user(p_user text)
RETURNS TABLE (company_id uuid, company_name text, employee_id uuid, role text, only_teams uuid[], leads uuid[])
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$ SELECT c.id, c.name, e.id, e.role,
             CASE WHEN e.sees_only_teams THEN ARRAY(SELECT m.team_id FROM public.team_members m WHERE m.company_id = e.company_id AND m.employee_id = e.id) END,
             ARRAY(SELECT m.team_id FROM public.team_members m WHERE m.company_id = e.company_id AND m.employee_id = e.id AND m.is_leader)
        FROM public.employees e JOIN public.companies c ON c.id = e.company_id
       WHERE e.user_id = p_user AND e.deactivated_at IS NULL $$;

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['teams','team_members','event_teams','calendar_connections','calendar_entries'] LOOP
    EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY company_isolation ON %s TO eventapp_web
      USING (company_id = app.current_company_id()) WITH CHECK (company_id = app.current_company_id())', t);
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE, DELETE ON teams, team_members, calendar_connections, calendar_entries TO eventapp_web;
GRANT SELECT, INSERT, DELETE ON event_teams TO eventapp_web;
REVOKE EXECUTE ON FUNCTION app.companies_of_user(text), app.calendar_changes(uuid), app.new_leader(), app.know_google() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.companies_of_user(text), app.calendar_changes(uuid), app.new_leader(), app.know_google() TO eventapp_web;
