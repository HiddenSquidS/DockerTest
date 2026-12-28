-- Random load: data, one random action (t.op) and an independent judge (t.violations).
-- Run by run-tests.sh as superuser; the actions themselves run as the ordinary login.
SET client_min_messages = warning;
CREATE UNLOGGED TABLE t.outcome(op text, result text);
INSERT INTO companies(id,name,country,contact_phone) VALUES ('c0000000-0000-0000-0000-000000000000','Load','FR','+33100000000');
INSERT INTO equipment_items(company_id,item_group,name,tracking,bulk_quantity) SELECT 'c0000000-0000-0000-0000-000000000000','musical','bulk '||n,'bulk',10 FROM generate_series(1,4) n;
WITH i AS (INSERT INTO equipment_items(company_id,item_group,name,tracking) VALUES ('c0000000-0000-0000-0000-000000000000','musical','amp','individual') RETURNING id)
INSERT INTO equipment_units(company_id,item_id,asset_label) SELECT 'c0000000-0000-0000-0000-000000000000', id, 'AMP-'||n FROM i, generate_series(1,8) n;
INSERT INTO employees(company_id, full_name) SELECT 'c0000000-0000-0000-0000-000000000000', 'Emp '||n FROM generate_series(1,10) n;
SELECT t.event('c0000000-0000-0000-0000-000000000000', n, (n%40)||':00', (n%40+1+n%7)||':00', 30, CASE n%2 WHEN 0 THEN 'tentative' ELSE 'confirmed' END) FROM generate_series(1,60) n \g /dev/null
SELECT t.shift('c0000000-0000-0000-0000-000000000000', n, n%60+1, (n%40)||':00', (n%40+4)||':00') FROM generate_series(1,120) n \g /dev/null

CREATE FUNCTION t.hour() RETURNS timestamptz LANGUAGE sql VOLATILE AS $$ SELECT t.at(floor(random()*40) || ':00') $$;
CREATE PROCEDURE t.op() LANGUAGE plpgsql AS $$
DECLARE c uuid := 'c0000000-0000-0000-0000-000000000000'; o text; e uuid; e_status text; h timestamptz; own boolean := random() < 0.5;
  line uuid; sh uuid; emp uuid; seen tstzrange; blocked boolean; before jsonb; res text := 'done'; k text;
