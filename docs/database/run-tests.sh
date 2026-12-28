#!/usr/bin/env bash
# Builds throwaway databases as a NON-superuser owner and tests them as a separate non-owner login.
#   ./run-tests.sh                 all parts at the same time, each in its own copy (under a minute)
#   ./run-tests.sh rules races     only these parts. Parts: rules queries races crowd load load_noturns
# Needs a superuser connection via PGHOST/PGPORT/PGUSER/PGPASSWORD; the default is the database of compose.dev.yaml.
# Every database and role it makes starts with $PREFIX and is dropped at the end; the schema's own role eventapp_web only if
# it was missing before.
set -euo pipefail
cd "$(dirname "$0")"
export PGHOST=${PGHOST:-localhost} PGUSER=${PGUSER:-postgres} PGPASSWORD=${PGPASSWORD:-dev}
PREFIX=${PREFIX:-eventapp_test_$$}; OWNER=${PREFIX}_owner; LOGIN=${PREFIX}_login
PARTS=${*:-rules queries races crowd load load_noturns}
TMP=$(mktemp -d)
A=a0000000-0000-0000-0000-000000000000
su()    { psql -X -q -v ON_ERROR_STOP=1 "$@"; }
web()   { PGUSER=$LOGIN PGPASSWORD=test PGOPTIONS="-c app.company_id=$A -c app.user_id=ua" psql -X -q -At -d "$DB" "$@" 2>&1; }
val()   { psql -X -At -d "$DB" -c "$1"; }
check() { if [ "$2" = "$3" ]; then echo "ok   - $1 ($2)"; else echo "FAIL - $1: got '$2', expected '$3'"; fi; }

cleanup() {
  for d in template $PARTS; do su -d postgres -c "SET client_min_messages = error" -c "DROP DATABASE IF EXISTS ${PREFIX}_$d WITH (FORCE)" || true; done
  su -d postgres -c "SET client_min_messages = error" -c "DROP ROLE IF EXISTS $LOGIN" -c "DROP ROLE IF EXISTS $OWNER" || true
  if [ "${MADE_WEB:-no}" = yes ]; then su -d postgres -c "DROP ROLE eventapp_web" || true; fi
  rm -rf "$TMP"
}
trap cleanup EXIT

# ---------------------------------------------------------------- parts
part_rules() {
  PGUSER=$LOGIN PGPASSWORD=test psql -X -d "$DB" -f tests.sql 2>&1 | grep -v '^$' || true
}

