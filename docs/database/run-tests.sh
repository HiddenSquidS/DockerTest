#!/usr/bin/env bash
# Builds a throwaway database as a NON-superuser owner, tests it as a separate non-owner login.
# Needs: superuser connection via PGHOST/PGUSER/PGPASSWORD. Touches only the names below.
set -euo pipefail
cd "$(dirname "$0")"
export PGHOST=${PGHOST:-localhost} PGUSER=${PGUSER:-app_dev} PGPASSWORD=${PGPASSWORD:-dev}
DB=eventapp_schema_test
A=a0000000-0000-0000-0000-000000000000
CABLE=a0000000-0000-0000-0002-0000000000aa
admin() { psql -X -q -v ON_ERROR_STOP=1 -d "$DB" "$@"; }
web()   { PGUSER=eventapp_test_login PGPASSWORD=test PGOPTIONS="-c app.company_id=$A -c app.user_id=ua" psql -X -q -At -d "$DB" "$@" 2>&1; }
FAILS=0
check() { if [ "$2" = "$3" ]; then echo "ok   - $1 ($2)"; else echo "FAIL - $1: got '$2', expected '$3'"; FAILS=$((FAILS+1)); fi; }

psql -X -q -d postgres -c "SET client_min_messages = warning" -c "DROP DATABASE IF EXISTS $DB" -c "DROP ROLE IF EXISTS eventapp_test_login" -c "DROP ROLE IF EXISTS eventapp_test_owner"
psql -X -q -d postgres -tAc "SELECT 1 FROM pg_roles WHERE rolname='eventapp_web'" | grep -q 1 || psql -X -q -d postgres -c "CREATE ROLE eventapp_web NOLOGIN"
psql -X -q -d postgres -c "CREATE ROLE eventapp_test_owner LOGIN PASSWORD 'test'" \
  -c "CREATE ROLE eventapp_test_login LOGIN PASSWORD 'test' IN ROLE eventapp_web" \
  -c "CREATE DATABASE $DB OWNER eventapp_test_owner"
PGUSER=eventapp_test_owner PGPASSWORD=test psql -X -q -v ON_ERROR_STOP=1 -d "$DB" -f "${SCHEMA:-schema.sql}"
echo "ok   - schema.sql loads on an empty database as a non-superuser owner"

admin <<SQL
SET client_min_messages = warning;
INSERT INTO companies(id, name) VALUES ('$A','Company A'), ('b0000000-0000-0000-0000-000000000000','Company B');
INSERT INTO auth.users(id, name, email) VALUES ('ua','Owner A','oa@example.test'), ('ub','Owner B','ob@example.test');
INSERT INTO employees(company_id, user_id, role, full_name) VALUES
  ('$A','ua','owner','Owner A'), ('b0000000-0000-0000-0000-000000000000','ub','owner','Owner B');
CREATE SCHEMA t;
CREATE FUNCTION t.ok(name text, pass boolean) RETURNS text LANGUAGE sql AS
  \$\$ SELECT CASE WHEN pass THEN 'ok   - ' ELSE 'FAIL - ' END || name \$\$;
CREATE FUNCTION t.fails(name text, cmd text, expected text) RETURNS text LANGUAGE plpgsql AS \$\$
DECLARE s text; c text; BEGIN
  EXECUTE cmd; RETURN 'FAIL - ' || name || ' (no error)';
EXCEPTION WHEN OTHERS THEN
  GET STACKED DIAGNOSTICS s = RETURNED_SQLSTATE, c = CONSTRAINT_NAME;
  IF expected IS NULL OR expected IN (s, c) THEN RETURN 'ok   - ' || name || '  [' || coalesce(nullif(c,''), s) || ']'; END IF;
  RETURN 'FAIL - ' || name || ' (got ' || s || ' ' || c || ': ' || SQLERRM || ')';
END \$\$;
CREATE FUNCTION t.at(h text, d int DEFAULT 30) RETURNS timestamptz LANGUAGE sql STABLE AS
  \$\$ SELECT date_trunc('day', now(), 'UTC') + make_interval(days => d) + h::interval \$\$;
