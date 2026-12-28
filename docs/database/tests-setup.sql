-- Two companies and small helpers for the tests. Run by run-tests.sh as superuser.
SET client_min_messages = warning;
INSERT INTO companies(id, name, country, contact_phone) VALUES
  ('a0000000-0000-0000-0000-000000000000','Company A','FR','+33100000000'), ('b0000000-0000-0000-0000-000000000000','Company B','DE','+49300000000');
INSERT INTO auth.users(id, name, email) VALUES ('ua','Owner A','oa@example.test'), ('ub','Owner B','ob@example.test');
INSERT INTO employees(id, company_id, user_id, role, full_name) VALUES
  ('a0000000-0000-0000-0001-000000000001','a0000000-0000-0000-0000-000000000000','ua','owner','Owner A'),
  ('b0000000-0000-0000-0001-000000000001','b0000000-0000-0000-0000-000000000000','ub','owner','Owner B');

CREATE SCHEMA t;
-- t.id(company, kind, n): fixed ids. Kinds: 1 employee, 2 item, 3 unit, 4 event, 5 shift
CREATE FUNCTION t.id(c uuid, kind int, n int) RETURNS uuid LANGUAGE sql IMMUTABLE AS
  $$ SELECT (left(c::text,18) || '-000' || kind || '-' || lpad(n::text,12,'0'))::uuid $$;
CREATE FUNCTION t.a(kind int, n int) RETURNS uuid LANGUAGE sql IMMUTABLE AS
  $$ SELECT t.id('a0000000-0000-0000-0000-000000000000', kind, n) $$;
CREATE FUNCTION t.ok(name text, pass boolean) RETURNS text LANGUAGE sql AS
  $$ SELECT CASE WHEN pass THEN 'ok   - ' ELSE 'FAIL - ' END || name $$;