part_queries() {   # every query printed in section 5 of database-schema.md runs, as the app role
  echo "# 13. The queries documented in database-schema.md"
  su -d "$DB" -c "SELECT set_config('app.company_id','$A',false)" -c "INSERT INTO equipment_items(id,company_id,item_group,name,tracking,bulk_quantity) VALUES
      (t.a(2,1),'$A','miscellaneous','XLR cable','bulk',10),(t.a(2,2),'$A','musical','Amp','individual',NULL)" \
    -c "INSERT INTO equipment_units(id,company_id,item_id,asset_label) SELECT t.a(3,n),'$A',t.a(2,2),'AMP-'||n FROM generate_series(1,4) n" \
    -c "INSERT INTO employees(id,company_id,full_name) VALUES (t.a(1,2),'$A','Emp 2')" \
    -c "SELECT t.event('$A',1,'09:00','12:00'), t.event('$A',2,'11:00','14:00'), t.unit('$A',1,1), t.bulk('$A',1,2), t.shift('$A',1,1,'07:00','12:00'), t.shift('$A',2,2,'11:00','14:00'), t.assign('$A',1,2), t.assign('$A',2,2)" \
    -c "UPDATE shift_assignments SET assigned_by = t.a(1,1)" \
    -c "INSERT INTO notifications(company_id,event_id,employee_id,kind,shift_starts_at,created_at,data) SELECT company_id,event_id,t.a(1,2),'assigned',now(),now() - interval '1 hour',
        jsonb_build_object('changes',jsonb_build_array(jsonb_build_object('shift_id',id,'change','assigned'))) FROM event_shifts WHERE id=t.a(5,1)" >/dev/null
  sed -n '/^## 5\./,/^## 6\./p' database-schema.md | sed -n '/^```sql/,/^```/{/^```/d;p}' > "$TMP/doc.sql"
  awk -v d="$TMP" '/^-- 5\.[0-9]+ /{n=$2} n{print > (d "/q" n)}' "$TMP/doc.sql"
  # what must be true after the query, inside the same transaction; pre: a statement to run first
  declare -A pre=([5.9n]="\\set answer '''declined'''" [5.10]="UPDATE events SET status='cancelled' WHERE id=t.a(4,1); UPDATE events SET status='tentative' WHERE id=t.a(4,1);") after=(
    [5.4]="SELECT count(*) = 3 FROM event_units WHERE event_id = t.a(4,1)"
    [5.5]="SELECT starts_at = t.at('08:00') AND (SELECT own_gear_out_at = starts_at FROM event_units WHERE event_id = t.a(4,1))
           AND (SELECT count(*) = 1 FROM notifications WHERE kind = 'times_changed' AND employee_id = t.a(1,2)) FROM events WHERE id = t.a(4,1)"
    [5.8]="SELECT count(*) = 1 FROM crew_overlap_confirmations"
    [5.9]="SELECT response = 'accepted' FROM shift_assignments WHERE shift_id = t.a(5,1)"
    [5.9n]="SELECT count(*) = 1 FROM notifications WHERE kind = 'declined' AND employee_id = t.a(1,1) AND app.live_changes(id) IS NOT NULL"
    [5.10]="SELECT count(*) = 1 FROM notifications JOIN events e ON e.id = event_id WHERE kind = 'asked_again' AND employee_id = t.a(1,2) AND e.status = 'confirmed'"
    [5.11]="SELECT count(*) = 1 FROM event_units WHERE event_id = t.a(4,1) AND unit_id = t.a(3,2) AND own_gear_out_at = t.at('09:00')")
  declare -A rows=([5.1]=3 [5.2]=1 [5.6]=1 [5.7]=1 [5.9]=2 [5.9n]=2 [5.12]=2 [5.13]=1 [5.14]=1)
  cp "$TMP/q5.9" "$TMP/q5.9n"   # once more, with a no
  local q n got
  for q in $(ls "$TMP" | grep '^q5' | sort -V); do
    n=${q#q}
    { echo "\\set ON_ERROR_STOP on"; echo "BEGIN;"; echo "${pre[$n]:-}"
      # $name -> :name, filled with rows made above; the result of start_change is kept in :before
      sed -E "s/\\\$before/:'before'/; s/ AS before;.*/ AS before \\\\gset/" "$TMP/$q" | sed -E 's/\$([a-z][a-z0-9_]*)/:\1/g; s/^(BEGIN|COMMIT|ROLLBACK);.*//'; echo "${after[$n]:+SELECT 'AFTER ' || (${after[$n]});}"; echo "ROLLBACK;"; } > "$TMP/run_$q"
    if out=$(web -v event="t.a(4,1)" -v item="t.a(2,1)" -v unit_item="t.a(2,2)" -v out="t.at('08:00')" -v back="t.at('12:00')" -v version="(SELECT version FROM events WHERE id=t.a(4,1))" -v old_out=NULL -v old_back=NULL -v shown="ARRAY(SELECT id FROM event_shifts UNION ALL SELECT id FROM event_units UNION ALL SELECT id FROM event_bulk_items)" \
        -v line="(SELECT id FROM event_units LIMIT 1)" -v new_unit="t.a(3,2)" -v shift="t.a(5,1)" -v s1="t.a(5,1)" -v s2="t.a(5,2)" -v employee="t.a(1,2)" -v manager="t.a(1,1)" \
        -v answer="'accepted'" -v kind="'assigned'" -v start="t.at('08:00')" -v end="t.at('12:00')" -v old_start="t.at('07:00')" -v old_end="t.at('12:00')" -v notification="(SELECT id FROM notifications LIMIT 1)" -v channel="'email'" \
        -f "$TMP/run_$q"); then
      got=$(grep -vc '^AFTER\|^$' <<<"$out" || true)
      if [ "$got" != "${rows[$n]:-$got}" ] || { [ -n "${after[$n]:-}" ] && ! grep -q '^AFTER true' <<<"$out"; }; then echo "FAIL - $n: unexpected result, $got rows: $out"
      else echo "ok   - $n: $(head -1 "$TMP/$q" | sed 's/^-- [0-9.]* //' | cut -c1-60)... ($got rows${after[$n]:+, result checked})"; fi
    else echo "FAIL - $n: $out"; fi
  done
}

# race <name> <first sql> <second sql> <expected text in the second's output, or 'accepted'>
# The second starts while the first has done its work but not committed: then the first sleeps.
race() {
  local a b start ms; a=$(mktemp -p "$TMP")
  web -c "BEGIN" -c "$2" -c "SELECT pg_sleep(1)" -c "COMMIT" >"$a" & local pid=$!
  while kill -0 $pid 2>/dev/null && [ "$(val "SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() AND wait_event = 'PgSleep'")" = 0 ]; do sleep 0.02; done
  start=$(date +%s%N); b=$(web -v VERBOSITY=verbose -c "$3" || true); ms=$(( ($(date +%s%N)-start)/1000000 )); wait $pid || true
  if grep -q ERROR "$a"; then echo "FAIL - $1: first session errored: $(cat "$a")"; return; fi
  if { [ "$4" = accepted ] && ! grep -q ERROR <<<"$b"; } || grep -q "$4" <<<"$b"; then
    echo "ok   - $1 (second waited ${ms} ms, then: $(grep -m1 ERROR <<<"$b" || echo accepted))"
  else echo "FAIL - $1: $b"; fi
}

part_races() {
  echo "# 14. Two sessions at once: the second one starts while the first is uncommitted"
  web -c "INSERT INTO equipment_items(id,company_id,item_group,name,tracking,bulk_quantity) VALUES (t.a(2,10),'$A','miscellaneous','Race cable','bulk',10),
      (t.a(2,1),'$A','miscellaneous','XLR cable','bulk',10), (t.a(2,2),'$A','musical','Stratocaster','individual',NULL), (t.a(2,3),'$A','musical','Old model','individual',NULL);
    INSERT INTO employees(id,company_id,full_name) VALUES (t.a(1,2),'$A','Emp 2'), (t.a(1,3),'$A','Emp 3');
    SELECT t.event('$A', n, '09:00', '12:00', 60) FROM generate_series(100,160) n;
    INSERT INTO equipment_units(id,company_id,item_id,asset_label) SELECT t.a(3,100+n),'$A',t.a(2,2),'RACE-'||n FROM generate_series(1,20) n" >/dev/null
  local MOVE="UPDATE events SET gear_back_at = gear_back_at + interval '4 hours'"
  race "same unit booked twice"            "SELECT t.unit('$A',100,101)" "SELECT t.unit('$A',101,101)" event_units_no_double_booking
  race "bulk 6 + 6 of 10"                  "SELECT t.bulk('$A',100,6,10)" "SELECT t.bulk('$A',101,6,10)" bulk_stock_not_exceeded
  race "bulk 6 booked, then 1 + 3 of 10 fits" "SELECT t.bulk('$A',102,1,10)" "SELECT t.bulk('$A',103,3,10)" accepted
  race "booking vs. stock cut"             "SELECT t.bulk('$A',160,1)" "UPDATE equipment_items SET bulk_quantity=0 WHERE name='XLR cable'" bulk_stock_not_exceeded
  web -c "DELETE FROM event_bulk_items WHERE event_id=t.a(4,160)" >/dev/null
  race "stock cut vs. booking"             "UPDATE equipment_items SET bulk_quantity=0 WHERE name='XLR cable'" "SELECT t.bulk('$A',160,1)" bulk_stock_not_exceeded
  race "retire unit vs. booking it"        "UPDATE equipment_units SET status='retired' WHERE asset_label='RACE-2'" "SELECT t.unit('$A',100,102)" event_units_unit_bookable
  race "booking a unit vs. retiring it"    "SELECT t.unit('$A',100,103)" "UPDATE equipment_units SET status='retired' WHERE asset_label='RACE-3'" equipment_still_booked
  race "booking a unit vs. archiving item" "SELECT t.unit('$A',100,104)" "UPDATE equipment_items SET archived_at=now() WHERE name='Stratocaster'" equipment_still_booked
  web -c "SELECT t.event('$A',171,'09:00','12:00',-60), t.unit('$A',171,106)" >/dev/null
  race "retire unit vs. moving a past event ahead" "UPDATE equipment_units SET status='retired' WHERE asset_label='RACE-6'" "SELECT t.move(171,'09:00','12:00')" event_units_unit_bookable
  web -c "SELECT t.unit('$A',107,107)" >/dev/null
  race "archive item vs. moving a booked unit to it" "UPDATE equipment_items SET archived_at=now() WHERE name='Old model'" "UPDATE equipment_units SET item_id=t.a(2,3) WHERE asset_label='RACE-7'" equipment_still_booked
  race "rename + attach vs. reschedule, app.lock_gear() first" "SELECT app.lock_gear(); UPDATE events SET notes='x' WHERE name='event 108'; SELECT t.unit('$A',108,108)" "UPDATE events SET gear_back_at = gear_back_at + interval '1 hour' WHERE name='event 108'" accepted
  web -c "SELECT t.event('$A',170,'14:00','16:00',60); SELECT t.unit('$A',170,105)" >/dev/null
  race "reschedule vs. attach to that event" "$MOVE WHERE name='event 104'" "SELECT t.unit('$A',104,105)" event_units_no_double_booking
  race "attach vs. reschedule of that event" "SELECT t.unit('$A',105,105)" "$MOVE WHERE name='event 105'" event_units_no_double_booking
  web -c "SELECT t.event('$A',n,'09:00','12:00',60,'tentative'), t.unit('$A',n,110) FROM generate_series(180,183) n" >/dev/null
  race "two tentative events with one unit confirmed at once" "SELECT t.status(180,'confirmed')" "SELECT t.status(181,'confirmed')" event_units_no_double_booking
  web -c "SELECT t.status(180,'cancelled')" >/dev/null
  race "confirm vs. booking the unit elsewhere" "SELECT t.status(182,'confirmed')" "SELECT t.unit('$A',109,110)" event_units_no_double_booking
  web -c "SELECT t.unit('$A',110,111)" >/dev/null
  race "unit given an earlier return vs. booking the freed hour" "UPDATE event_units SET own_gear_out_at=lower(booked_window), own_gear_back_at=upper(booked_window)-interval '1 hour' WHERE unit_id=t.a(3,111)" \
    "INSERT INTO event_units(company_id,event_id,unit_id,own_gear_out_at,own_gear_back_at) VALUES ('$A',t.a(4,111),t.a(3,111),t.at('11:00',60),t.at('12:00',60))" accepted
  race "own times stretched vs. the other line stretched" "UPDATE event_units SET own_gear_back_at=own_gear_back_at+interval '3 hours' WHERE event_id=t.a(4,111)" \
    "INSERT INTO event_units(company_id,event_id,unit_id,own_gear_out_at,own_gear_back_at) VALUES ('$A',t.a(4,112),t.a(3,111),t.at('14:00',60),t.at('16:00',60))" event_units_no_double_booking
  web -c "SELECT t.unit('$A',113,112), t.event('$A',190,'09:00','12:00',61), t.unit('$A',190,112), t.event('$A',191,'09:00','12:00',62), t.unit('$A',191,112)" >/dev/null
  race "two whole events moved onto the same day, checks postponed" "SELECT t.move_whole(t.a(4,113),'3 days')" "SELECT t.move_whole(t.a(4,190),'2 days')" event_units_no_double_booking

  race "one press of a button arrives twice" "INSERT INTO equipment_categories(company_id,name) VALUES ('$A','Once'); INSERT INTO saved_requests(company_id,user_id,key) VALUES ('$A','ua',t.a(9,1))" \
    "INSERT INTO equipment_categories(company_id,name) VALUES ('$A','Twice'); INSERT INTO saved_requests(company_id,user_id,key) VALUES ('$A','ua',t.a(9,1))" saved_requests_pkey

  echo "# 14b. The same for crew"
  web -c "SELECT t.event('$A',n,'18:00','23:00',60,'tentative'), t.shift('$A',n,n,'08:00','12:00',60) FROM generate_series(200,203) n" >/dev/null
  race "confirm vs. assigning a person" "SELECT t.status(200,'confirmed')" "SELECT t.assign('$A',200,2)" accepted
  race "assigning a person vs. confirm" "SELECT t.assign('$A',201,2)" "SELECT t.status(201,'confirmed')" accepted
  check "either way the person has been asked" "$(web -c "SELECT count(asked_at) FROM shift_assignments WHERE event_id IN (t.a(4,200),t.a(4,201))")" 2
  local SEEN="tstzrange(t.at('08:00',60),t.at('12:00',60))"
  race "shift moved vs. a yes to the old times" "UPDATE event_shifts SET ends_at=ends_at+interval '1 hour' WHERE id=t.a(5,200)" "SELECT t.answer(t.a(5,200),t.a(1,2),'accepted',$SEEN)" "page is stale"
  race "a yes vs. shift moved" "SELECT t.answer(t.a(5,201),t.a(1,2),'accepted',$SEEN)" "UPDATE event_shifts SET ends_at=ends_at+interval '1 hour' WHERE id=t.a(5,201)" accepted
  check "neither yes counts for the new times" "$(web -c "SELECT string_agg(response,',') FROM shift_assignments WHERE event_id IN (t.a(4,200),t.a(4,201))")" pending,pending
  race "event cancelled vs. a yes" "SELECT t.status(200,'cancelled')" "SELECT t.answer(t.a(5,200),t.a(1,2),'accepted',tstzrange(t.at('08:00',60),t.at('13:00',60)))" "page is stale"
  # a shift is brought forward to tomorrow while someone is being asked for the old times
  local SOON="UPDATE event_shifts SET starts_at=now()+interval '1 day', ends_at=now()+interval '26 hours' WHERE event_id=t.a(4,"
  web -c "SELECT t.event('$A',n,'18:00','23:00',60,'tentative'), t.shift('$A',n,n,'08:00','12:00',60) FROM generate_series(210,214) n; SELECT t.assign('$A',n,2) FROM unnest('{210,214}'::int[]) n;
    SELECT t.status(n,'confirmed') FROM generate_series(211,213) n" >/dev/null
  race "confirm vs. shift moved" "SELECT t.save(210,\$\$SELECT t.status(210,'confirmed')\$\$)" "SELECT t.save(210,\$\$${SOON}210)\$\$)" accepted
  check "the new times are told, SMS too" "$(web -c "SELECT t.told(210)")" "2 times_changed+sms: times_changed 10"
  race "assigning a person vs. shift moved" "SELECT t.save(211,\$\$SELECT t.assign('$A',211,2)\$\$)" "SELECT t.save(211,\$\$${SOON}211)\$\$)" accepted
  check "the new times are told, SMS too" "$(web -c "SELECT t.told(211)")" "2 times_changed+sms: times_changed 11"
  race "assigned with a yes by phone vs. shift moved" "INSERT INTO shift_assignments(company_id,event_id,shift_id,employee_id,response,responded_at) VALUES ('$A',t.a(4,212),t.a(5,212),t.a(1,2),'accepted',now())" "SELECT t.save(212,\$\$${SOON}212)\$\$)" accepted
  check "that yes does not count for the new times" "$(web -c "SELECT response||' '||t.told(212) FROM shift_assignments WHERE event_id=t.a(4,212)")" "pending 2 times_changed+sms: times_changed 12"
  race "shift edit plus new person vs. whole event moved: no deadlock" "SELECT t.save(213,\$\$UPDATE event_shifts SET ends_at=ends_at+interval '1 hour' WHERE id=t.a(5,213); SELECT pg_sleep(0.6); SELECT t.assign('$A',213,2)\$\$)" "SELECT t.move_whole(t.a(4,213),'1 day')" accepted
  check "and that person hears of the move" "$(web -c "SELECT t.told(213)")" "2 times_changed+sms: times_changed 13"
  race "shift moved vs. confirm" "SELECT t.save(214,\$\$${SOON}214)\$\$)" "SELECT t.save(214,\$\$SELECT t.status(214,'confirmed')\$\$)" accepted
  check "asked once, for the new times, SMS because it is tomorrow" "$(web -c "SELECT t.told(214)")" "2 assigned+sms: assigned 14"
  web -c "UPDATE notification_deliveries SET status='skipped'" >/dev/null
  web -c "INSERT INTO notifications(company_id,event_id,employee_id,kind,data) VALUES ('$A',t.a(4,200),t.a(1,2),'cancelled','{\"changes\":[{\"shift_id\":1}]}')" >/dev/null
  local TAKE="SELECT count(*) AS taken FROM (SELECT FROM notification_deliveries WHERE status='pending' AND next_attempt_at <= now() ORDER BY next_attempt_at LIMIT 2 FOR UPDATE SKIP LOCKED) x"
  web -c BEGIN -c "$TAKE" -c "SELECT pg_sleep(1)" -c COMMIT > "$TMP/w1" & sleep 0.4
  check "two workers share three deliveries, none twice" "$(web -c "$TAKE")$(wait; grep -m1 . "$TMP/w1")" 12
}

part_crowd() {
  echo "# 15. 20 simultaneous sessions"
  web -c "INSERT INTO equipment_items(id,company_id,item_group,name,tracking,bulk_quantity) VALUES (t.a(2,2),'$A','musical','Amp','individual',NULL), (t.a(2,11),'$A','miscellaneous','Ten','bulk',10);
    INSERT INTO equipment_units(id,company_id,item_id,asset_label) SELECT t.a(3,n),'$A',t.a(2,2),'AMP-'||n FROM generate_series(1,2) n;
    SELECT t.event('$A',n,'09:00','12:00',60), t.event('$A',n+100,'09:00','12:00',61,'tentative'), t.unit('$A',n+100,2) FROM generate_series(120,139) n" >/dev/null
  local go r
  run20() { go=$(val "SELECT now() + interval '2 seconds'"); for n in $(seq "$2" $(($2+19))); do web -c "SELECT pg_sleep_until('$go')" -c "$(printf "$1" "$n")" & done | grep -c "$3" || true; }
  r=$(run20 "SELECT t.unit('$A',%s,1)" 120 no_double_booking)
  check "same unit: rejected" "$r" 19
  check "same unit: booked" "$(web -c "SELECT count(*) FROM event_units WHERE unit_id=t.a(3,1)")" 1
  r=$(run20 "SELECT t.bulk('$A',%s,1,11)" 120 "Not enough")
  check "1 piece each of stock 10: rejected" "$r" 10
  check "1 piece each of stock 10: booked" "$(web -c "SELECT sum(quantity) FROM event_bulk_items WHERE item_id=t.a(2,11)")" 10
  r=$(run20 "SELECT t.status(%s,'confirmed')" 220 no_double_booking)
  check "20 tentative events with one unit confirmed at once: rejected" "$r" 19
  check "20 tentative events with one unit confirmed at once: confirmed" "$(web -c "SELECT count(*) FROM events e JOIN event_units b ON b.event_id=e.id WHERE b.unit_id=t.a(3,2) AND e.status='confirmed'")" 1
}

part_load() {   # $1: label
  echo "# 16. Random load${1:-}: 16 sessions change gear, times, status, stock, shifts and answers for 20 s"
  su -d "$DB" -f tests-load.sql
  if [ -n "${1:-}" ]; then su -d "$DB" -c "CREATE OR REPLACE FUNCTION app.lock_gear() RETURNS void LANGUAGE sql AS 'SELECT'" -c "ALTER DATABASE $DB SET deadlock_timeout = '20ms'"; fi
  echo "CALL t.op();" > "$TMP/op$DB"
  ( for _ in 1 2 3 4 5 6 7 8 9; do sleep 2; val "SELECT what FROM t.violations"; done ) > "$TMP/judged$DB" & local judge=$!
  PGUSER=$LOGIN PGPASSWORD=test PGOPTIONS="-c app.company_id=c0000000-0000-0000-0000-000000000000" \
    pgbench -n -c 16 -j 2 -T 20 -f "$TMP/op$DB" "$DB" 2>&1 | grep -E 'actually processed|aborted|error' || true
  wait "$judge" || true
  if [ -n "${1:-}" ]; then echo "(DISAGREE is expected in this variant: another session can slip in between listing and checking.)"; fi
  psql -X -d "$DB" -c "SELECT result, count(*) FROM t.outcome GROUP BY 1 ORDER BY 2 DESC"
  local done; done=$(val "SELECT count(*) FROM t.outcome WHERE result = 'done'")
  check "the load really ran (200+ successful changes, few on a slow machine: $done)" "$([ "$done" -gt 200 ] && echo yes)" yes
  check "each kind of change succeeded" "$(val "SELECT count(DISTINCT op) FROM t.outcome WHERE result='done'")" 13
  local yes lines; yes=$(val "SELECT count(*) FROM shift_assignments WHERE response='accepted'"); lines=$(val "SELECT count(*) FROM t.line WHERE status='confirmed'")
  check "enough left to judge at the end: $yes yes answers, $lines confirmed gear lines" "$([ "$yes" -gt 5 ] && [ "$lines" -gt 10 ] && echo yes)" yes
  check "rule violations found by brute force, 9 times during the load" "$(sort "$TMP/judged$DB" | uniq -c | xargs)" ""
  check "and afterwards" "$(val "SELECT string_agg(DISTINCT what, ', ') FROM t.violations")" "" 
  check "unexpected errors" "$(val "SELECT count(*) FROM t.outcome WHERE result LIKE 'UNEXPECTED%'")" 0
  # only with turns: otherwise another session can slip in between the list and the check
  if [ -z "${1:-}" ]; then
    check "app.gear_clashes and the constraints disagreed" "$(val "SELECT count(*) FROM t.outcome WHERE result LIKE 'DISAGREE%'")" 0
    check "changes that deadlocked" "$(val "SELECT count(*) FROM t.outcome WHERE result LIKE 'deadlock%' ")" 0
  fi
}
part_load_noturns() { part_load " with taking turns switched off"; }

# ---------------------------------------------------------------- build once, copy, run side by side
if ! psql -X -d postgres -tAc "SELECT 1 FROM pg_roles WHERE rolname='eventapp_web'" | grep -q 1; then su -d postgres -c "CREATE ROLE eventapp_web NOLOGIN"; MADE_WEB=yes; fi
su -d postgres -c "CREATE ROLE $OWNER LOGIN PASSWORD 'test'" -c "CREATE ROLE $LOGIN LOGIN PASSWORD 'test' IN ROLE eventapp_web" -c "CREATE DATABASE ${PREFIX}_template OWNER $OWNER"
PGUSER=$OWNER PGPASSWORD=test su -d "${PREFIX}_template" -f "${SCHEMA:-schema.sql}"
su -d "${PREFIX}_template" -f tests-setup.sql
for p in $PARTS; do su -d postgres -c "CREATE DATABASE ${PREFIX}_$p TEMPLATE ${PREFIX}_template OWNER $OWNER"; done
for p in $PARTS; do ( DB=${PREFIX}_$p; part_"$p"; echo "# part $p finished" ) > "$TMP/$p.out" 2>&1 & done
wait
echo "ok   - schema.sql loads on an empty database as a non-superuser owner" > "$TMP/all.out"
for p in $PARTS; do
  cat "$TMP/$p.out" >> "$TMP/all.out"
  grep -q "^# part $p finished" "$TMP/$p.out" || echo "FAIL - part $p stopped early" >> "$TMP/all.out"
  if [ "$p" = rules ] && ! grep -q '^END OF RULES' "$TMP/$p.out"; then echo "FAIL - tests.sql stopped on an error" >> "$TMP/all.out"; fi
done
cat "$TMP/all.out"
OK=$(grep -c '^ok ' "$TMP/all.out" || true); BAD=$(grep -c '^FAIL' "$TMP/all.out" || true)
echo "$OK passed, $BAD failed"
[ "$BAD" = 0 ] && echo "ALL PASSED"