BEGIN
  SELECT id INTO e FROM events ORDER BY random() LIMIT 1;
  o := (ARRAY['bulk','bulk','unit','unit','retime','retime','move','move','confirm','confirm','confirm','undo','drop','stock','assign','assign','assign','answer','answer','answer','shift','again','unassign'])[1+floor(random()*23)];
  h := t.hour();
  BEGIN
    -- as the app does: lines, stock and answers apart, every save starts with start_change and ends with tell_crew
    IF o IN ('assign','shift') THEN SELECT event_id, id INTO e, sh FROM event_shifts ORDER BY random() LIMIT 1;
    ELSIF o IN ('again','unassign') THEN SELECT event_id, shift_id, employee_id INTO e, sh, emp FROM shift_assignments WHERE o='unassign' OR response='declined' ORDER BY random() LIMIT 1; END IF;
    IF o IN ('retime','stock') THEN PERFORM app.lock_gear(); ELSIF o <> 'answer' THEN before := app.start_change(e); END IF;
    IF o IN ('assign','again','unassign','shift') AND before->>'status' IS NOT DISTINCT FROM 'cancelled' THEN RAISE EXCEPTION USING ERRCODE='P0200'; END IF;
    IF o='bulk' THEN INSERT INTO event_bulk_items(company_id,event_id,item_id,quantity,own_gear_out_at,own_gear_back_at)
        SELECT c,e,id,2+floor(random()*5), CASE WHEN own THEN h END, CASE WHEN own THEN h+interval '3 hours' END FROM equipment_items WHERE tracking='bulk' ORDER BY random() LIMIT 2;
    ELSIF o='unit' THEN INSERT INTO event_units(company_id,event_id,unit_id,own_gear_out_at,own_gear_back_at)
        SELECT c,e,id, CASE WHEN own THEN h END, CASE WHEN own THEN h+interval '3 hours' END FROM equipment_units ORDER BY random() LIMIT 2;
    ELSIF o='retime' THEN
      SELECT id INTO line FROM event_units ORDER BY random() LIMIT 1;
      UPDATE event_units SET own_gear_out_at = CASE WHEN own THEN h END, own_gear_back_at = CASE WHEN own THEN h+interval '4 hours' END WHERE id=line;
      SELECT id INTO line FROM event_bulk_items ORDER BY random() LIMIT 1;
      UPDATE event_bulk_items SET quantity = 1+floor(random()*5), own_gear_out_at = CASE WHEN own THEN h END, own_gear_back_at = CASE WHEN own THEN h+interval '4 hours' END WHERE id=line;
    ELSIF o IN ('move','confirm') THEN
      -- change the rows, ask gear_clashes, then let the constraints decide: the two must agree
      SELECT status INTO e_status FROM events WHERE id=e FOR UPDATE;
      IF o='move' THEN PERFORM t.move_whole(e, h - (SELECT starts_at FROM events WHERE id=e)); before := NULL;
        IF e_status <> 'confirmed' THEN SET CONSTRAINTS ALL IMMEDIATE; RAISE EXCEPTION USING ERRCODE='P0200'; END IF;
      ELSE IF e_status <> 'tentative' THEN RAISE EXCEPTION USING ERRCODE='P0200'; END IF;
        SET CONSTRAINTS ALL DEFERRED; UPDATE events SET status='confirmed' WHERE id=e; END IF;
      blocked := EXISTS (SELECT FROM app.gear_clashes(e) WHERE problem <> 'also_tentative');
      BEGIN SET CONSTRAINTS ALL IMMEDIATE; res := CASE WHEN blocked THEN 'DISAGREE: listed but allowed' ELSE 'done' END;
      EXCEPTION WHEN exclusion_violation OR check_violation THEN res := CASE WHEN blocked THEN 'refused, and listed by gear_clashes' ELSE 'DISAGREE: refused but not listed' END; RAISE EXCEPTION USING ERRCODE='P0201'; END;
    ELSIF o='undo' THEN UPDATE events SET status=CASE status WHEN 'cancelled' THEN 'tentative' ELSE 'cancelled' END WHERE id=e;
    ELSIF o='drop' THEN DELETE FROM event_units WHERE event_id=e AND random()<0.5; DELETE FROM event_bulk_items WHERE event_id=e AND random()<0.5;
    ELSIF o='stock' THEN UPDATE equipment_items SET bulk_quantity=6+floor(random()*6) WHERE id=(SELECT id FROM equipment_items WHERE tracking='bulk' ORDER BY random() LIMIT 1);
    ELSIF o='assign' THEN INSERT INTO shift_assignments(company_id,event_id,shift_id,employee_id)
        SELECT c,e,sh,p.id FROM employees p ORDER BY random() LIMIT 1;
    ELSIF o='again' THEN UPDATE shift_assignments SET response='pending', responded_at=NULL, responded_by=NULL WHERE shift_id=sh AND employee_id=emp AND response='declined';
    ELSIF o='unassign' THEN DELETE FROM shift_assignments WHERE shift_id=sh AND employee_id=emp;
    ELSIF o='answer' THEN   -- "duty" keeps the shift times this person said yes to, for the judge
      SELECT a.shift_id, a.employee_id, s.period INTO sh, emp, seen FROM shift_assignments a JOIN event_shifts s ON s.id=a.shift_id WHERE a.asked_at IS NOT NULL ORDER BY random() LIMIT 1;
      IF random() < 0.3 THEN PERFORM pg_sleep(0.003); END IF;   -- the page has been open for a while
      PERFORM t.answer(sh, emp, CASE WHEN random()<0.9 THEN 'accepted' ELSE 'declined' END, seen);
      UPDATE shift_assignments SET duty = seen::text WHERE shift_id=sh AND employee_id=emp;
    ELSE UPDATE event_shifts SET starts_at=h, ends_at=h+interval '5 hours' WHERE id=sh; END IF;
    PERFORM app.tell_crew(e, before);
  EXCEPTION WHEN deadlock_detected THEN res := 'deadlock (app retries)';
    WHEN SQLSTATE 'P0200' THEN res := 'nothing to check';
    WHEN SQLSTATE 'P0201' THEN NULL;
    WHEN SQLSTATE 'P0100' THEN res := 'answer refused, times changed';
    WHEN OTHERS THEN GET STACKED DIAGNOSTICS k = CONSTRAINT_NAME; res := coalesce(nullif(k,''), 'UNEXPECTED '||SQLSTATE||' '||SQLERRM); END;
  INSERT INTO t.outcome VALUES (o, res);