CREATE FUNCTION t.fails(name text, cmd text, expected text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE s text; c text; BEGIN
  EXECUTE cmd; RETURN 'FAIL - ' || name || ' (no error)';
EXCEPTION WHEN OTHERS THEN
  GET STACKED DIAGNOSTICS s = RETURNED_SQLSTATE, c = CONSTRAINT_NAME;
  IF expected IN (s, c) THEN RETURN 'ok   - ' || name || '  [' || coalesce(nullif(c,''), s) || ']'; END IF;
  RETURN 'FAIL - ' || name || ' (got ' || s || ' ' || c || ': ' || SQLERRM || ')';
END $$;
-- Hour h of a day d days from now. Hours may pass 24.
CREATE FUNCTION t.at(h text, d int DEFAULT 30) RETURNS timestamptz LANGUAGE sql STABLE AS
  $$ SELECT date_trunc('day', now(), 'UTC') + make_interval(days => d) + h::interval $$;
CREATE FUNCTION t.event(c uuid, n int, s text, e text, d int DEFAULT 30, st text DEFAULT 'confirmed') RETURNS void LANGUAGE sql AS $$
  INSERT INTO events(id, company_id, name, location_name, time_zone, starts_at, ends_at, gear_out_at, gear_back_at, status)
  VALUES (t.id(c,4,n), c, 'event ' || n, 'Hall', 'Europe/Paris', t.at(s,d), t.at(e,d), t.at(s,d), t.at(e,d), st) $$;
CREATE FUNCTION t.move(n int, s text, e text) RETURNS void LANGUAGE sql AS $$
  UPDATE events SET starts_at = t.at(s), ends_at = t.at(e), gear_out_at = t.at(s), gear_back_at = t.at(e) WHERE name = 'event ' || n $$;
CREATE FUNCTION t.status(n int, st text) RETURNS void LANGUAGE sql AS
  $$ UPDATE events SET status = st WHERE name = 'event ' || n $$;
CREATE FUNCTION t.bulk(c uuid, n int, q int, item int DEFAULT 1, s text DEFAULT NULL, e text DEFAULT NULL) RETURNS void LANGUAGE sql AS $$
  INSERT INTO event_bulk_items(company_id, event_id, item_id, quantity, own_gear_out_at, own_gear_back_at)
  VALUES (c, t.id(c,4,n), t.id(c,2,item), q, t.at(s), t.at(e)) $$;
CREATE FUNCTION t.unit(c uuid, n int, u int, s text DEFAULT NULL, e text DEFAULT NULL) RETURNS void LANGUAGE sql AS $$
  INSERT INTO event_units(company_id, event_id, unit_id, own_gear_out_at, own_gear_back_at)
  VALUES (c, t.id(c,4,n), t.id(c,3,u), t.at(s), t.at(e)) $$;
CREATE FUNCTION t.shift(c uuid, n int, ev int, s text, e text, d int DEFAULT 30) RETURNS void LANGUAGE sql AS $$
  INSERT INTO event_shifts(id, company_id, event_id, name, starts_at, ends_at)
  VALUES (t.id(c,5,n), c, t.id(c,4,ev), 'shift ' || n, t.at(s,d), t.at(e,d)) $$;
CREATE FUNCTION t.assign(c uuid, sh int, emp int) RETURNS void LANGUAGE sql AS $$
  INSERT INTO shift_assignments(company_id, event_id, shift_id, employee_id)
  SELECT c, event_id, id, t.id(c,1,emp) FROM event_shifts WHERE id = t.id(c,5,sh) $$;
-- Query 5.5 of database-schema.md: event, own gear times and shifts move together, checked once at the end.
-- Follows FR-EVT-4: gear that is out keeps its gear-out time, a line that is over and a shift that has started stay.
CREATE FUNCTION t.moved(t timestamptz, by interval) RETURNS timestamptz LANGUAGE sql STABLE AS $$ SELECT CASE WHEN t <= now() THEN t ELSE t + by END $$;
CREATE FUNCTION t.move_whole(ev uuid, by interval) RETURNS void LANGUAGE plpgsql AS $$ DECLARE before jsonb := app.start_change(ev); BEGIN
  SET CONSTRAINTS ALL DEFERRED;
  UPDATE events SET starts_at = starts_at + by, ends_at = ends_at + by, gear_out_at = t.moved(gear_out_at, by), gear_back_at = t.moved(gear_back_at, by) WHERE id = ev;
  UPDATE event_units SET own_gear_out_at = t.moved(own_gear_out_at, by), own_gear_back_at = t.moved(own_gear_back_at, by) WHERE event_id = ev AND own_gear_back_at > now();
  UPDATE event_bulk_items SET own_gear_out_at = t.moved(own_gear_out_at, by), own_gear_back_at = t.moved(own_gear_back_at, by) WHERE event_id = ev AND own_gear_back_at > now();
  UPDATE event_shifts SET starts_at = starts_at + by, ends_at = ends_at + by WHERE event_id = ev AND starts_at > now();
  PERFORM app.tell_crew(ev, before);
END $$;
-- One save as the app makes it: start, any statement, tell. Returns the number of messages.
CREATE FUNCTION t.save(n int, cmd text) RETURNS int LANGUAGE plpgsql AS $$ DECLARE before jsonb := app.start_change(t.a(4,n)); BEGIN
  EXECUTE cmd; RETURN app.tell_crew(t.a(4,n), before);
END $$;
-- The messages of the last save of an event that sent any, as "person kind[+sms]: change shift, ...".
CREATE FUNCTION t.told(n int) RETURNS text LANGUAGE sql AS $$
  SELECT coalesce(string_agg(right(employee_id::text,1) || ' ' || kind || CASE WHEN is_urgent THEN '+sms' ELSE '' END || ': '
      || (SELECT string_agg((c->>'change') || ' ' || right(c->>'shift_id',2), ', ') FROM jsonb_array_elements(data->'changes') c)
      || CASE WHEN data ? 'old_place' THEN ', was at ' || (data->'old_place'->>0) ELSE '' END, ' | ' ORDER BY employee_id, created_at), 'nobody')
    FROM notifications WHERE event_id = t.a(4,n) AND created_at = (SELECT max(created_at) FROM notifications WHERE event_id = t.a(4,n)) $$;
-- What the worker would still send about an event, same form.
CREATE FUNCTION t.live(n int) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT coalesce(string_agg(right(employee_id::text,1) || ' ' || kind || ': '
      || (SELECT string_agg((c->>'change') || ' ' || right(c->>'shift_id',2), ', ') FROM jsonb_array_elements(app.live_changes(id)) c), ' | ' ORDER BY employee_id, created_at), 'nothing')
    FROM notifications WHERE event_id = t.a(4,n) $$;
-- Query 5.9 of database-schema.md. seen = the shift times the employee's page showed.
CREATE FUNCTION t.answer(sh uuid, emp uuid, ans text, seen tstzrange) RETURNS void LANGUAGE plpgsql AS $$ DECLARE r record; BEGIN
  SELECT s.period, e.status INTO r FROM events e JOIN event_shifts s ON s.event_id = e.id WHERE s.id = sh FOR SHARE;
  IF r.period IS DISTINCT FROM seen OR r.status <> 'confirmed' THEN RAISE EXCEPTION 'times changed, page is stale' USING ERRCODE = 'P0100'; END IF;
  UPDATE shift_assignments SET response = ans, responded_at = now(), responded_by = emp WHERE shift_id = sh AND employee_id = emp;
END $$;
-- Problems of an event's gear as "problem:what>other event", sorted.
CREATE FUNCTION t.clashes(ev int) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT coalesce(string_agg(problem || ':' || coalesce(asset_label, item_name || ' ' || needed || '/' || stock)
                  || coalesce('>' || other_event_name, ''), ', ' ORDER BY problem, asset_label, other_event_name), 'none')
    FROM app.gear_clashes(t.a(4, ev)) $$;
-- Makes a save and compares who was told what.
CREATE FUNCTION t.says(name text, n int, cmd text, expected text) RETURNS text LANGUAGE plpgsql AS $$ DECLARE got text; BEGIN
  got := CASE t.save(n, cmd) WHEN 0 THEN 'nobody' ELSE t.told(n) END;
  RETURN t.ok(name || CASE WHEN got = expected THEN '' ELSE ' (got: ' || got || ')' END, got = expected);
END $$;
GRANT USAGE ON SCHEMA t TO eventapp_web;