CREATE FUNCTION t.event(c uuid, n int, s text, e text, d int DEFAULT 30) RETURNS void LANGUAGE sql AS \$\$
  INSERT INTO events(id, company_id, name, location_name, time_zone, starts_at, ends_at, gear_out_at, gear_back_at)
  VALUES ((left(c::text,18) || '-0004-' || lpad(n::text,12,'0'))::uuid, c, 'event ' || n, 'Hall', 'Europe/Paris', t.at(s,d), t.at(e,d), t.at(s,d), t.at(e,d)) \$\$;
CREATE FUNCTION t.move(n int, s text, e text) RETURNS void LANGUAGE sql AS \$\$
  UPDATE events SET starts_at = t.at(s), ends_at = t.at(e), gear_out_at = t.at(s), gear_back_at = t.at(e) WHERE name = 'event ' || n \$\$;
CREATE FUNCTION t.bulk(c uuid, n int, q int, item uuid DEFAULT 'a0000000-0000-0000-0002-000000000001') RETURNS void LANGUAGE sql AS \$\$
  INSERT INTO event_bulk_items(company_id, event_id, item_id, quantity) VALUES (c, (left(c::text,18) || '-0004-' || lpad(n::text,12,'0'))::uuid, item, q) \$\$;
CREATE FUNCTION t.unit(c uuid, n int, u int) RETURNS void LANGUAGE sql AS \$\$
  INSERT INTO event_units(company_id, event_id, unit_id) VALUES (c, (left(c::text,18) || '-0004-' || lpad(n::text,12,'0'))::uuid,
    (left(c::text,18) || '-0003-' || lpad(u::text,12,'0'))::uuid) \$\$;
-- the crew warning query from database-schema.md
CREATE FUNCTION t.crew_clashes(p_employee uuid, p_event uuid) RETURNS bigint LANGUAGE sql STABLE AS \$\$
  SELECT count(*) FROM events me JOIN event_assignments a ON a.company_id = me.company_id AND a.employee_id = p_employee
    AND a.event_id <> me.id AND a.response <> 'declined'
  JOIN events o ON o.company_id = a.company_id AND o.id = a.event_id AND o.is_active AND o.reservation && me.reservation
  WHERE me.id = p_event \$\$;
GRANT USAGE ON SCHEMA t TO eventapp_web;
SQL

OUT=$(PGUSER=eventapp_test_login PGPASSWORD=test psql -X -d "$DB" -f tests.sql 2>&1) || { echo "$OUT"; echo "tests.sql stopped on an error"; exit 1; }
echo "$OUT" | grep -v '^$'
FAILS=$((FAILS + $(echo "$OUT" | grep -c '^FAIL' || true)))

echo "# 10. Two sessions at once: the second one starts while the first is uncommitted"
web -c "INSERT INTO equipment_items(id,company_id,item_group,name,tracking,bulk_quantity) VALUES ('$CABLE','$A','miscellaneous','Race cable','bulk',10);
  SELECT t.event('$A', n, '09:00', '12:00', 60) FROM generate_series(100,160) n;
  INSERT INTO equipment_units(id,company_id,item_id,asset_label) SELECT ('a0000000-0000-0000-0003-0000000001'||lpad(n::text,2,'0'))::uuid,'$A','a0000000-0000-0000-0002-000000000002','RACE-'||n FROM generate_series(1,9) n" >/dev/null