END $$;
GRANT INSERT ON t.outcome TO eventapp_web;

-- Independent judge: works the times out from the base columns and counts by brute force at every whole
-- hour (all times here are whole hours). Shares no code with the schema.
CREATE VIEW t.line AS
  SELECT 'unit' AS kind, b.id, b.unit_id AS thing, 1 AS quantity, e.id AS event_id, e.status, coalesce(b.own_gear_out_at, e.gear_out_at) AS f, coalesce(b.own_gear_back_at, e.gear_back_at) AS u,
         b.booked_window, b.event_status FROM event_units b JOIN events e ON e.id=b.event_id
  UNION ALL SELECT 'bulk', b.id, b.item_id, b.quantity, e.id, e.status, coalesce(b.own_gear_out_at, e.gear_out_at), coalesce(b.own_gear_back_at, e.gear_back_at), b.booked_window, b.event_status
         FROM event_bulk_items b JOIN events e ON e.id=b.event_id;
CREATE VIEW t.violations AS
  SELECT 'more bulk out than owned' AS what FROM equipment_items i, generate_series(t.at('-300:00'), t.at('340:00'), '1 hour') h
   WHERE i.bulk_quantity < (SELECT sum(quantity) FROM t.line WHERE kind='bulk' AND thing=i.id AND status='confirmed' AND f<=h AND u>h)
  UNION ALL SELECT 'unit in two places' FROM t.line a JOIN t.line b ON a.kind='unit' AND b.kind='unit' AND a.thing=b.thing AND a.id<b.id
   WHERE a.status='confirmed' AND b.status='confirmed' AND a.f<b.u AND b.f<a.u
  UNION ALL SELECT 'line out of step with its event' FROM t.line WHERE (lower(booked_window), upper(booked_window), event_status) IS DISTINCT FROM (f, u, status)
  UNION ALL SELECT 'old yes counts for new times' FROM shift_assignments a JOIN event_shifts s ON s.id=a.shift_id WHERE a.response='accepted' AND a.duty IS DISTINCT FROM s.period::text
  UNION ALL SELECT 'on a confirmed event but never asked' FROM shift_assignments a JOIN events e ON e.id=a.event_id WHERE e.status='confirmed' AND a.asked_at IS NULL
  UNION ALL SELECT 'asked while tentative' FROM shift_assignments a JOIN events e ON e.id=a.event_id WHERE e.status='tentative' AND a.asked_at IS NOT NULL
  UNION ALL SELECT 'waiting for an answer nobody asked for' FROM shift_assignments a JOIN events e ON e.id=a.event_id WHERE e.status='confirmed' AND a.response='pending'
    AND NOT EXISTS (SELECT FROM notifications n WHERE n.event_id=a.event_id AND n.employee_id=a.employee_id AND n.created_at>=a.asked_at AND n.data @> jsonb_build_object('changes', jsonb_build_array(jsonb_build_object('shift_id', a.shift_id))))
  UNION ALL SELECT 'two messages to one person from one save' FROM notifications GROUP BY company_id, event_id, employee_id, created_at HAVING count(*) > 1;