# race <name> <first sql> <second sql> <expected text in second's output, or 'accepted'>
race() {
  local a b start ms; a=$(mktemp)
  web -c "BEGIN" -c "$2" -c "SELECT pg_sleep(1.5)" -c "COMMIT" >"$a" & local pid=$!
  sleep 0.5; start=$(date +%s%N); b=$(web -v VERBOSITY=verbose -c "$3" || true); ms=$(( ($(date +%s%N)-start)/1000000 )); wait $pid
  if grep -q ERROR "$a"; then echo "FAIL - $1: first session errored: $(cat "$a")"; FAILS=$((FAILS+1)); return; fi
  if [ "$4" = accepted ] && ! grep -q ERROR <<<"$b" || grep -q "$4" <<<"$b"; then
    echo "ok   - $1 (second waited ${ms} ms, then: $(grep -m1 ERROR <<<"$b" || echo accepted))"
  else echo "FAIL - $1: $b"; FAILS=$((FAILS+1)); fi
}
race "same unit booked twice"            "SELECT t.unit('$A',100,101)" "SELECT t.unit('$A',101,101)" event_units_no_double_booking
race "bulk 6 + 6 of 10"                  "SELECT t.bulk('$A',100,6,'$CABLE')" "SELECT t.bulk('$A',101,6,'$CABLE')" bulk_stock_not_exceeded
race "bulk 6 booked, then 1 + 3 of 10 fits"      "SELECT t.bulk('$A',102,1,'$CABLE')" "SELECT t.bulk('$A',103,3,'$CABLE')" accepted
race "booking vs. stock cut"             "SELECT t.bulk('$A',160,1)" "UPDATE equipment_items SET bulk_quantity=0 WHERE name='XLR cable'" bulk_stock_not_exceeded
web -c "DELETE FROM event_bulk_items WHERE event_id='a0000000-0000-0000-0004-000000000160'" >/dev/null
race "stock cut vs. booking"             "UPDATE equipment_items SET bulk_quantity=0 WHERE name='XLR cable'" "SELECT t.bulk('$A',160,1)" bulk_stock_not_exceeded
race "retire unit vs. booking it"        "UPDATE equipment_units SET status='retired' WHERE asset_label='RACE-2'" "SELECT t.unit('$A',100,102)" event_units_unit_bookable
race "booking a unit vs. retiring it"    "SELECT t.unit('$A',100,103)" "UPDATE equipment_units SET status='retired' WHERE asset_label='RACE-3'" equipment_still_booked
race "booking a unit vs. archiving item" "SELECT t.unit('$A',100,104)" "UPDATE equipment_items SET archived_at=now() WHERE name='Stratocaster'" equipment_still_booked
web -c "SELECT t.event('$A',171,'09:00','12:00',-60), t.unit('$A',171,106)" >/dev/null
race "retire unit vs. moving a past event ahead" "UPDATE equipment_units SET status='retired' WHERE asset_label='RACE-6'" "SELECT t.move(171,'09:00','12:00')" event_units_unit_bookable
web -c "SELECT t.unit('$A',107,107)" >/dev/null
race "archive item vs. moving a booked unit to it" "UPDATE equipment_items SET archived_at=now() WHERE name='Old model'" "UPDATE equipment_units SET item_id='a0000000-0000-0000-0002-000000000003' WHERE asset_label='RACE-7'" equipment_still_booked
race "rename + attach vs. reschedule, app.lock_gear() first" "SELECT app.lock_gear(); UPDATE events SET notes='x' WHERE name='event 108'; SELECT t.unit('$A',108,108)" "UPDATE events SET gear_back_at = gear_back_at + interval '1 hour' WHERE name='event 108'" accepted
web -c "SELECT t.event('$A',170,'14:00','16:00',60); SELECT t.unit('$A',170,105)" >/dev/null
MOVE="UPDATE events SET gear_back_at = gear_back_at + interval '4 hours'"
race "reschedule vs. attach to that event" "$MOVE WHERE name='event 104'" "SELECT t.unit('$A',104,105)" event_units_no_double_booking
race "attach vs. reschedule of that event" "SELECT t.unit('$A',105,105)" "$MOVE WHERE name='event 105'" event_units_no_double_booking
web -c "UPDATE events SET status='cancelled' WHERE name='event 105'" >/dev/null
race "restore vs. booking the freed unit"  "UPDATE events SET status='scheduled' WHERE name='event 105'" "SELECT t.unit('$A',106,105)" event_units_no_double_booking

echo "# 11. 20 simultaneous sessions"
web -c "INSERT INTO equipment_items(id,company_id,item_group,name,tracking,bulk_quantity) VALUES ('a0000000-0000-0000-0002-0000000000bb','$A','miscellaneous','Ten','bulk',10)" >/dev/null
go=$(psql -X -At -d "$DB" -c "SELECT now() + interval '3 seconds'")
run20() { for n in $(seq 120 139); do web -c "SELECT pg_sleep_until('$go')" -c "$(printf "$1" "$n")" & done | grep -c "$2" || true; }
r=$(run20 "SELECT t.unit('$A',%s,109)" no_double_booking)
check "same unit: rejected" "$r" 19
check "same unit: booked" "$(web -c "SELECT count(*) FROM event_units WHERE unit_id='a0000000-0000-0000-0003-000000000109'")" 1
go=$(psql -X -At -d "$DB" -c "SELECT now() + interval '3 seconds'")
r=$(run20 "SELECT t.bulk('$A',%s,1,'a0000000-0000-0000-0002-0000000000bb')" "Not enough")
check "1 piece each of stock 10: rejected" "$r" 10
check "1 piece each of stock 10: booked" "$(web -c "SELECT sum(quantity) FROM event_bulk_items WHERE item_id='a0000000-0000-0000-0002-0000000000bb'")" 10

echo "# 12. Random stress: 16 sessions attach, detach, move, cancel, restore, change stock for 20 s"
admin <<SQL
SET client_min_messages = warning;
CREATE UNLOGGED TABLE t.outcome(op text, result text);
INSERT INTO companies(id,name) VALUES ('c0000000-0000-0000-0000-000000000000','Stress');
INSERT INTO equipment_items(company_id,item_group,name,tracking,bulk_quantity) SELECT 'c0000000-0000-0000-0000-000000000000','musical','bulk '||n,'bulk',10 FROM generate_series(1,4) n;
WITH i AS (INSERT INTO equipment_items(company_id,item_group,name,tracking) VALUES ('c0000000-0000-0000-0000-000000000000','musical','amp','individual') RETURNING id)
INSERT INTO equipment_units(company_id,item_id,asset_label) SELECT 'c0000000-0000-0000-0000-000000000000', id, 'AMP-'||n FROM i, generate_series(1,8) n;
SELECT t.event('c0000000-0000-0000-0000-000000000000', n, (n%40)||':00', (n%40+1+n%7)||':00') FROM generate_series(1,60) n \g /dev/null
CREATE PROCEDURE t.op() LANGUAGE plpgsql AS \$\$
DECLARE c uuid := 'c0000000-0000-0000-0000-000000000000'; o text; e uuid; h int; res text := 'done'; k text; BEGIN
  SELECT id INTO e FROM events ORDER BY random() LIMIT 1;
  o := (ARRAY['bulk','bulk','bulk','unit','unit','move','move','toggle','drop','stock'])[1+floor(random()*10)];
  h := floor(random()*40);
  BEGIN
    IF o='bulk' THEN INSERT INTO event_bulk_items(company_id,event_id,item_id,quantity) SELECT c,e,id,1+floor(random()*5) FROM equipment_items WHERE tracking='bulk' ORDER BY random() LIMIT 2
         ON CONFLICT (company_id,event_id,item_id) DO UPDATE SET quantity=excluded.quantity;
    ELSIF o='unit' THEN INSERT INTO event_units(company_id,event_id,unit_id) SELECT c,e,id FROM equipment_units ORDER BY random() LIMIT 2;
    ELSIF o='move' THEN UPDATE events SET starts_at=t.at(h||':00'), gear_out_at=t.at(h||':00'), ends_at=t.at(h+3||':00'), gear_back_at=t.at(h+3||':00') WHERE id=e;
    ELSIF o='toggle' THEN UPDATE events SET status=CASE status WHEN 'cancelled' THEN 'scheduled' ELSE 'cancelled' END WHERE id=e;
    ELSIF o='drop' THEN DELETE FROM event_units WHERE event_id=e; DELETE FROM event_bulk_items WHERE event_id=e;
    ELSE UPDATE equipment_items SET bulk_quantity=6+floor(random()*6) WHERE id=(SELECT id FROM equipment_items WHERE tracking='bulk' ORDER BY random() LIMIT 1); END IF;
  EXCEPTION WHEN deadlock_detected THEN res := 'deadlock (retry)';
    WHEN OTHERS THEN GET STACKED DIAGNOSTICS k = CONSTRAINT_NAME; res := coalesce(nullif(k,''), SQLSTATE||' '||SQLERRM); END;
  INSERT INTO t.outcome VALUES (o, res);
END \$\$;
GRANT INSERT ON t.outcome TO eventapp_web;
-- Independent judge: brute force at every whole hour (all stress times are whole hours), no shared code with the schema.
CREATE VIEW t.violations AS
  SELECT 'bulk' FROM equipment_items i, generate_series(t.at('0:00'), t.at('60:00'), '1 hour') h
   WHERE i.bulk_quantity < (SELECT sum(b.quantity) FROM event_bulk_items b JOIN events e ON e.id=b.event_id
      WHERE b.item_id=i.id AND e.status='scheduled' AND e.gear_out_at<=h AND e.gear_back_at>h)
  UNION ALL SELECT 'unit' FROM event_units a JOIN events ea ON ea.id=a.event_id JOIN event_units b ON b.unit_id=a.unit_id AND b.event_id>a.event_id
    JOIN events eb ON eb.id=b.event_id WHERE ea.status='scheduled' AND eb.status='scheduled' AND ea.gear_out_at<eb.gear_back_at AND eb.gear_out_at<ea.gear_back_at
  UNION ALL SELECT 'copy' FROM (SELECT event_id,reservation,is_active FROM event_units UNION ALL SELECT event_id,reservation,is_active FROM event_bulk_items) x
    JOIN events e ON e.id=x.event_id WHERE (x.reservation,x.is_active) IS DISTINCT FROM (e.reservation,e.status='scheduled');
SQL
echo "CALL t.op();" > /tmp/eventapp_stress.$$
PGUSER=eventapp_test_login PGPASSWORD=test PGOPTIONS="-c app.company_id=c0000000-0000-0000-0000-000000000000" \
  pgbench -n -c 16 -j 4 -T 20 -f /tmp/eventapp_stress.$$ "$DB" 2>&1 | grep -E 'actually processed|failed|error' || true
rm -f /tmp/eventapp_stress.$$
psql -X -d "$DB" -c "SELECT result, count(*) FROM t.outcome GROUP BY 1 ORDER BY 2 DESC"
DONE=$(psql -X -At -d "$DB" -c "SELECT count(*) FROM t.outcome WHERE result = 'done'")
check "stress really ran (over 1000 successful changes: $DONE)" "$([ "$DONE" -gt 1000 ] && echo yes)" yes
check "rule violations found by brute force afterwards" "$(psql -X -At -d "$DB" -c 'SELECT count(*) FROM t.violations')" 0
check "unexpected errors" "$(psql -X -At -d "$DB" -c "SELECT count(*) FROM t.outcome WHERE result ~ '^[0-9A-Z]{5} ' ")" 0

echo "# 13. Every business table is protected"
check "tables with company_id but without RLS" "$(psql -X -At -d "$DB" -c "SELECT count(*) FROM pg_class c JOIN pg_attribute a ON a.attrelid=c.oid WHERE c.relnamespace='public'::regnamespace AND c.relkind='r' AND a.attname='company_id' AND NOT c.relrowsecurity")" 0
check "foreign keys between business tables that omit company_id" "$(psql -X -At -d "$DB" -c "SELECT count(*) FROM pg_constraint k WHERE contype='f' AND connamespace='public'::regnamespace AND confrelid NOT IN ('companies'::regclass,'auth.users'::regclass) AND NOT EXISTS (SELECT FROM pg_attribute a WHERE a.attrelid=k.conrelid AND a.attnum=k.conkey[1] AND a.attname='company_id')")" 0

[ "$FAILS" = 0 ] && echo "ALL PASSED" || { echo "$FAILS FAILED"; exit 1; }
