-- Rule tests in one session. Run by run-tests.sh, connected as an ordinary (non-owner) login.
\set QUIET on
\pset tuples_only on
\pset format unaligned
\set ON_ERROR_STOP on
-- Company A = a0.., company B = b0.. Helpers t.* are in tests-setup.sql; times are 30 days ahead.
\set A '\'a0000000-0000-0000-0000-000000000000\''
\set B '\'b0000000-0000-0000-0000-000000000000\''

SELECT CASE WHEN rolsuper OR rolbypassrls THEN 'FAIL' ELSE 'ok  ' END || ' - connected as ordinary role ' || current_user
  FROM pg_roles WHERE rolname = current_user;

\echo '# 1. Tenant isolation'
SELECT t.ok('no company set: nothing visible', (SELECT count(*) FROM employees) = 0 AND (SELECT count(*) FROM companies) = 0);
SELECT t.fails('no company set: cannot insert', $$INSERT INTO equipment_categories(company_id,name) VALUES ('a0000000-0000-0000-0000-000000000000','x')$$, '42501');

SELECT set_config('app.company_id', :A, false), set_config('app.user_id', 'ua', false) \g /dev/null
INSERT INTO equipment_items(id, company_id, item_group, name, tracking, bulk_quantity) VALUES
  (t.a(2,1), :A, 'miscellaneous', 'XLR cable', 'bulk', 10),
  (t.a(2,2), :A, 'musical', 'Stratocaster', 'individual', NULL);
INSERT INTO equipment_units(id, company_id, item_id, asset_label) VALUES
  (t.a(3,1), :A, t.a(2,2), 'GTR-1'), (t.a(3,2), :A, t.a(2,2), 'GTR-2');
INSERT INTO employees(id, company_id, full_name, email) VALUES
  (t.a(1,2), :A, 'Emp A2', 'a2@example.test'), (t.a(1,3), :A, 'Emp A3', NULL);
SELECT t.event(:A, 1, '09:00', '12:00'), t.event(:A, 2, '13:00', '16:00'), t.event(:A, 3, '09:00', '16:00') \g /dev/null
SELECT t.shift(:A, 1, 1, '08:00', '10:00') \g /dev/null

SELECT set_config('app.company_id', :B, false) \g /dev/null
INSERT INTO equipment_items(id, company_id, item_group, name, tracking, bulk_quantity) VALUES
  (t.id(:B,2,1), :B, 'miscellaneous', 'B cable', 'bulk', 5);
SELECT t.event(:B, 1, '09:00', '12:00') \g /dev/null
SELECT t.shift(:B, 1, 1, '08:00', '10:00') \g /dev/null

SELECT t.ok('B sees only its own rows', (SELECT count(*) FROM events) = 1 AND (SELECT count(*) FROM event_shifts) = 1
   AND (SELECT count(*) FROM equipment_units) = 0 AND (SELECT array_agg(name) FROM companies) = '{Company B}');
SELECT t.ok('B cannot read A''s item by id', NOT EXISTS (SELECT FROM equipment_items WHERE id = t.a(2,1)));
SELECT t.ok('helper functions give B nothing about A', NOT EXISTS (SELECT FROM app.gear_clashes(t.a(4,1)))
   AND app.event_closes_at(t.a(4,1)) IS NULL AND (SELECT array_agg(o) FROM app.open_events() o) = ARRAY[t.id(:B,4,1)]);
UPDATE equipment_items SET name = 'hacked' WHERE id = t.a(2,1);
DELETE FROM equipment_units WHERE id = t.a(3,2);
SELECT t.fails('B cannot insert rows for A', $$INSERT INTO equipment_categories(company_id,name) VALUES ('a0000000-0000-0000-0000-000000000000','x')$$, '42501');
SELECT t.fails('B cannot move its row to A', $$UPDATE events SET company_id = 'a0000000-0000-0000-0000-000000000000'$$, '42501');
SELECT t.fails('B cannot book A''s unit', $$INSERT INTO event_units(company_id,event_id,unit_id) VALUES ('b0000000-0000-0000-0000-000000000000','b0000000-0000-0000-0004-000000000001',t.a(3,1))$$, '23503');
SELECT t.fails('B cannot book A''s bulk item', $$INSERT INTO event_bulk_items(company_id,event_id,item_id,quantity) VALUES ('b0000000-0000-0000-0000-000000000000','b0000000-0000-0000-0004-000000000001',t.a(2,1),1)$$, '23503');
SELECT t.fails('B cannot put a shift on A''s event', $$INSERT INTO event_shifts(company_id,event_id,name,starts_at,ends_at) VALUES ('b0000000-0000-0000-0000-000000000000',t.a(4,1),'x',t.at('8:00'),t.at('9:00'))$$, '23503');
SELECT t.fails('B cannot assign A''s employee', $$INSERT INTO shift_assignments(company_id,event_id,shift_id,employee_id) VALUES ('b0000000-0000-0000-0000-000000000000','b0000000-0000-0000-0004-000000000001','b0000000-0000-0000-0005-000000000001',t.a(1,2))$$, '23503');
SELECT t.fails('B cannot message A''s employee', $$INSERT INTO notifications(company_id,event_id,employee_id,kind,data) VALUES ('b0000000-0000-0000-0000-000000000000','b0000000-0000-0000-0004-000000000001',t.a(1,2),'cancelled','{"changes":[{"shift_id":1}]}')$$, '23503');
SELECT t.fails('B cannot subscribe a device for A''s employee', $$INSERT INTO push_subscriptions(company_id,employee_id,endpoint,p256dh,auth) VALUES ('b0000000-0000-0000-0000-000000000000',t.a(1,2),'e','k','a')$$, '23503');
SELECT t.ok('B sees none of A''s audit rows', (SELECT count(*) FROM audit_log WHERE company_id <> :B) = 0 AND (SELECT count(*) FROM audit_log) > 0);
SELECT t.fails('app role cannot write the audit log', $$DELETE FROM audit_log$$, '42501');
SELECT t.fails('app role cannot create companies', $$INSERT INTO companies(name) VALUES ('C')$$, '42501');
CREATE TEMP TABLE forged(id uuid, company_id uuid);
SELECT t.fails('app role cannot forge audit rows with its own trigger', $$CREATE TRIGGER f AFTER INSERT ON forged FOR EACH ROW EXECUTE FUNCTION app.write_audit('x')$$, '42501');
SELECT t.fails('app role cannot queue an SMS with its own trigger', $$CREATE TRIGGER f AFTER INSERT ON forged FOR EACH ROW EXECUTE FUNCTION app.queue_deliveries()$$, '42501');

SELECT set_config('app.company_id', :A, false) \g /dev/null
SELECT t.ok('A''s rows survived B''s update and delete',
  (SELECT name FROM equipment_items WHERE id = t.a(2,1)) = 'XLR cable' AND (SELECT count(*) FROM equipment_units) = 2);

\echo '# 2. Bulk: peak, not sum (stock 10; event1 09-12, event2 13-16, event3 09-16)'
SELECT t.bulk(:A, 1, 6), t.bulk(:A, 2, 6) \g /dev/null
SELECT t.ok('booked peak for 09-16 is 6, not 12', app.bulk_peak(t.a(2,1), (SELECT gear_window FROM events WHERE name = 'event 3')) = 6);
SELECT t.fails('event 3 cannot take 5', $$SELECT t.bulk('a0000000-0000-0000-0000-000000000000', 3, 5)$$, 'bulk_stock_not_exceeded');
SELECT t.bulk(:A, 3, 4) \g /dev/null
SELECT t.ok('event 3 can take 4', app.bulk_peak(t.a(2,1), tstzrange(now(), NULL)) = 10);
SELECT t.fails('raising a line above stock refused', $$UPDATE event_bulk_items SET quantity = 7 WHERE event_id = t.a(4,1)$$, 'bulk_stock_not_exceeded');
SELECT t.fails('stock below booked peak refused', $$UPDATE equipment_items SET bulk_quantity = 9 WHERE name = 'XLR cable'$$, 'bulk_stock_not_exceeded');
UPDATE equipment_items SET bulk_quantity = 11 WHERE name = 'XLR cable';
UPDATE equipment_items SET bulk_quantity = 10 WHERE name = 'XLR cable';
SELECT t.ok('stock down to exactly the peak accepted', (SELECT bulk_quantity FROM equipment_items WHERE name = 'XLR cable') = 10);
SELECT set_config('app.company_id', :B, false) \g /dev/null
SELECT t.ok('the peak skips row-level security, but tells B nothing about A', app.bulk_peak(t.a(2,1), '(,)') = 0 AND app.bulk_peak(t.a(2,1), '(,)', t.a(4,1), true) = 0);
SELECT set_config('app.company_id', '', false) \g /dev/null
SELECT t.ok('nor anyone without a company', app.bulk_peak(t.a(2,1), '(,)') = 0);
SELECT set_config('app.company_id', :A, false) \g /dev/null
SELECT t.fails('archiving a booked bulk item refused', $$UPDATE equipment_items SET archived_at = now() WHERE name = 'XLR cable'$$, 'bulk_stock_not_exceeded');

\echo '# 3. Units: no double booking, back-to-back allowed'
SELECT t.unit(:A, 1, 1), t.unit(:A, 2, 1) \g /dev/null
SELECT t.ok('same unit on two events that do not overlap', (SELECT count(*) FROM event_units) = 2);
SELECT t.fails('same unit on an overlapping event refused', $$SELECT t.unit('a0000000-0000-0000-0000-000000000000', 3, 1)$$, 'event_units_no_double_booking');
SELECT t.event(:A, 4, '16:00', '18:00'), t.unit(:A, 4, 1) \g /dev/null
SELECT t.ok('gear back 16:00, out again 16:00 accepted', (SELECT count(*) FROM event_units) = 3);

\echo '# 4. Bookings follow the event'
SELECT t.fails('reschedule onto a booked unit refused', $$SELECT t.move(4, '15:00', '18:00')$$, 'event_units_no_double_booking');
SELECT t.move(4, '18:00', '20:00') \g /dev/null
SELECT t.ok('unit booking moved with the event', (SELECT b.booked_window = e.gear_window AND lower(b.booked_window) = t.at('18:00')
   FROM event_units b JOIN events e ON e.id = b.event_id WHERE e.name = 'event 4'));
SELECT t.move(4, '17:00', '20:00') \g /dev/null
SELECT t.ok('moving to overlap the event''s own old window works', (SELECT lower(booked_window) = t.at('17:00') FROM event_units WHERE event_id = t.a(4,4)));
DELETE FROM event_units WHERE event_id = t.a(4,2);
SELECT t.fails('reschedule that breaks a bulk peak refused', $$SELECT t.move(2, '11:00', '14:00')$$, 'bulk_stock_not_exceeded');
SELECT t.ok('after refusal the event and its lines are unchanged', (SELECT lower(e.gear_window) = t.at('13:00') AND b.booked_window = e.gear_window
   FROM events e JOIN event_bulk_items b ON b.event_id = e.id WHERE e.name = 'event 2'));
SELECT t.status(1, 'cancelled') \g /dev/null
SELECT t.ok('cancel frees bulk and unit but keeps the lines', (SELECT count(*) FROM event_equipment WHERE event_id = t.a(4,1)) = 2
   AND app.bulk_peak(t.a(2,1), tstzrange(t.at('09:00'), t.at('12:00'))) = 4);
SELECT t.unit(:A, 3, 1) \g /dev/null
SELECT t.fails('app role cannot edit a copied window', $$UPDATE event_units SET event_window = '(,)'$$, '42501');
SELECT t.fails('app role cannot edit a copied status', $$UPDATE event_units SET event_status = 'cancelled'$$, '42501');
SELECT t.fails('app role cannot delete events', $$DELETE FROM events$$, '42501');
INSERT INTO event_units(company_id, event_id, unit_id, event_window, event_status) VALUES (:A, t.a(4,3), t.a(3,2), 'empty', 'cancelled');
SELECT t.ok('forged copies on insert are overwritten', (SELECT event_status = 'confirmed' AND NOT isempty(booked_window) FROM event_units WHERE unit_id = t.a(3,2)));

\echo '# 5. Tentative events: warn, never block; one door to "confirmed"'
SELECT t.fails('a cancelled event cannot jump to confirmed', $$SELECT t.status(1, 'confirmed')$$, 'events_status_step');
SELECT t.fails('a confirmed event cannot go back to tentative', $$SELECT t.status(2, 'tentative')$$, 'events_status_step');
SELECT t.status(1, 'tentative') \g /dev/null
SELECT t.ok('event 1 restored: tentative, holds nothing', app.bulk_peak(t.a(2,1), tstzrange(t.at('09:00'), t.at('12:00'))) = 4);
SELECT t.ok('its gear page names the event holding the unit', t.clashes(1) = 'booked:GTR-1>event 3');
SELECT t.fails('confirming while the unit is taken refused', $$SELECT t.status(1, 'confirmed')$$, 'event_units_no_double_booking');
SELECT t.ok('after refusal it is still tentative, lines too', (SELECT e.status = 'tentative' AND bool_and(b.event_status = 'tentative')
   FROM events e JOIN event_units b ON b.event_id = e.id WHERE e.name = 'event 1' GROUP BY e.status));
SELECT t.ok('the confirmed event sees the tentative wish as a warning', t.clashes(3) = 'also_tentative:GTR-1>event 1');
DELETE FROM event_units WHERE event_id = t.a(4,3) AND unit_id = t.a(3,1);
SELECT t.event(:A, 10, '09:00', '12:00', 30, 'tentative'), t.event(:A, 11, '09:00', '12:00', 30, 'tentative') \g /dev/null
SELECT t.unit(:A, 10, 1), t.unit(:A, 11, 1), t.bulk(:A, 10, 8), t.bulk(:A, 11, 99) \g /dev/null
SELECT t.ok('tentative events may hold the same unit and more than the stock', (SELECT count(*) FROM event_units WHERE unit_id = t.a(3,1) AND event_status = 'tentative') = 3);
SELECT t.ok('warnings: too few cables (own 8 + 4 booked of 10), unit also wanted',
  t.clashes(10) = 'also_tentative:GTR-1>event 1, also_tentative:GTR-1>event 11, too_few:XLR cable 12/10>event 3');
SELECT t.fails('confirming with too few cables refused', $$SELECT t.status(10, 'confirmed')$$, 'bulk_stock_not_exceeded');
UPDATE event_bulk_items SET quantity = 6 WHERE event_id = t.a(4,10);
SELECT t.ok('fits now, only warnings left', t.clashes(10) NOT LIKE '%booked%' AND t.clashes(10) LIKE '%also_tentative:XLR cable 115/10>event 1,%');
UPDATE equipment_units SET status = 'out_of_service' WHERE asset_label = 'GTR-1';
SELECT t.ok('out-of-service unit is listed', t.clashes(10) LIKE '%not_in_service:GTR-1%');
SELECT t.fails('confirming with an out-of-service unit refused', $$SELECT t.status(10, 'confirmed')$$, 'event_units_unit_bookable');
UPDATE equipment_units SET status = 'in_service' WHERE asset_label = 'GTR-1';
SELECT t.status(10, 'confirmed') \g /dev/null
SELECT t.ok('confirming works once everything fits', app.bulk_peak(t.a(2,1), tstzrange(t.at('09:00'), t.at('12:00'))) = 10);
SELECT t.ok('the other tentative event now shows the clash', t.clashes(11) LIKE '%booked:GTR-1>event 10%');
SELECT t.fails('a double click on a tentative event adds a unit once', $$SELECT t.unit('a0000000-0000-0000-0000-000000000000', 11, 1)$$, 'event_units_line_not_repeated');
SELECT t.fails('and a bulk line once', $$SELECT t.bulk('a0000000-0000-0000-0000-000000000000', 11, 1)$$, 'event_bulk_items_line_not_repeated');
SELECT t.unit(:A, 11, 1, '08:00', '10:00') \g /dev/null
SELECT t.ok('a unit twice at once on one event is shown before confirming', t.clashes(11) LIKE '%booked:GTR-1>event 11%');
SELECT t.status(10, 'cancelled') \g /dev/null
DELETE FROM event_bulk_items WHERE event_id = t.a(4,11);
SELECT t.fails('and refused when confirming', $$SELECT t.status(11, 'confirmed')$$, 'event_units_no_double_booking');
SELECT t.status(11, 'cancelled') \g /dev/null

\echo '# 6. Lines with their own gear times'
DELETE FROM event_units; DELETE FROM event_bulk_items;
SELECT t.event(:A, 20, '09:00', '12:00', 40), t.event(:A, 21, '09:00', '12:00', 41) \g /dev/null
CREATE FUNCTION pg_temp.h(h text) RETURNS text LANGUAGE sql AS $$ SELECT (h::interval + interval '10 days')::text $$;
SELECT t.unit(:A, 20, 1, pg_temp.h('00:00'), pg_temp.h('08:00')), t.unit(:A, 20, 1) \g /dev/null
SELECT t.ok('the same unit twice on one event at different times', (SELECT count(*) FROM event_equipment WHERE event_id = t.a(4,20)) = 2);
SELECT t.fails('but not at overlapping times', $$SELECT t.unit('a0000000-0000-0000-0000-000000000000', 20, 1, pg_temp.h('11:00'), pg_temp.h('13:00'))$$, 'event_units_no_double_booking');
SELECT t.unit(:A, 20, 2, pg_temp.h('09:00'), pg_temp.h('10:00')), t.unit(:A, 21, 2, pg_temp.h('10:00'), pg_temp.h('36:00')) \g /dev/null
SELECT t.ok('a unit brought back early is free for another event', (SELECT count(*) FROM event_units WHERE unit_id = t.a(3,2)) = 2);
SELECT t.fails('its own times cannot be stretched into the other booking', $$UPDATE event_units SET own_gear_back_at = own_gear_back_at + interval '1 minute' WHERE event_id = t.a(4,20) AND unit_id = t.a(3,2)$$, 'event_units_no_double_booking');
SELECT t.fails('nor dropped when the event''s times clash', $$UPDATE event_units SET own_gear_out_at = NULL, own_gear_back_at = NULL WHERE event_id = t.a(4,20) AND unit_id = t.a(3,2)$$, 'event_units_no_double_booking');
SELECT t.fails('one own time without the other refused', $$UPDATE event_units SET own_gear_back_at = NULL WHERE own_gear_back_at IS NOT NULL$$, 'event_units_own_times_in_order');
SELECT t.fails('own times in the wrong order refused, by name', $$UPDATE event_units SET own_gear_back_at = own_gear_out_at - interval '1 hour' WHERE own_gear_back_at IS NOT NULL$$, 'event_units_own_times_in_order');
SELECT t.fails('same for bulk lines', $$SELECT t.bulk('a0000000-0000-0000-0000-000000000000', 20, 1, 1, '10:00', '09:00')$$, 'event_bulk_items_own_times_in_order');
SELECT t.bulk(:A, 20, 6), t.bulk(:A, 20, 4, 1, pg_temp.h('11:00'), pg_temp.h('13:00')) \g /dev/null
SELECT t.fails('lines of one item on one event add up (6 + 4 of 10, +1)', $$SELECT t.bulk('a0000000-0000-0000-0000-000000000000', 20, 1, 1, pg_temp.h('11:30'), pg_temp.h('11:45'))$$, 'bulk_stock_not_exceeded');
SELECT t.bulk(:A, 20, 6, 1, pg_temp.h('12:00'), pg_temp.h('13:00')) \g /dev/null
SELECT t.ok('and fit when they do not overlap at the peak', app.bulk_peak(t.a(2,1), tstzrange(now(), NULL)) = 10);

\echo '# 6b. Moving the whole event at once'
-- event 20 now has GTR-1 at 00-08 and 09-12. Moving it 9 hours later puts the first line where the second was.
SELECT t.fails('one statement at a time trips over the event''s own lines', $$UPDATE event_units SET own_gear_out_at = own_gear_out_at + interval '9 hours', own_gear_back_at = own_gear_back_at + interval '9 hours' WHERE event_id = t.a(4,20) AND unit_id = t.a(3,1) AND own_gear_out_at IS NOT NULL$$, 'event_units_no_double_booking');
SELECT t.shift(:A, 20, 20, '05:00', '08:00', 40) \g /dev/null
DELETE FROM event_units WHERE unit_id = t.a(3,2);
BEGIN;
SELECT t.move_whole(t.a(4,20), '9 hours') \g /dev/null
SELECT t.ok('all together: no clash', t.clashes(20) = 'none');
SET CONSTRAINTS ALL IMMEDIATE;
COMMIT;
SELECT t.ok('default line, own-times lines and shift moved by the same amount',
  (SELECT array_agg(gear_out_at ORDER BY gear_out_at) FROM event_equipment WHERE event_id = t.a(4,20)) = ARRAY[t.at('09:00',40), t.at('18:00',40), t.at('18:00',40), t.at('20:00',40), t.at('21:00',40)]
  AND (SELECT starts_at = t.at('14:00',40) FROM event_shifts WHERE id = t.a(5,20)));
SELECT t.unit(:A, 21, 1) \g /dev/null
BEGIN;
SELECT t.move_whole(t.a(4,20), '24 hours') \g /dev/null
SELECT t.ok('a move that clashes is listed before saving', t.clashes(20) = 'booked:GTR-1>event 21');
SELECT t.fails('and the database refuses it anyway', 'SET CONSTRAINTS ALL IMMEDIATE', 'event_units_no_double_booking');
ROLLBACK;
BEGIN;
SELECT t.move_whole(t.a(4,20), '24 hours') \g /dev/null
\set ON_ERROR_STOP off
\set VERBOSITY terse
\echo '# the next line is an expected error, from COMMIT'
COMMIT;
\set ON_ERROR_STOP on
SELECT t.ok('also when the app forgets both and just commits', (SELECT starts_at = t.at('18:00',40) FROM events WHERE name = 'event 20')
  AND (SELECT starts_at = t.at('14:00',40) FROM event_shifts WHERE id = t.a(5,20)));
BEGIN;
SELECT t.move_whole(t.a(4,20), '24 hours'), t.move_whole(t.a(4,21), '24 hours') \g /dev/null
SET CONSTRAINTS ALL IMMEDIATE;
SELECT t.ok('two events that share a unit can move in one transaction', (SELECT count(*) FROM event_units WHERE unit_id = t.a(3,1)) = 3);
ROLLBACK;
UPDATE equipment_items SET bulk_quantity = 12 WHERE name = 'XLR cable';
SELECT t.fails('postponing the check does not skip the bulk rule', $$DO $d$ BEGIN SET CONSTRAINTS ALL DEFERRED;
  UPDATE event_bulk_items SET quantity = 9; SET CONSTRAINTS ALL IMMEDIATE; END $d$; $$, 'bulk_stock_not_exceeded');
UPDATE equipment_items SET bulk_quantity = 10 WHERE name = 'XLR cable';

\echo '# 6c. Replacing gear on a running event (used to need a second event)'
INSERT INTO events(id, company_id, name, location_name, time_zone, starts_at, ends_at, gear_out_at, gear_back_at, status) VALUES
  (t.a(4,30), :A, 'event 30', 'Field', 'UTC', now() - interval '1 day', now() + interval '1 day', now() - interval '1 day', now() + interval '1 day', 'confirmed'),
  (t.a(4,31), :A, 'event 31', 'Club',  'UTC', now() - interval '1 day', now() - interval '1 hour', now() - interval '1 day', now() - interval '1 hour', 'confirmed');
INSERT INTO equipment_units(id, company_id, item_id, asset_label) VALUES (t.a(3,31), :A, t.a(2,2), 'MIX-1'), (t.a(3,32), :A, t.a(2,2), 'MIX-2');
SELECT t.unit(:A, 30, 31), t.unit(:A, 31, 32) \g /dev/null
UPDATE equipment_units SET status = 'out_of_service' WHERE asset_label = 'MIX-1';
SELECT t.ok('broken unit flagged on the running event', (SELECT needs_replacement FROM event_equipment WHERE asset_label = 'MIX-1'));
SELECT t.fails('spare that was elsewhere yesterday: not for the whole event', $$SELECT t.unit('a0000000-0000-0000-0000-000000000000', 30, 32)$$, 'event_units_no_double_booking');
BEGIN;
INSERT INTO event_units(company_id, event_id, unit_id, own_gear_out_at, own_gear_back_at) SELECT company_id, event_id, t.a(3,32), now(), upper(booked_window) FROM event_units WHERE unit_id = t.a(3,31);
UPDATE event_units SET own_gear_out_at = lower(booked_window), own_gear_back_at = now() WHERE unit_id = t.a(3,31);
COMMIT;
SELECT t.ok('but from now on it can, on the same event, and the flag is gone', (SELECT array_agg(asset_label || needs_replacement ORDER BY gear_out_at)
  FROM event_equipment WHERE event_id = t.a(4,30)) = '{MIX-1false,MIX-2false}');

\echo '# 7. Unit status, archiving, tracking method'
DELETE FROM event_units; DELETE FROM event_bulk_items;
SELECT t.unit(:A, 3, 2), t.bulk(:A, 3, 4) \g /dev/null
UPDATE equipment_units SET status = 'out_of_service' WHERE asset_label = 'GTR-2';
SELECT t.ok('out of service allowed while booked, and flagged', (SELECT needs_replacement FROM event_equipment WHERE asset_label = 'GTR-2'));
SELECT t.move(3, '09:00', '17:00') \g /dev/null
SELECT t.ok('out-of-service unit does not block a reschedule', (SELECT upper(gear_window) = t.at('17:00') FROM events WHERE name = 'event 3'));
SELECT t.fails('out-of-service unit cannot be newly booked', $$SELECT t.unit('a0000000-0000-0000-0000-000000000000', 4, 2)$$, 'event_units_unit_bookable');
SELECT t.fails('retiring a booked unit refused', $$UPDATE equipment_units SET status = 'retired' WHERE asset_label = 'GTR-2'$$, 'equipment_still_booked');
SELECT t.fails('archiving an item with booked units refused', $$UPDATE equipment_items SET archived_at = now() WHERE name = 'Stratocaster'$$, 'equipment_still_booked');
SELECT t.fails('units under a bulk item refused', $$INSERT INTO equipment_units(company_id,item_id,asset_label) VALUES ('a0000000-0000-0000-0000-000000000000',t.a(2,1),'X')$$, '23503');
SELECT t.fails('quantity of an individual item refused', $$SELECT t.bulk('a0000000-0000-0000-0000-000000000000', 2, 1, 2)$$, '23503');
SELECT t.fails('switching tracking with units refused', $$UPDATE equipment_items SET tracking = 'bulk', bulk_quantity = 2 WHERE name = 'Stratocaster'$$, '23503');
SELECT t.fails('switching tracking with bookings refused', $$UPDATE equipment_items SET tracking = 'individual', bulk_quantity = NULL WHERE name = 'XLR cable'$$, '23503');
SELECT t.fails('deleting a booked unit refused', $$DELETE FROM equipment_units WHERE asset_label = 'GTR-2'$$, '23503');
INSERT INTO equipment_items(company_id, id, item_group, name, tracking, bulk_quantity) VALUES
  (:A, t.a(2,90), 'musical', 'Item 90', 'individual', NULL), (:A, t.a(2,91), 'miscellaneous', 'Item 91', 'bulk', 5);
INSERT INTO equipment_units(company_id, id, item_id, asset_label) VALUES (:A, t.a(3,90), t.a(2,90), 'U90');
SELECT t.event(:A, 90, '09:00', '12:00', 60, 'tentative'), t.unit(:A, 90, 90), t.bulk(:A, 90, 2, 91) \g /dev/null
UPDATE equipment_items SET archived_at = now() WHERE name IN ('Item 90', 'Item 91');
SELECT t.ok('a tentative event does not stop archiving, but is flagged', (SELECT count(*) FROM event_equipment WHERE event_id = t.a(4,90) AND needs_replacement) = 2
  AND t.clashes(90) = 'not_in_service:U90, too_few:Item 91 2/0');
DELETE FROM event_bulk_items WHERE event_id = t.a(4,90);
SELECT t.fails('and cannot be confirmed with archived gear', $$SELECT t.status(90, 'confirmed')$$, 'event_units_unit_bookable');

\echo '# 8. Past bookings are not re-judged'
SELECT t.event(:A, 5, '09:00', '12:00', -30) \g /dev/null
SELECT t.bulk(:A, 5, 10) \g /dev/null
DELETE FROM event_bulk_items WHERE event_id <> t.a(4,5);
UPDATE equipment_items SET bulk_quantity = 3 WHERE name = 'XLR cable';
SELECT t.ok('stock may drop below a past peak', (SELECT bulk_quantity FROM equipment_items WHERE name = 'XLR cable') = 3);
UPDATE event_bulk_items SET quantity = 9;
SELECT t.fails('moving that event to the future is judged', $$SELECT t.move(5, '09:00', '12:00')$$, 'bulk_stock_not_exceeded');
DELETE FROM event_bulk_items;
INSERT INTO equipment_units(id, company_id, item_id, asset_label) VALUES (t.a(3,3), :A, t.a(2,2), 'GTR-3');
SELECT t.unit(:A, 5, 3) \g /dev/null
UPDATE equipment_units SET status = 'retired' WHERE asset_label = 'GTR-3';
SELECT t.ok('a unit with only past bookings can be retired', (SELECT status = 'retired' FROM equipment_units WHERE asset_label = 'GTR-3'));
SELECT t.fails('moving that event to the future with a retired unit refused', $$SELECT t.move(5, '09:00', '12:00')$$, 'event_units_unit_bookable');
SELECT t.fails('giving that line own times in the future refused too', $$UPDATE event_units SET own_gear_out_at = t.at('1:00'), own_gear_back_at = t.at('2:00') WHERE unit_id = t.a(3,3)$$, 'event_units_unit_bookable');
UPDATE events SET gear_back_at = gear_back_at + interval '1 hour' WHERE name = 'event 5';
SELECT t.ok('correcting it within the past still works', (SELECT upper(booked_window) = t.at('13:00', -30) FROM event_units WHERE unit_id = t.a(3,3)));
SELECT t.unit(:A, 1, 1), t.status(1, 'tentative') \g /dev/null
SELECT t.status(1, 'confirmed') \g /dev/null
INSERT INTO equipment_items(id, company_id, item_group, name, tracking, archived_at) VALUES (t.a(2,3), :A, 'musical', 'Old model', 'individual', now());
SELECT t.fails('a booked unit cannot move to an archived item', $$UPDATE equipment_units SET item_id = t.a(2,3) WHERE asset_label = 'GTR-1'$$, 'equipment_still_booked');
UPDATE equipment_items SET archived_at = NULL WHERE name = 'Old model';
UPDATE equipment_units SET item_id = t.a(2,3) WHERE asset_label = 'GTR-1';
SELECT t.ok('it can move to an active item', (SELECT item_name = 'Old model' FROM event_equipment WHERE asset_label = 'GTR-1' LIMIT 1));
UPDATE equipment_units SET item_id = t.a(2,2) WHERE asset_label = 'GTR-1';

\echo '# 9. Shifts and answers'
SELECT t.event(:A, 40, '18:00', '23:00', 30, 'tentative') \g /dev/null
SELECT t.shift(:A, 40, 40, '08:00', '12:00'), t.shift(:A, 41, 40, '17:00', '23:00'), t.shift(:A, 42, 40, '23:00', '26:00') \g /dev/null
SELECT t.assign(:A, 40, 2), t.assign(:A, 41, 2), t.assign(:A, 40, 3), t.assign(:A, 42, 3) \g /dev/null
CREATE TEMP VIEW crew AS SELECT s.name || '/' || right(a.employee_id::text, 1) AS who, a.response, a.asked_at IS NOT NULL AS asked, a.asked_because AS why, s.event_id
  FROM shift_assignments a JOIN event_shifts s ON s.id = a.shift_id;
CREATE FUNCTION pg_temp.crew(ev int) RETURNS text LANGUAGE sql AS $$ SELECT string_agg(who || ' ' || response || CASE WHEN asked THEN ' ' || why ELSE ' -' END, ', ' ORDER BY who) FROM crew WHERE event_id = t.a(4, ev) $$;
SELECT t.ok('one person on several shifts; tentative: nobody has been asked', pg_temp.crew(40) = 'shift 40/2 pending -, shift 40/3 pending -, shift 41/2 pending -, shift 42/3 pending -');
SELECT t.fails('same person twice on one shift refused', $$SELECT t.assign('a0000000-0000-0000-0000-000000000000', 40, 2)$$, '23505');
SELECT t.fails('shift that ends before it starts refused, by name', $$SELECT t.shift('a0000000-0000-0000-0000-000000000000', 43, 40, '12:00', '08:00')$$, 'event_shifts_times_in_order');
SELECT t.fails('no yes before being asked', $$UPDATE shift_assignments SET response = 'accepted', responded_at = now() WHERE event_id = t.a(4,40)$$, 'shift_assignments_asked_before_yes');
SELECT t.fails('no message about a tentative event', $$INSERT INTO notifications(company_id,event_id,employee_id,kind,shift_starts_at,data) VALUES ('a0000000-0000-0000-0000-000000000000',t.a(4,40),t.a(1,2),'assigned',now(),'{"changes":[{"shift_id":1}]}')$$, 'notifications_not_while_tentative');
BEGIN;
UPDATE shift_assignments SET response = 'declined', responded_at = now(), responded_by = t.a(1,1) WHERE event_id = t.a(4,40) AND employee_id = t.a(1,3);
SELECT t.status(40, 'confirmed') \g /dev/null
SELECT t.ok('someone deactivated during planning (recorded as declined) is not asked', pg_temp.crew(40) = 'shift 40/2 pending assigned, shift 40/3 declined -, shift 41/2 pending assigned, shift 42/3 declined -');
ROLLBACK;
SELECT t.status(40, 'confirmed') \g /dev/null
SELECT t.ok('confirming asks everyone', (SELECT bool_and(asked) FROM crew WHERE event_id = t.a(4,40)));
SELECT t.answer(id, t.a(1,2), 'accepted', period) FROM event_shifts WHERE event_id = t.a(4,40) \g /dev/null
SELECT t.answer(id, t.a(1,3), CASE name WHEN 'shift 40' THEN 'accepted' ELSE 'declined' END, period) FROM event_shifts WHERE event_id = t.a(4,40) \g /dev/null
SELECT t.ok('each shift has its own answer', pg_temp.crew(40) = 'shift 40/2 accepted assigned, shift 40/3 accepted assigned, shift 41/2 accepted assigned, shift 42/3 declined assigned');
SELECT t.fails('an answer needs a time', $$UPDATE shift_assignments SET responded_at = NULL WHERE event_id = t.a(4,40)$$, 'shift_assignments_answer_has_time');
UPDATE event_shifts SET ends_at = ends_at + interval '5 minutes' WHERE id = t.a(5,40);
SELECT t.ok('changing one shift asks only its people again', pg_temp.crew(40) = 'shift 40/2 pending times_changed, shift 40/3 pending times_changed, shift 41/2 accepted assigned, shift 42/3 declined assigned');
SELECT t.fails('an answer based on the old times refused', $$SELECT t.answer(t.a(5,40), t.a(1,2), 'accepted', tstzrange(t.at('08:00'), t.at('12:00')))$$, 'P0100');
UPDATE event_shifts SET name = 'shift 41', starts_at = starts_at WHERE id = t.a(5,41);
UPDATE events SET notes = 'x', gear_back_at = gear_back_at + interval '1 hour' WHERE id = t.a(4,40);
SELECT t.ok('saving without a change, or changing only event times, asks nobody', pg_temp.crew(40) LIKE '%shift 41/2 accepted%');
SELECT t.move_whole(t.a(4,40), '7 days') \g /dev/null
SELECT t.ok('moving the whole event asks everyone who had not declined', pg_temp.crew(40) = 'shift 40/2 pending times_changed, shift 40/3 pending times_changed, shift 41/2 pending times_changed, shift 42/3 declined assigned');
SELECT t.answer(id, t.a(1,2), 'accepted', period) FROM event_shifts WHERE id = t.a(5,40) \g /dev/null
UPDATE shift_assignments SET response = 'pending', responded_at = NULL, responded_by = NULL WHERE shift_id = t.a(5,42);
SELECT t.ok('asking again someone who declined', pg_temp.crew(40) LIKE '%shift 42/3 pending asked_again' AND (SELECT asked_at = now() OR asked_at > now() - interval '5 seconds' FROM shift_assignments WHERE shift_id = t.a(5,42)));
UPDATE shift_assignments SET response = 'declined', responded_at = now() WHERE shift_id = t.a(5,42);
SELECT t.status(40, 'cancelled') \g /dev/null
SELECT t.ok('cancelling keeps the answers on record', pg_temp.crew(40) LIKE 'shift 40/2 accepted%');
SELECT t.status(40, 'tentative') \g /dev/null
SELECT t.ok('restoring clears each yes, keeps each no, asks nobody', pg_temp.crew(40) = 'shift 40/2 pending -, shift 40/3 pending -, shift 41/2 pending -, shift 42/3 declined -');
BEGIN;
UPDATE shift_assignments SET response = 'pending', responded_at = NULL, responded_by = NULL WHERE shift_id = t.a(5,42);
SELECT t.ok('asking again on a tentative event waits for the confirmation', pg_temp.crew(40) LIKE '%shift 42/3 pending -');
ROLLBACK;
SELECT t.status(40, 'confirmed') \g /dev/null
SELECT t.ok('confirming again asks again, marked as restored', pg_temp.crew(40) = 'shift 40/2 pending restored, shift 40/3 pending restored, shift 41/2 pending restored, shift 42/3 declined -');
SELECT t.shift(:A, 44, 40, '10:00', '11:00') \g /dev/null
SELECT t.assign(:A, 44, 2) \g /dev/null
SELECT t.ok('assigned to a confirmed event: asked at once', pg_temp.crew(40) LIKE '%shift 44/2 pending assigned%');
DELETE FROM event_shifts WHERE id = t.a(5,44);
SELECT t.ok('deleting a shift removes its crew', pg_temp.crew(40) NOT LIKE '%shift 44%');
-- a shift that is running, and one that is over
INSERT INTO event_shifts(id, company_id, event_id, name, starts_at, ends_at) VALUES
  (t.a(5,50), :A, t.a(4,30), 'shift 50', now() - interval '1 hour', now() + interval '1 hour'),
  (t.a(5,51), :A, t.a(4,30), 'shift 51', now() - interval '3 hours', now() - interval '2 hours');
SELECT t.assign(:A, 50, 2) \g /dev/null
SELECT t.answer(id, t.a(1,2), 'accepted', period) FROM event_shifts WHERE id = t.a(5,50) \g /dev/null
UPDATE event_shifts SET ends_at = ends_at + interval '1 hour' WHERE id = t.a(5,50);
SELECT t.ok('a running shift that ends later keeps its answers', pg_temp.crew(30) = 'shift 50/2 accepted assigned');
UPDATE event_shifts SET starts_at = starts_at + interval '7 days', ends_at = ends_at + interval '7 days' WHERE id = t.a(5,50);
SELECT t.ok('postponing it to next week asks again', pg_temp.crew(30) = 'shift 50/2 pending times_changed');
SELECT t.ok('an event closes after its last shift, not only its gear', app.event_closes_at(t.a(4,30)) = (SELECT ends_at FROM event_shifts WHERE id = t.a(5,50)));
UPDATE event_shifts SET starts_at = now() - interval '1 hour', ends_at = now() - interval '1 minute' WHERE id = t.a(5,50);
SELECT t.ok('without shifts ahead: at gear back', app.event_closes_at(t.a(4,30)) = (SELECT gear_back_at FROM events WHERE id = t.a(4,30)));
SELECT t.event(:A, 41, '09:00', '12:00', 33, 'tentative') \g /dev/null
INSERT INTO event_shifts(id, company_id, event_id, name, starts_at, ends_at) VALUES (t.a(5,52), :A, t.a(4,41), 'shift 52', now() - interval '3 hours', now() - interval '2 hours');
SELECT t.assign(:A, 52, 2), t.status(41, 'confirmed') \g /dev/null
SELECT t.ok('confirming does not ask about a shift that is over', pg_temp.crew(41) = 'shift 52/2 pending -');

\echo '# 9b. Overlap warnings: shift against shift'
-- queries 5.6, 5.7 and 5.8 of database-schema.md
CREATE FUNCTION pg_temp.overlaps(emp int, sh int) RETURNS text LANGUAGE sql AS $$
  SELECT coalesce(string_agg(o.name, ',' ORDER BY o.name), 'none') FROM event_shifts me
  JOIN shift_assignments a ON a.employee_id = t.a(1,emp) AND a.shift_id <> me.id AND a.response <> 'declined'
  JOIN event_shifts o ON o.id = a.shift_id AND o.period && me.period
  JOIN events e ON e.id = o.event_id AND e.status <> 'cancelled' WHERE me.id = t.a(5,sh) $$;
CREATE TEMP VIEW unconfirmed AS
WITH busy AS MATERIALIZED (
  SELECT a.employee_id, s.id AS shift_id, s.event_id, s.period,
         max(s.ends_at) OVER (PARTITION BY a.employee_id ORDER BY s.starts_at, s.id
                              ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) > s.starts_at AS clashes
  FROM shift_assignments a JOIN event_shifts s ON s.id = a.shift_id AND s.ends_at > now()
  JOIN events e ON e.id = s.event_id AND e.status = 'confirmed'
  WHERE a.response <> 'declined')
SELECT 'shift ' || right(x.shift_id::text, 2) || ' + shift ' || right(y.shift_id::text, 2) AS pair
FROM busy y JOIN busy x ON x.employee_id = y.employee_id AND x.period && y.period
                       AND (lower(x.period), x.shift_id) < (lower(y.period), y.shift_id)
WHERE y.clashes AND NOT EXISTS (SELECT FROM crew_overlap_confirmations c WHERE c.employee_id = y.employee_id
  AND (c.shift_id, c.period, c.other_shift_id, c.other_period)
      IN ((x.shift_id, x.period, y.shift_id, y.period), (y.shift_id, y.period, x.shift_id, x.period)));
\set CONFIRM 'INSERT INTO crew_overlap_confirmations (company_id, employee_id, shift_id, other_shift_id, period, other_period, confirmed_by) SELECT x.company_id, t.a(1,3), x.id, y.id, x.period, y.period, t.a(1,1) FROM event_shifts x, event_shifts y WHERE x.id = least(:s1, :s2) AND y.id = greatest(:s1, :s2) ON CONFLICT (company_id, employee_id, shift_id, other_shift_id) DO UPDATE SET period = excluded.period, other_period = excluded.other_period, confirmed_by = excluded.confirmed_by, confirmed_at = now();'
\set s1 't.a(5,61)'
\set s2 't.a(5,60)'
SELECT t.event(:A, 60, '09:00', '20:00', 50), t.event(:A, 61, '09:00', '20:00', 50) \g /dev/null
SELECT t.shift(:A, 60, 60, '08:00', '12:00', 50), t.shift(:A, 61, 61, '11:00', '14:00', 50), t.shift(:A, 62, 61, '14:00', '16:00', 50), t.shift(:A, 63, 60, '13:00', '15:00', 50) \g /dev/null
SELECT t.assign(:A, 60, 3), t.assign(:A, 62, 3) \g /dev/null
SELECT t.ok('two events at the same time, shifts apart: no warning', pg_temp.overlaps(3,60) = 'none' AND NOT EXISTS (SELECT FROM unconfirmed));
SELECT t.ok('overlapping shift warned about before assigning; back-to-back is not', pg_temp.overlaps(3,61) = 'shift 60');
SELECT t.assign(:A, 61, 3) \g /dev/null
SELECT t.ok('assigning anyway is allowed; listed until confirmed', (SELECT string_agg(pair, ',') FROM unconfirmed) = 'shift 60 + shift 61');
:CONFIRM
SELECT t.ok('confirmed: gone from the list', NOT EXISTS (SELECT FROM unconfirmed));
SELECT t.assign(:A, 63, 3) \g /dev/null
SELECT t.ok('a third shift is a new overlap with each of the two it meets', (SELECT string_agg(pair, ',' ORDER BY pair) FROM unconfirmed) = 'shift 61 + shift 63,shift 63 + shift 62');
DELETE FROM shift_assignments WHERE shift_id IN (t.a(5,63), t.a(5,62));
SELECT t.shift(:A, 64, 60, '09:00', '10:00', 50), t.assign(:A, 64, 3) \g /dev/null
SELECT t.ok('two overlapping shifts of one event count too', (SELECT string_agg(pair, ',') FROM unconfirmed) = 'shift 60 + shift 64');
DELETE FROM shift_assignments WHERE shift_id = t.a(5,64);
UPDATE event_shifts SET starts_at = starts_at + interval '30 minutes' WHERE id = t.a(5,61);
SELECT t.ok('moving a shift makes the confirmation lapse', (SELECT count(*) FROM unconfirmed) = 1);
:CONFIRM
SELECT t.ok('it can be confirmed again', NOT EXISTS (SELECT FROM unconfirmed) AND (SELECT count(*) FROM crew_overlap_confirmations) = 1);
UPDATE shift_assignments SET response = 'declined', responded_at = now(), responded_by = employee_id WHERE shift_id = t.a(5,61);
SELECT t.ok('a declined shift no longer clashes', pg_temp.overlaps(3,60) = 'none');
DELETE FROM shift_assignments WHERE shift_id = t.a(5,61);
SELECT t.ok('taking the person off removes the confirmation', NOT EXISTS (SELECT FROM crew_overlap_confirmations));

\echo '# 10. Messages: channels and urgency'
SELECT t.ok('default: close to the shift = 48 hours', (SELECT urgent_notice_hours FROM companies) = 48);
CREATE FUNCTION pg_temp.channels(k text, start interval) RETURNS text LANGUAGE plpgsql AS $$ DECLARE n uuid; BEGIN
  INSERT INTO notifications(company_id, event_id, employee_id, kind, shift_starts_at, is_urgent, data)
  VALUES ('a0000000-0000-0000-0000-000000000000', t.a(4,60), t.a(1,2), k, now() + start, true, '{"changes":[{"shift_id":1}]}') RETURNING id INTO n;   -- is_urgent is ignored
  RETURN (SELECT string_agg(channel || ' ' || status, ', ' ORDER BY channel) FROM notification_deliveries WHERE notification_id = n);
END $$;
\set QUIETLY '\'email pending, push pending\''
\set URGENT '\'email pending, push pending, sms pending\''
SELECT t.ok('assigned far ahead: email and push', pg_temp.channels('assigned', '49 hours') = :QUIETLY);
SELECT t.ok('assigned close to the shift: also SMS', pg_temp.channels('assigned', '47 hours') = :URGENT AND pg_temp.channels('asked_again', '1 hour') = :URGENT);
SELECT t.ok('cancelled or time changed: SMS however far ahead', pg_temp.channels('cancelled', '90 days') = :URGENT AND pg_temp.channels('times_changed', '90 days') = :URGENT AND pg_temp.channels('cancelled', NULL) = :URGENT);
SELECT t.ok('location, removed, declined: never SMS, even if the app asks for it', pg_temp.channels('location_changed', '1 hour') = :QUIETLY AND pg_temp.channels('removed', '1 hour') = :QUIETLY AND pg_temp.channels('declined', '1 hour') = :QUIETLY);
UPDATE companies SET urgent_notice_hours = 12;
SELECT t.ok('the owner can change the number', pg_temp.channels('assigned', '13 hours') = :QUIETLY AND pg_temp.channels('assigned', '11 hours') = :URGENT);
UPDATE companies SET urgent_notice_hours = 0;
SELECT t.ok('0 switches SMS for assignments off, also for a shift already running', pg_temp.channels('assigned', '-1 hour') = :QUIETLY AND pg_temp.channels('cancelled', '-1 hour') = :URGENT);
UPDATE companies SET urgent_notice_hours = 48;
SELECT t.fails('unknown message kind refused', $$SELECT pg_temp.channels('x', '1 hour')$$, 'notifications_kind_known');
SELECT t.fails('asking without a shift start refused', $$SELECT pg_temp.channels('assigned', NULL)$$, 'notifications_ask_has_shift');
SELECT t.fails('the app cannot add an SMS itself', $$INSERT INTO notification_deliveries(company_id, notification_id, channel) SELECT company_id, id, 'sms' FROM notifications$$, '42501');
SELECT t.fails('nor turn an email into one', $$UPDATE notification_deliveries SET channel = 'sms'$$, '42501');
SELECT t.fails('sent without a time refused', $$UPDATE notification_deliveries SET status = 'sent'$$, 'notification_deliveries_sent_has_time');
SELECT t.fails('sent without what the text said refused', $$UPDATE notification_deliveries SET status = 'sent', sent_at = now(), told_until = now()$$, 'notification_deliveries_sent_says_what');
UPDATE notification_deliveries SET status = 'sent', sent_at = now(), told_until = now(), told_shifts = '{}', told_place = true, attempts = 1 WHERE channel = 'email';
UPDATE notification_deliveries SET status = 'failed', attempts = 5, last_error = 'timeout' WHERE channel = 'push';
SELECT t.ok('each channel keeps its own result', (SELECT count(DISTINCT status) FROM notification_deliveries) = 3);
SELECT t.fails('phone number without country code refused', $$UPDATE employees SET phone = '0612345678' WHERE id = t.a(1,2)$$, 'employees_phone_international');
UPDATE employees SET phone = '+33612345678' WHERE id = t.a(1,2);
INSERT INTO push_subscriptions(company_id, employee_id, endpoint, p256dh, auth) VALUES (:A, t.a(1,2), 'https://push.test/1', 'k', 's'), (:A, t.a(1,2), 'https://push.test/2', 'k', 's');
INSERT INTO push_subscriptions(company_id, employee_id, endpoint, p256dh, auth) VALUES (:A, t.a(1,3), 'https://push.test/2', 'k', 's')
  ON CONFLICT (company_id, endpoint) DO UPDATE SET employee_id = excluded.employee_id, p256dh = excluded.p256dh, auth = excluded.auth;
SELECT t.ok('several devices per person; a device follows whoever signs in on it', (SELECT string_agg(right(employee_id::text,1), '' ORDER BY endpoint) FROM push_subscriptions) = '23');
UPDATE employees SET deactivated_at = now() WHERE id = t.a(1,3);
SELECT t.ok('deactivating a person removes their devices', (SELECT count(*) FROM push_subscriptions) = 1);
UPDATE employees SET deactivated_at = NULL WHERE id = t.a(1,3);

\echo '# 10b. One save, one message per person: who is told what'
CREATE FUNCTION pg_temp.answer(sh int, emp int, ans text) RETURNS void LANGUAGE sql AS $$ SELECT t.answer(id, t.a(1,emp), ans, period) FROM event_shifts WHERE id = t.a(5,sh) $$;
SELECT t.event(:A, 70, '09:00', '20:00', 30, 'tentative') \g /dev/null
SELECT t.shift(:A, 70, 70, '08:00', '12:00'), t.shift(:A, 71, 70, '17:00', '23:00'), t.shift(:A, 72, 70, '23:00', '26:00') \g /dev/null
SELECT t.says('nobody hears of a tentative event', 70, $$SELECT t.assign(company_id,70,2), t.assign(company_id,71,2), t.assign(company_id,70,3) FROM events WHERE id = t.a(4,70)$$, 'nobody');
SELECT t.says('confirming: all shifts of a person in one message', 70, $$SELECT t.status(70,'confirmed')$$, '2 assigned: assigned 70, assigned 71 | 3 assigned: assigned 70');
SELECT t.says('new shift name, event times, notes: nobody', 70, $$UPDATE events SET notes = 'n', gear_back_at = gear_back_at + interval '1 hour' WHERE id = t.a(4,70); UPDATE event_shifts SET name = name || '!' WHERE id = t.a(5,70)$$, 'nobody');
SELECT t.says('a shift changes: its people, SMS too', 70, $$UPDATE event_shifts SET ends_at = ends_at + interval '1 hour' WHERE id = t.a(5,70)$$, '2 times_changed+sms: times_changed 70 | 3 times_changed+sms: times_changed 70');
SELECT t.ok('with name and times from before', (SELECT data->'changes'->0->>'name' = 'shift 70!' AND (data->'changes'->0->>'old_ends_at')::timestamptz = t.at('12:00')
  FROM notifications WHERE event_id = t.a(4,70) ORDER BY created_at DESC LIMIT 1));
SELECT t.says('new place: everyone, with the old place, no SMS', 70, $$UPDATE events SET location_name = 'Arena' WHERE id = t.a(4,70)$$, '2 location_changed: location_changed 70, location_changed 71, was at Hall | 3 location_changed: location_changed 70, was at Hall');
SELECT pg_temp.answer(70, 3, 'declined') \g /dev/null
SELECT t.says('asking again after a no is "asked again", also if the shift moved before: no SMS', 70, $$UPDATE shift_assignments SET response = 'pending', responded_at = NULL, responded_by = NULL WHERE shift_id = t.a(5,70) AND employee_id = t.a(1,3)$$, '3 asked_again: asked_again 70');
SELECT t.says('assigned and moved in one save: just assigned', 70, $$SELECT t.assign(company_id,72,3) FROM events WHERE id = t.a(4,70); UPDATE event_shifts SET ends_at = ends_at + interval '1 hour' WHERE id = t.a(5,72)$$, '3 assigned: assigned 72');
SELECT t.says('taken off a shift', 70, $$DELETE FROM shift_assignments WHERE shift_id = t.a(5,72)$$, '3 removed: removed 72');
SELECT t.says('one shift deleted, one moved, new place: one message with all three, by SMS', 70, $$DELETE FROM event_shifts WHERE id = t.a(5,70); UPDATE event_shifts SET starts_at = starts_at + interval '1 hour' WHERE id = t.a(5,71); UPDATE events SET location_name = 'Park' WHERE id = t.a(4,70)$$,
  '2 cancelled+sms: cancelled 70, times_changed 71, was at Arena | 3 cancelled+sms: cancelled 70');
SELECT t.says('a yes recorded while assigning (they phoned): no message', 70, $$INSERT INTO shift_assignments(company_id,event_id,shift_id,employee_id,response,responded_at) SELECT company_id, id, t.a(5,72), t.a(1,3), 'accepted', now() FROM events WHERE id = t.a(4,70)$$, 'nobody');
SELECT pg_temp.answer(71, 2, 'declined') \g /dev/null
SELECT t.says('event cancelled: not those who had declined', 70, $$SELECT t.status(70,'cancelled')$$, '3 cancelled+sms: cancelled 72');
SELECT t.says('restored: nobody', 70, $$SELECT t.status(70,'tentative')$$, 'nobody');
SELECT t.says('confirmed again: asked again', 70, $$SELECT t.status(70,'confirmed')$$, '3 asked_again: asked_again 72');
UPDATE employees SET deactivated_at = now() WHERE id = t.a(1,3);
SELECT t.says('inactive people get nothing', 70, $$SELECT t.status(70,'cancelled')$$, 'nobody');
UPDATE employees SET deactivated_at = NULL WHERE id = t.a(1,3);
SELECT t.event(:A, 71, '09:00', '20:00', 30, 'tentative'), t.shift(:A, 73, 71, '08:00', '12:00'), t.assign(:A, 73, 2) \g /dev/null
SELECT t.says('cancelling a tentative event: nobody', 71, $$SELECT t.status(71,'cancelled')$$, 'nobody');
SELECT t.fails('a message without its list of changes refused', $$INSERT INTO notifications(company_id,event_id,employee_id,kind,data) VALUES ('a0000000-0000-0000-0000-000000000000',t.a(4,71),t.a(1,2),'cancelled','{}')$$, 'notifications_list_changes');

\echo '# 10c. The same on a running event: 75 is over, 76 is running, 77 comes later'
INSERT INTO events(id, company_id, name, location_name, time_zone, starts_at, ends_at, gear_out_at, gear_back_at, status)
  VALUES (t.a(4,72), :A, 'event 72', 'Field', 'UTC', now() - interval '1 day', now() + interval '1 day', now() - interval '1 day', now() + interval '1 day', 'confirmed');
INSERT INTO event_shifts(id, company_id, event_id, name, starts_at, ends_at) VALUES
  (t.a(5,75), :A, t.a(4,72), 'shift 75', now() - interval '5 hours', now() - interval '1 hour'),
  (t.a(5,76), :A, t.a(4,72), 'shift 76', now() - interval '1 hour',  now() + interval '2 hours'),
  (t.a(5,77), :A, t.a(4,72), 'shift 77', now() + interval '3 hours', now() + interval '5 hours');
SELECT t.assign(:A, 75, 2), t.assign(:A, 76, 2), t.assign(:A, 77, 2), t.assign(:A, 75, 3) \g /dev/null
SELECT pg_temp.answer(n, 2, 'accepted') FROM generate_series(75,77) n \g /dev/null
SELECT pg_temp.answer(75, 3, 'accepted') \g /dev/null
SELECT t.says('running shift ends later: they are told', 72, $$UPDATE event_shifts SET ends_at = ends_at + interval '1 hour' WHERE id = t.a(5,76)$$, '2 times_changed+sms: times_changed 76');
SELECT t.ok('and their answer is kept', pg_temp.crew(72) LIKE '%76/2 accepted%');
SELECT t.says('correcting a finished shift: nobody', 72, $$UPDATE event_shifts SET ends_at = ends_at - interval '30 minutes' WHERE id = t.a(5,75)$$, 'nobody');
SELECT t.ok('and answers are kept', pg_temp.crew(72) LIKE 'shift 75/2 accepted assigned, shift 75/3 accepted assigned%');
SELECT t.says('cancelled on day two: only crew with a shift not yet over', 72, $$SELECT t.status(72,'cancelled')$$, '2 cancelled+sms: cancelled 76, cancelled 77');
SELECT t.status(72, 'tentative') \g /dev/null
SELECT t.ok('restoring leaves worked shifts as they were', pg_temp.crew(72) = 'shift 75/2 accepted assigned, shift 75/3 accepted assigned, shift 76/2 pending -, shift 77/2 pending -');
SELECT t.says('confirmed again: asked for the open shifts, and SMS because they are close', 72, $$SELECT t.status(72,'confirmed')$$, '2 asked_again+sms: asked_again 76, asked_again 77');
-- 74 is over; 3 was not asked, 2 is assigned later and has said yes
INSERT INTO event_shifts(id, company_id, event_id, name, starts_at, ends_at) VALUES (t.a(5,74), :A, t.a(4,72), 'shift 74', now() - interval '3 hours', now() - interval '1 hour');
SELECT t.status(72, 'cancelled'), t.status(72, 'tentative'), t.assign(:A, 74, 3), t.status(72, 'confirmed'), t.assign(:A, 74, 2) \g /dev/null
SELECT pg_temp.answer(74, 2, 'accepted') \g /dev/null
SELECT t.says('a finished shift turns out longer: who was never asked is asked, the other hears the new end', 72, $$UPDATE event_shifts SET ends_at = now() + interval '3 hours' WHERE id = t.a(5,74)$$, '2 times_changed+sms: times_changed 74 | 3 assigned+sms: assigned 74');
SELECT t.ok('and keeps the answer', pg_temp.crew(72) LIKE 'shift 74/2 accepted assigned, shift 74/3 pending assigned%');
SELECT t.says('a finished shift deleted: nobody', 72, $$DELETE FROM event_shifts WHERE id = t.a(5,75)$$, 'nobody');

\echo '# 10d. People who were never asked, and answers that must not count'
SELECT t.event(:A, 73, '09:00', '20:00', 30, 'tentative'), t.shift(:A, 78, 73, '08:00', '12:00'), t.shift(:A, 79, 73, '13:00', '14:00'), t.assign(:A, 78, 2) \g /dev/null
INSERT INTO event_shifts(id, company_id, event_id, name, starts_at, ends_at) VALUES (t.a(5,80), :A, t.a(4,73), 'shift 80', now() - interval '3 hours', now() - interval '2 hours');
SELECT t.assign(:A, 80, 3) \g /dev/null
UPDATE shift_assignments SET response = 'declined', responded_at = now(), responded_by = t.a(1,1) WHERE shift_id = t.a(5,78);
SELECT t.says('confirmed: a no from planning and a finished shift are not asked', 73, $$SELECT t.status(73,'confirmed')$$, 'nobody');
SELECT pg_temp.answer(78, 2, 'accepted') \g /dev/null
SELECT t.ok('someone declined during planning can still say yes', pg_temp.crew(73) LIKE 'shift 78/2 accepted assigned%');
SELECT t.says('a finished shift moved ahead: its people are asked for the first time', 73, $$UPDATE event_shifts SET starts_at = starts_at + interval '10 days', ends_at = ends_at + interval '10 days' WHERE id = t.a(5,80)$$, '3 assigned: assigned 80');
SELECT t.fails('a yes cannot be moved to another shift', $$UPDATE shift_assignments SET shift_id = t.a(5,79) WHERE shift_id = t.a(5,78)$$, '42501');
SELECT t.fails('nor to another person', $$UPDATE shift_assignments SET employee_id = t.a(1,3) WHERE shift_id = t.a(5,78)$$, '42501');
SELECT pg_temp.answer(78, 2, 'declined'), t.status(73, 'cancelled'), t.status(73, 'tentative') \g /dev/null
SELECT t.fails('after a restore, a no cannot become a yes before confirming', $$UPDATE shift_assignments SET response = 'accepted', responded_at = now() WHERE shift_id = t.a(5,78)$$, 'shift_assignments_asked_before_yes');
SELECT t.status(73, 'confirmed') \g /dev/null
SELECT pg_temp.answer(78, 2, 'accepted') \g /dev/null
SELECT t.ok('but afterwards it can', pg_temp.crew(73) LIKE 'shift 78/2 accepted assigned%');
INSERT INTO event_shifts(id, company_id, event_id, name, starts_at, ends_at) SELECT t.a(5,n), :A, t.a(4,73), 'shift ' || n, now() - interval '3 hours', now() - interval '1 hour' FROM generate_series(83,84) n;
SELECT t.assign(:A, 83, 2), t.assign(:A, 84, 2) \g /dev/null
SELECT pg_temp.answer(83, 2, 'accepted'), pg_temp.answer(84, 2, 'accepted'), t.status(73, 'cancelled'), t.status(73, 'tentative') \g /dev/null
SELECT t.ok('a restore keeps the yes to work already done', pg_temp.crew(73) LIKE '%shift 83/2 accepted assigned, shift 84/2 accepted assigned');
UPDATE event_shifts SET ends_at = now() + interval '1 hour' WHERE id = t.a(5,83);
UPDATE event_shifts SET starts_at = now() + interval '1 hour', ends_at = now() + interval '2 hours' WHERE id = t.a(5,84);
SELECT t.ok('but not once the shift is no longer over', pg_temp.crew(73) LIKE '%shift 83/2 pending -, shift 84/2 pending -');
UPDATE event_shifts SET starts_at = now() - interval '3 hours', ends_at = now() - interval '1 hour' WHERE id = t.a(5,84);
UPDATE employees SET deactivated_at = now() WHERE id = t.a(1,2);
UPDATE event_shifts SET starts_at = now() + interval '1 hour', ends_at = now() + interval '2 hours' WHERE id = t.a(5,84);
SELECT t.ok('someone deactivated since is declined, by the one who moved the shift', (SELECT response = 'declined' AND responded_by = t.a(1,1) FROM shift_assignments WHERE shift_id = t.a(5,84)));
UPDATE employees SET deactivated_at = NULL WHERE id = t.a(1,2);
UPDATE shift_assignments SET response = 'pending', responded_at = NULL, responded_by = NULL WHERE shift_id = t.a(5,84);
SELECT t.says('confirmed: asked again for them too', 73, $$SELECT t.status(73,'confirmed')$$, '2 asked_again+sms: asked_again 83, asked_again 84, asked_again 78 | 3 asked_again: asked_again 80');

\echo '# 10e. Messages that wait: only what is still true goes out'
SELECT t.event(:A, 74, '09:00', '20:00', 30, 'tentative'), t.shift(:A, 81, 74, '08:00', '12:00'), t.shift(:A, 82, 74, '13:00', '14:00'), t.assign(:A, 81, 2), t.assign(:A, 82, 2) \g /dev/null
SELECT t.save(74, $$SELECT t.status(74,'confirmed')$$) \g /dev/null
SELECT t.ok('asked, no answer yet', t.live(74) = '2 assigned: assigned 81, assigned 82');
SELECT pg_temp.answer(81, 2, 'accepted') \g /dev/null
SELECT t.ok('answered shifts drop out', t.live(74) = '2 assigned: assigned 82');
SELECT t.save(74, $$DELETE FROM event_shifts WHERE id = t.a(5,81); UPDATE event_shifts SET ends_at = ends_at + interval '1 hour' WHERE id = t.a(5,82)$$) \g /dev/null
SELECT t.ok('asked for a shift that then changed, and one deleted', t.live(74) = '2 assigned: assigned 82 | 2 cancelled: cancelled 81, times_changed 82');
SELECT t.save(74, $$SELECT t.status(74,'cancelled')$$) \g /dev/null
SELECT t.ok('event cancelled: no request or time change goes out any more', t.live(74) = '2 cancelled: cancelled 81 | 2 cancelled: cancelled 82');
SELECT t.save(74, $$SELECT t.status(74,'tentative')$$) \g /dev/null
SELECT t.ok('restored, not confirmed: "cancelled" is still what the crew must know', t.live(74) = '2 cancelled: cancelled 81 | 2 cancelled: cancelled 82');
SELECT t.save(74, $$SELECT t.status(74,'confirmed')$$) \g /dev/null
SELECT t.ok('confirmed again: "cancelled" only for the shift that is gone', t.live(74) NOT LIKE '%cancelled 82%' AND t.live(74) LIKE '%cancelled 81%' AND t.live(74) LIKE '%| 2 asked_again: asked_again 82');
SELECT t.save(74, $$DELETE FROM shift_assignments WHERE shift_id = t.a(5,82)$$) \g /dev/null
SELECT t.ok('taken off: no request, only "removed"', t.live(74) LIKE '%| 2 removed: removed 82' AND t.live(74) NOT LIKE '%asked%');
SELECT t.save(74, $$SELECT t.assign(company_id,82,2) FROM events WHERE id = t.a(4,74)$$) \g /dev/null
SELECT t.ok('back on: "removed" is dropped', t.live(74) LIKE '%| 2 assigned: assigned 82' AND t.live(74) NOT LIKE '%removed%');
UPDATE shift_assignments SET response = 'declined', responded_at = now(), responded_by = employee_id WHERE shift_id = t.a(5,82);
INSERT INTO notifications(company_id, event_id, employee_id, kind, data) VALUES (:A, t.a(4,74), t.a(1,1), 'declined', jsonb_build_object('employee_id', t.a(1,2), 'changes', jsonb_build_array(jsonb_build_object('shift_id', t.a(5,82), 'change', 'declined'))));
SELECT t.ok('the manager hears of the no', t.live(74) LIKE '1 declined: declined 82%');
SELECT pg_temp.answer(82, 2, 'accepted') \g /dev/null
SELECT t.ok('unless it has become a yes', t.live(74) NOT LIKE '%declined%');
SELECT t.event(:A, 81, '09:00', '20:00', 30, 'tentative'), t.shift(:A, 89, 81, '08:00', '12:00'), t.assign(:A, 89, 2), t.status(81, 'confirmed') \g /dev/null
SELECT t.says('a shift moved to a time already over: its people are told', 81, $$UPDATE event_shifts SET starts_at = now() - interval '5 hours', ends_at = now() - interval '1 hour' WHERE id = t.a(5,89)$$, '2 times_changed+sms: times_changed 89');
SELECT t.ok('and it does go out, or they would still come', t.live(81) = '2 times_changed: times_changed 89');
SELECT t.save(81, $$UPDATE event_shifts SET starts_at = t.at('08:00'), ends_at = t.at('12:00') WHERE id = t.a(5,89)$$) \g /dev/null
CREATE FUNCTION pg_temp.old_zone(n int) RETURNS text LANGUAGE sql AS $$ SELECT data -> 'changes' -> 0 ->> 'old_time_zone' FROM notifications WHERE event_id = t.a(4,n) ORDER BY created_at DESC LIMIT 1 $$;
SELECT t.ok('same time zone: not stored', pg_temp.old_zone(81) IS NULL);
SELECT t.save(81, $$UPDATE events SET time_zone = 'Europe/London' WHERE id = t.a(4,81); UPDATE event_shifts SET starts_at = starts_at + interval '1 hour', ends_at = ends_at + interval '1 hour' WHERE id = t.a(5,89)$$) \g /dev/null
SELECT t.ok('new time zone: the message keeps the old one, in which the old times were told', pg_temp.old_zone(81) = 'Europe/Paris'
  AND (SELECT app.live_changes(id) -> 0 ->> 'old_time_zone' = 'Europe/Paris' FROM notifications WHERE event_id = t.a(4,81) ORDER BY created_at DESC LIMIT 1));
SELECT t.ok('the health check sees how long a due message waits', app.message_delay() > '0');
UPDATE notification_deliveries SET next_attempt_at = now() - interval '6 minutes' WHERE status = 'pending' AND channel = 'push';
SELECT t.ok('and that it grows', app.message_delay() BETWEEN '6 minutes' AND '7 minutes');

\echo '# 10f. Messages that reached nobody (query 5.13)'
CREATE TEMP VIEW unreached AS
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
-- the event ended an hour ago, shift 85 (load-out) is in 8 hours, shift 86 in 99 hours
INSERT INTO events(id, company_id, name, location_name, time_zone, starts_at, ends_at, gear_out_at, gear_back_at, status)
  VALUES (t.a(4,75), :A, 'event 75', 'Field', 'UTC', now() - interval '1 day', now() - interval '1 hour', now() - interval '1 day', now() - interval '1 hour', 'confirmed');
INSERT INTO event_shifts(id, company_id, event_id, name, starts_at, ends_at) VALUES
  (t.a(5,85), :A, t.a(4,75), 'shift 85', now() + interval '8 hours',  now() + interval '10 hours'),
  (t.a(5,86), :A, t.a(4,75), 'shift 86', now() + interval '99 hours', now() + interval '101 hours');
SELECT t.assign(:A, 85, 2), t.assign(:A, 86, 2), t.assign(:A, 86, 3) \g /dev/null
CREATE FUNCTION pg_temp.note(emp int, sh int, age interval, e text, p text, s text) RETURNS void LANGUAGE plpgsql AS $$ DECLARE v uuid; BEGIN
  INSERT INTO notifications(company_id, event_id, employee_id, kind, shift_starts_at, created_at, data)
    SELECT company_id, event_id, t.a(1,emp), 'assigned', starts_at, now() - age, jsonb_build_object('changes', jsonb_build_array(jsonb_build_object('shift_id', id, 'change', 'assigned')))
      FROM event_shifts WHERE id = t.a(5,sh) RETURNING id INTO v;
  UPDATE notification_deliveries SET status = x FROM (VALUES ('email',e),('push',p),('sms',s)) c(ch,x) WHERE notification_id = v AND channel = ch;
END $$;
CREATE FUNCTION pg_temp.unreached() RETURNS bigint LANGUAGE sql AS $$ SELECT count(*) FROM unreached WHERE overdue AND event_id = t.a(4,75) $$;
SELECT pg_temp.note(2, 85, '11 minutes', 'skipped', 'skipped', 'pending') \g /dev/null
SELECT t.ok('urgent, still trying after 11 minutes: listed, although retries go on and the event itself has ended', pg_temp.unreached() = 1);
SELECT pg_temp.note(2, 85, '5 minutes', 'skipped', 'skipped', 'pending') \g /dev/null
SELECT t.ok('a newer message about the same shift, still trying after 5 minutes: wait for that one', pg_temp.unreached() = 0);
UPDATE notification_deliveries d SET status = 'sent', sent_at = now(), told_until = n.created_at, told_shifts = ARRAY[t.a(5,85)], told_place = true FROM notifications n WHERE n.id = d.notification_id AND n.event_id = t.a(4,75) AND d.channel = 'sms';
SELECT t.ok('SMS gets through: gone', pg_temp.unreached() = 0);
SELECT pg_temp.note(3, 86, '11 minutes', 'pending', 'skipped', NULL) \g /dev/null
SELECT t.ok('not urgent, still trying: not listed', pg_temp.unreached() = 0);
SELECT pg_temp.note(2, 86, '0', 'skipped', 'skipped', NULL) \g /dev/null
SELECT t.ok('asked 99 hours ahead, no email and no device: listed at once', pg_temp.unreached() = 1);
UPDATE shift_assignments SET response = 'accepted', responded_at = now(), responded_by = t.a(1,1) WHERE shift_id = t.a(5,86) AND employee_id = t.a(1,2);
SELECT t.ok('the manager called and recorded the answer: gone', pg_temp.unreached() = 0);

-- 10h. What someone still has to be told (app.untold), as "change[ shift][ (times or place they know)]"
CREATE FUNCTION pg_temp.untold(n int, emp int DEFAULT 2) RETURNS text LANGUAGE sql AS $$
  SELECT coalesce(string_agg(concat(coalesce(change, '-'), ' ' || right(shift_id::text, 2), ' (' || to_char(old_starts_at AT TIME ZONE 'UTC', 'HH24:MI') || ')', ' (' || (old_place ->> 0) || ')'), ', ' ORDER BY shift_id), 'nothing')
    FROM app.untold(t.a(1,emp), t.a(4,n)) $$;
CREATE FUNCTION pg_temp.knows(name text, n int, expected text) RETURNS text LANGUAGE sql AS $$
  SELECT t.ok(name || CASE WHEN got LIKE expected THEN '' ELSE ' (got: ' || got || ')' END, got LIKE expected) FROM pg_temp.untold(n) got $$;
-- The text of the last message got through and named these shifts.
CREATE FUNCTION pg_temp.read(n int, VARIADIC shifts int[]) RETURNS void LANGUAGE sql AS $$
  UPDATE notification_deliveries d SET status = 'sent', sent_at = now(), told_until = m.created_at, told_place = true, told_shifts = (SELECT array_agg(t.a(5,s)) FROM unnest(shifts) s)
    FROM (SELECT id, created_at FROM notifications WHERE event_id = t.a(4,n) AND employee_id = t.a(1,2) ORDER BY created_at DESC LIMIT 1) m WHERE d.notification_id = m.id AND d.channel = 'push' $$;
CREATE FUNCTION pg_temp.shift_to(n int, sh int, h text) RETURNS int LANGUAGE sql AS $$ SELECT t.save(n, format('UPDATE event_shifts SET starts_at = t.at(%L), ends_at = t.at(%L) + interval ''1 hour'' WHERE id = t.a(5,%s)', h, h, sh)) $$;
SELECT t.event(:A, 82, '09:00', '20:00', 30, 'tentative'), t.shift(:A, 90, 82, '08:00', '09:00'), t.shift(:A, 91, 82, '18:00', '19:00'), t.assign(:A, 90, 2), t.assign(:A, 91, 2), t.save(82, $$SELECT t.status(82, 'confirmed')$$) \g /dev/null
SELECT pg_temp.knows('asked, nothing got through: both questions', 82, 'assigned 90, assigned 91');
SELECT pg_temp.shift_to(82, 90, '10:00') \g /dev/null
SELECT pg_temp.knows('moved before they heard of it: still the question, no old times', 82, 'assigned 90, assigned 91');
SELECT pg_temp.read(82, 90) \g /dev/null
SELECT pg_temp.knows('a text that names one shift leaves the other', 82, 'assigned 91');
SELECT pg_temp.shift_to(82, 90, '11:00'), pg_temp.shift_to(82, 90, '12:00') \g /dev/null
SELECT pg_temp.knows('two changes missed: the times they know, not those in between', 82, 'times_changed 90 (10:00), assigned 91');
SELECT pg_temp.shift_to(82, 90, '10:00') \g /dev/null
SELECT pg_temp.knows('moved back before they heard: nothing to say', 82, '- 90 (10:00), assigned 91');
UPDATE shift_assignments SET response = 'accepted', responded_at = clock_timestamp(), responded_by = employee_id WHERE event_id = t.a(4,82);
SELECT pg_temp.knows('an answer means that they know', 82, 'nothing');
SELECT pg_temp.shift_to(82, 90, '11:00'), pg_temp.shift_to(82, 90, '10:00') \g /dev/null
SELECT pg_temp.knows('moved and moved back after a yes: they must answer again', 82, 'asked_again 90 (10:00)');
UPDATE shift_assignments SET response = 'accepted', responded_at = clock_timestamp(), responded_by = employee_id WHERE event_id = t.a(4,82);
SELECT t.save(82, $$UPDATE events SET location_name = 'Arena' WHERE id = t.a(4,82)$$), pg_temp.shift_to(82, 90, '13:00') \g /dev/null
SELECT pg_temp.knows('a new place and new times missed: both', 82, 'times_changed 90 (10:00), - 91 (18:00), location_changed (Hall)');
SELECT t.save(82, $$UPDATE events SET location_name = 'Hall' WHERE id = t.a(4,82)$$) \g /dev/null
SELECT pg_temp.knows('the old place again: only the times', 82, 'times_changed 90 (10:00), - 91 (18:00), - (Hall)');
SELECT pg_temp.shift_to(82, 90, '-800:00') \g /dev/null
SELECT pg_temp.knows('moved into the past: told, or they would come', 82, 'times_changed 90 (10:00), - 91 (18:00), - (Hall)');
SELECT t.says('then taken off: they still expect the old times, so they are told', 82, $$DELETE FROM shift_assignments WHERE shift_id = t.a(5,90)$$, '2 removed: removed 90');
SELECT t.ok('with the times they know', (SELECT (data -> 'changes' -> 0 ->> 'old_starts_at')::timestamptz = t.at('10:00') FROM notifications WHERE event_id = t.a(4,82) ORDER BY created_at DESC LIMIT 1));
SELECT pg_temp.read(82, 90) \g /dev/null
SELECT t.ok('told: no longer expected', pg_temp.untold(82) NOT LIKE '%90%');
SELECT t.event(:A, 83, '09:00', '20:00', 30, 'tentative'), t.shift(:A, 92, 83, '08:00', '09:00'), t.assign(:A, 92, 2), t.save(83, $$SELECT t.status(83, 'confirmed')$$), pg_temp.read(83, 92) \g /dev/null
SELECT pg_temp.shift_to(83, 92, '-800:00'), pg_temp.read(83, 92) \g /dev/null
SELECT t.says('they heard that it is over: taken off without a word', 83, $$DELETE FROM shift_assignments WHERE shift_id = t.a(5,92)$$, 'nobody');
SELECT t.event(:A, 84, '09:00', '20:00', 30, 'tentative'), t.shift(:A, 93, 84, '08:00', '09:00'), t.assign(:A, 93, 2), t.save(84, $$SELECT t.status(84, 'confirmed')$$) \g /dev/null
SELECT t.save(84, $$SELECT t.status(84, 'cancelled')$$) \g /dev/null
SELECT pg_temp.knows('cancelled before they heard of it: nothing to say', 84, '- 93');
-- What stays after an answer is undone, and a new place that was told to nobody
SELECT t.event(:A, 85, '09:00', '20:00', 30, 'tentative'), t.shift(:A, 94, 85, '08:00', '09:00'), t.assign(:A, 94, 2), t.save(85, $$SELECT t.status(85, 'confirmed')$$), pg_temp.read(85, 94) \g /dev/null
SELECT t.save(85, $$UPDATE events SET location_name = 'Arena' WHERE id = t.a(4,85)$$), pg_temp.shift_to(85, 94, '10:00'), pg_temp.read(85, 94) \g /dev/null
SELECT pg_temp.knows('read, with the new place', 85, 'nothing');
SELECT t.save(85, $$UPDATE events SET location_name = 'Fort' WHERE id = t.a(4,85)$$), pg_temp.shift_to(85, 94, '11:00'), pg_temp.read(85, 94) \g /dev/null
UPDATE notification_deliveries d SET told_place = false FROM notifications n WHERE n.id = d.notification_id AND n.event_id = t.a(4,85) AND d.told_until = (SELECT max(created_at) FROM notifications WHERE event_id = t.a(4,85));
SELECT pg_temp.knows('a text without the place: it is still to be told', 85, 'location_changed (Arena)');
UPDATE notification_deliveries d SET told_place = false FROM notifications n WHERE n.id = d.notification_id AND n.event_id = t.a(4,85) AND d.status = 'sent';
SELECT pg_temp.knows('no text named a place: they know the one of the time when they first heard', 85, 'location_changed (Hall)');
UPDATE notification_deliveries d SET told_place = true FROM notifications n WHERE n.id = d.notification_id AND n.event_id = t.a(4,85) AND d.status = 'sent' AND d.told_until < (SELECT max(created_at) FROM notifications WHERE event_id = t.a(4,85));
UPDATE shift_assignments SET response = 'declined', responded_at = clock_timestamp(), responded_by = employee_id WHERE shift_id = t.a(5,94);
SELECT t.save(85, $$UPDATE events SET location_name = 'Hall' WHERE id = t.a(4,85)$$) \g /dev/null
SELECT t.save(85, $$UPDATE shift_assignments SET response = 'pending', responded_at = NULL, responded_by = NULL, asked_at = clock_timestamp() WHERE shift_id = t.a(5,94)$$) \g /dev/null
SELECT t.ok('an undone answer keeps its time', (SELECT responded_at IS NULL AND answered_at IS NOT NULL FROM shift_assignments WHERE shift_id = t.a(5,94)));
SELECT pg_temp.knows('moved after their no, then asked again: the place they knew when they answered', 85, 'asked_again 94, % (Fort)');
-- The shift passes while the event is cancelled, so confirming the event again asks nobody. Then it is moved ahead.
SELECT t.event(:A, 89, '09:00', '20:00', 30, 'tentative'), t.shift(:A, 95, 89, '08:00', '09:00'), t.assign(:A, 95, 2), t.save(89, $$SELECT t.status(89, 'confirmed')$$), pg_temp.read(89, 95) \g /dev/null
SELECT t.save(89, $$SELECT t.status(89, 'cancelled')$$), pg_temp.read(89, 95), pg_temp.shift_to(89, 95, '-800:00') \g /dev/null
SELECT t.save(89, $$SELECT t.status(89, 'tentative')$$), t.save(89, $$SELECT t.status(89, 'confirmed')$$), pg_temp.shift_to(89, 95, '10:00') \g /dev/null
SELECT pg_temp.knows('they read "cancelled" and expect nothing: a question, not changed times', 89, 'asked_again 95');
-- the health check, for a message of 20 minutes ago whose next try is in half an hour
UPDATE notification_deliveries SET status = 'skipped' WHERE status = 'pending';
SELECT pg_temp.note(2, 86, '20 minutes', 'pending', 'skipped', NULL) \g /dev/null
UPDATE notification_deliveries SET next_attempt_at = now() + interval '30 minutes' WHERE status = 'pending';
CREATE FUNCTION pg_temp.delay_after(code text) RETURNS interval LANGUAGE plpgsql AS $$ BEGIN
  UPDATE notification_deliveries SET last_error = code WHERE status = 'pending'; RETURN app.message_delay(); END $$;
SELECT t.ok('account refused, provider broken or not reached: late since it was written (' || code || ')', pg_temp.delay_after(code) BETWEEN '20 minutes' AND '21 minutes')
  FROM unnest('{email_535,email_timeout,email_econnrefused,sms_401,push_403,sms_503,push_408,sms_internal}'::text[]) code;
SELECT t.ok('the provider asked to send later: not late (' || code || ')', pg_temp.delay_after(code) = '0') FROM unnest('{email_451,sms_429,push_429}'::text[]) code;
SELECT t.ok('nor is one that was not tried yet', pg_temp.delay_after(NULL) = '0');
UPDATE notification_deliveries SET status = 'skipped' WHERE status = 'pending';
SELECT t.ok('nothing waits: no delay', app.message_delay() = '0');

\echo '# 10g. Gear that has already left, limits, checks that cannot be skipped'
INSERT INTO equipment_units(id, company_id, item_id, asset_label) SELECT t.a(3,n), :A, t.a(2,2), 'OUT-' || n FROM generate_series(40,44) n;
INSERT INTO events(id, company_id, name, location_name, time_zone, starts_at, ends_at, gear_out_at, gear_back_at, status) SELECT
  t.a(4,n), :A, 'event ' || n, 'Field', 'UTC', now() + interval '20 hours', now() + interval '24 hours', now() - interval '4 hours', now() + interval '25 hours', 'confirmed' FROM generate_series(76,78) n;
SELECT t.event(:A, 79, '09:00', '12:00', 30, 'tentative') \g /dev/null
CREATE FUNCTION pg_temp.book(u int, s interval, e interval) RETURNS text LANGUAGE sql AS $$ SELECT format('INSERT INTO event_units(company_id,event_id,unit_id,own_gear_out_at,own_gear_back_at) SELECT company_id, id, %L, now() + %L, now() + %L FROM events WHERE id = t.a(4,2)', t.a(3,u), s, e) $$;
SELECT t.unit(:A, 76, 40) \g /dev/null
SELECT t.move_whole(t.a(4,76), '1 day') \g /dev/null
SELECT t.fails('event moved a day while its gear is out: that gear is not free today', pg_temp.book(40, '1 hour', '10 hours'), 'event_units_no_double_booking');
SELECT t.fails('nor until the new gear back', pg_temp.book(40, '48 hours', '50 hours'), 'event_units_no_double_booking');
-- replaced now with a spare, then the event is extended (FR-EVT-4: own times equal to the event's old ones follow)
SELECT t.unit(:A, 77, 41) \g /dev/null
INSERT INTO event_units(company_id, event_id, unit_id, own_gear_out_at, own_gear_back_at) SELECT company_id, id, t.a(3,42), now(), gear_back_at FROM events WHERE id = t.a(4,77);
UPDATE event_units b SET own_gear_back_at = e.gear_back_at + interval '1 day' FROM events e WHERE e.id = b.event_id AND b.event_id = t.a(4,77) AND b.own_gear_back_at = e.gear_back_at;
UPDATE events SET ends_at = ends_at + interval '1 day', gear_back_at = gear_back_at + interval '1 day' WHERE id = t.a(4,77);
SELECT t.fails('the spare stays booked during the extension', pg_temp.book(42, '30 hours', '40 hours'), 'event_units_no_double_booking');
-- BR-7 "Call off, gear still out", before the event has started
SELECT t.unit(:A, 78, 43), t.shift(:A, 88, 78, '17:00', '23:00', 2), t.assign(:A, 88, 2) \g /dev/null
SELECT t.says('called off with the gear out: crew told, SMS too', 78, $$DELETE FROM event_shifts WHERE event_id = t.a(4,78) AND ends_at > now();
  UPDATE events SET called_off_at = now(), starts_at = least(starts_at, now()), ends_at = now() + interval '3 hours', gear_back_at = now() + interval '3 hours' WHERE id = t.a(4,78)$$, '2 cancelled+sms: cancelled 88');
SELECT t.fails('its gear stays booked until it is back', pg_temp.book(43, '1 hour', '2 hours'), 'event_units_no_double_booking');
SELECT t.fails('it cannot start later after all', $$UPDATE events SET starts_at = starts_at + interval '1 hour' WHERE id = t.a(4,78)$$, 'events_called_off');
SELECT t.fails('nor lose the mark', $$UPDATE events SET called_off_at = NULL WHERE id = t.a(4,78)$$, 'events_called_off');
SELECT t.fails('nor get a new shift', $$SELECT t.shift('a0000000-0000-0000-0000-000000000000', 87, 78, '17:00', '23:00', 2)$$, 'events_called_off');
INSERT INTO event_shifts(id, company_id, event_id, name, starts_at, ends_at) VALUES (t.a(5,87), :A, t.a(4,78), 'shift 87', now() - interval '3 hours', now() - interval '1 hour');
SELECT t.fails('a shift already worked cannot be moved ahead', $$UPDATE event_shifts SET ends_at = now() + interval '1 hour' WHERE id = t.a(5,87)$$, 'events_called_off');
UPDATE event_shifts SET ends_at = now() - interval '2 hours' WHERE id = t.a(5,87);
SELECT t.ok('only corrected', (SELECT ends_at < now() - interval '1 hour' FROM event_shifts WHERE id = t.a(5,87)));
UPDATE events SET ends_at = now() + interval '5 hours', gear_back_at = now() + interval '5 hours' WHERE id = t.a(4,78);
UPDATE events SET ends_at = now() + interval '3 hours', gear_back_at = now() + interval '3 hours' WHERE id = t.a(4,78);
SELECT t.ok('its gear can come back later or earlier', (SELECT gear_back_at < now() + interval '4 hours' FROM events WHERE id = t.a(4,78)));
SELECT t.ok('and is free afterwards', t.save(2, pg_temp.book(43, '3 hours', '4 hours')) = 0);
SELECT t.status(78, 'cancelled') \g /dev/null
SELECT t.ok('cancelling it frees the gear at once', t.save(2, pg_temp.book(43, '1 hour', '2 hours')) = 0);
SELECT t.fails('but it cannot be restored', $$SELECT t.status(78, 'tentative')$$, 'events_called_off');
DELETE FROM event_units WHERE unit_id = t.a(3,43) AND event_id = t.a(4,2) AND own_gear_out_at < now() + interval '2 hours';
-- a line changed by someone else since the form was opened
UPDATE event_units SET own_gear_back_at = now() WHERE unit_id = t.a(3,43) AND event_id = t.a(4,2) AND own_gear_out_at IS NOT DISTINCT FROM NULL AND own_gear_back_at IS NOT DISTINCT FROM NULL;
SELECT t.ok('a stale save of own times changes nothing', (SELECT own_gear_back_at > now() FROM event_units WHERE unit_id = t.a(3,43) AND event_id = t.a(4,2)));
SELECT t.unit(:A, 79, 43, '10:00', '11:00'), t.event(:A, 80, '10:00', '11:00'), t.unit(:A, 80, 43) \g /dev/null
SELECT t.move_whole(t.a(4,79), '10 minutes') \g /dev/null
SELECT t.ok('a tentative event with a clash can be moved; the clash is a warning', t.clashes(79) = 'booked:OUT-43>event 80' AND (SELECT starts_at = t.at('09:10') FROM events WHERE name = 'event 79'));
UPDATE equipment_units SET status = 'out_of_service' WHERE asset_label IN ('OUT-43', 'OUT-44');
SELECT t.fails('unit out of service: no new line', $$SELECT t.unit('a0000000-0000-0000-0000-000000000000', 80, 44)$$, 'event_units_unit_bookable');
SELECT t.unit(:A, 80, 44, '-1000:00', '-999:00') \g /dev/null
SELECT t.fails('nor by stretching a line that is over', $$UPDATE event_units SET own_gear_out_at = NULL, own_gear_back_at = NULL WHERE unit_id = t.a(3,44)$$, 'event_units_unit_bookable');
DELETE FROM event_units WHERE event_id = t.a(4,79);
SELECT t.unit(:A, 79, 43, '20:00', '21:00'), t.unit(:A, 79, 44, '20:00', '21:00'), t.bulk(:A, 79, 99) \g /dev/null
SELECT t.ok('asked before the UPDATE (query 5.10), every problem is listed', t.clashes(79) LIKE 'not_in_service:OUT-43, not_in_service:OUT-44, too_few:XLR cable 99/%');
SELECT t.fails('the UPDATE alone names only the first', $$SELECT t.status(79, 'confirmed')$$, 'event_units_unit_bookable');
SELECT t.fails('absurd quantity refused, also on a plan', $$UPDATE event_bulk_items SET quantity = 2000000000 WHERE event_id = t.a(4,79)$$, 'event_bulk_items_quantity_check');
SELECT t.fails('absurd stock refused', $$UPDATE equipment_items SET bulk_quantity = 2000000000 WHERE name = 'XLR cable'$$, 'equipment_items_bulk_quantity_check');
SELECT t.fails('a postponed bulk check cannot be skipped by changing the company', $$DO $d$ BEGIN SET CONSTRAINTS ALL DEFERRED;
  PERFORM t.bulk('a0000000-0000-0000-0000-000000000000', 80, 99); PERFORM set_config('app.company_id', '', true); SET CONSTRAINTS ALL IMMEDIATE; END $d$; $$, '23503');
SELECT t.fails('company phone without country code refused', $$UPDATE companies SET contact_phone = '070123456'$$, 'companies_phone_international');

\echo '# 11. Invitations and logins'
INSERT INTO invitations(company_id, employee_id, email, token_hash) VALUES (:A, t.a(1,2), 'A2@example.test', 'hash1');
SELECT t.fails('second open invitation refused', $$INSERT INTO invitations(company_id,employee_id,email,token_hash) VALUES ('a0000000-0000-0000-0000-000000000000',t.a(1,2),'x','hash2')$$, 'invitations_one_open_per_employee');
SELECT set_config('app.company_id', '', false) \g /dev/null
INSERT INTO auth.users(id, name, email) VALUES ('ua2', 'Emp A2', 'a2@example.test');
SELECT t.ok('invitation readable before a company is known', (SELECT email FROM app.find_invitation('hash1')) = 'A2@example.test');
SELECT t.fails('login with another email cannot accept', $$SELECT app.accept_invitation('hash1', 'ub')$$, '28000');
SELECT t.ok('invited person accepts', app.accept_invitation('hash1', 'ua2') = :A);
SELECT t.fails('link works once', $$SELECT app.accept_invitation('hash1', 'ua2')$$, '28000');
SELECT t.ok('login finds its company, earlier assignments kept', (SELECT employee_id FROM app.companies_of_user('ua2')) = t.a(1,2));
SELECT t.ok('worker can list companies with none set', (SELECT count(*) FROM app.company_ids()) = 2);
SELECT set_config('app.company_id', :A, false) \g /dev/null
SELECT t.fails('last owner cannot be demoted', $$UPDATE employees SET role = 'manager' WHERE role = 'owner'$$, 'company_keeps_an_owner');
SELECT t.fails('last owner cannot be deactivated', $$UPDATE employees SET deactivated_at = now() WHERE role = 'owner'$$, 'company_keeps_an_owner');
SELECT t.fails('last owner''s login cannot be deleted', $$DELETE FROM auth.users WHERE id = 'ua'$$, 'company_keeps_an_owner');
-- unused links die for good, and a half-finished accept can be told apart from a taken address
INSERT INTO employees(company_id, id, full_name, email) VALUES (:A, t.a(1,90), 'Emp 90', 'e90@example.test');
INSERT INTO invitations(company_id, employee_id, email, token_hash) VALUES (:A, t.a(1,90), 'E90@example.test', 'h90');
SELECT t.ok('invitation: no login yet', (SELECT login_id IS NULL AND NOT login_is_linked FROM app.find_invitation('h90')));
INSERT INTO auth.users(id, name, email) VALUES ('u90', 'Emp 90', 'e90@example.test');
SELECT t.ok('invitation: login left over from a failed accept', (SELECT login_id = 'u90' AND NOT login_is_linked FROM app.find_invitation('h90')));
UPDATE employees SET deactivated_at = now() WHERE id = t.a(1,90);
UPDATE employees SET deactivated_at = NULL WHERE id = t.a(1,90);
SELECT t.ok('reactivating does not revive an old link', NOT EXISTS (SELECT FROM app.find_invitation('h90')));
INSERT INTO invitations(company_id, employee_id, email, token_hash) VALUES (:A, t.a(1,90), 'e90@example.test', 'h91');
UPDATE employees SET email = 'new90@example.test' WHERE id = t.a(1,90);
SELECT t.ok('changing the email cancels an unused link', NOT EXISTS (SELECT FROM app.find_invitation('h91')));
INSERT INTO invitations(company_id, employee_id, email, token_hash) VALUES (:A, t.a(1,90), 'new90@example.test', 'h93');
UPDATE employees SET role = 'employee', full_name = 'Emp Ninety' WHERE id = t.a(1,90);
SELECT t.ok('saving the person with the same role keeps it', EXISTS (SELECT FROM app.find_invitation('h93')));
UPDATE employees SET role = 'manager' WHERE id = t.a(1,90);
SELECT t.ok('a new role cancels it: whoever made the link may not have been allowed to give that role', NOT EXISTS (SELECT FROM app.find_invitation('h93')));
INSERT INTO invitations(company_id, employee_id, email, token_hash) VALUES (:A, t.a(1,90), 'a2@example.test', 'h92');
SELECT t.ok('invitation: address already in use', (SELECT login_is_linked FROM app.find_invitation('h92')));

-- the daily clean-up of the login tables, which have no company
SELECT set_config('app.company_id', '', false) \g /dev/null
INSERT INTO auth.sessions(id, user_id, token, expires_at, updated_at) VALUES ('s1', 'ua', 't1', now() - interval '1 day', now()), ('s2', 'ua', 't2', now() + interval '1 day', now());
INSERT INTO auth.verifications(id, identifier, value, expires_at) VALUES ('v1', 'x', 'x', now() - interval '1 day'), ('v2', 'y', 'y', now() + interval '1 day');
INSERT INTO auth.login_attempts(email, window_started_at) VALUES ('old@example.test', now() - interval '1 hour'), ('new@example.test', now());
DELETE FROM auth.sessions WHERE expires_at < now();
DELETE FROM auth.verifications WHERE expires_at < now();
DELETE FROM auth.login_attempts WHERE window_started_at < now() - interval '15 minutes';
SELECT t.ok('the app can delete old sessions, links and attempts, for all companies at once', (SELECT array_agg(id) FROM auth.sessions) = '{s2}'
  AND (SELECT array_agg(id) FROM auth.verifications) = '{v2}' AND (SELECT array_agg(email) FROM auth.login_attempts) = '{new@example.test}');
SELECT set_config('app.company_id', :A, false) \g /dev/null

\echo '# 12. Data quality, audit, isolation level'
SELECT t.fails('end before start refused', $$UPDATE events SET ends_at = starts_at - interval '1 minute'$$, 'events_times_in_order');
SELECT t.fails('gear back before gear out refused, by name', $$UPDATE events SET gear_back_at = gear_out_at - interval '1 minute'$$, 'events_times_in_order');
SELECT t.fails('unknown time zone refused', $$UPDATE events SET time_zone = 'Mars/Base'$$, 'events_time_zone_check');
SELECT t.fails('offset posing as a time zone refused', $$UPDATE events SET time_zone = 'UTC+3'$$, 'events_time_zone_check');
SELECT t.ok('every "Area/City" name PostgreSQL knows is accepted', (SELECT bool_and(app.is_time_zone(name)) AND count(*) > 400
  FROM pg_timezone_names WHERE name LIKE '%/%' AND name !~ '^(Etc|posix|right)/'));
SELECT t.event(:A, 6, '22:00', '26:00') \g /dev/null
SELECT t.ok('event past midnight', (SELECT ends_at - starts_at = interval '4 hours' FROM events WHERE name = 'event 6'));
UPDATE events SET notes = 'x' WHERE name = 'event 6' AND version = 1;
UPDATE events SET notes = 'stale' WHERE name = 'event 6' AND version = 1;
SELECT t.ok('stale form does not overwrite', (SELECT notes = 'x' AND version = 2 FROM events WHERE name = 'event 6'));
SELECT t.ok('audit records actor, old and new value', EXISTS (SELECT FROM audit_log WHERE table_name = 'events' AND action = 'update'
   AND actor_user_id = 'ua' AND changes -> 'status' = '["tentative", "confirmed"]'));
SELECT t.ok('an event''s history includes its shifts, answers and gear times', (SELECT count(DISTINCT table_name) FROM audit_log WHERE subject_id = t.a(4,20)
   AND table_name IN ('event_shifts','event_units','event_bulk_items')) = 3 AND EXISTS (SELECT FROM audit_log WHERE table_name = 'shift_assignments' AND subject_id = t.a(4,40) AND changes ? 'response'));
SELECT t.ok('audit holds no names, emails or phones', NOT EXISTS (SELECT FROM audit_log WHERE table_name = 'employees' AND changes ?| '{full_name,email,phone,notes}'));
BEGIN ISOLATION LEVEL REPEATABLE READ;
SELECT t.fails('booking in REPEATABLE READ refused', $$SELECT t.bulk('a0000000-0000-0000-0000-000000000000', 6, 1)$$, '0A000');
COMMIT;
INSERT INTO saved_requests(company_id, user_id, key) VALUES (:A, 'ua', t.a(9,1)), (:A, 'ub', t.a(9,1));
SELECT t.fails('the same press of the same person is refused', $$INSERT INTO saved_requests(company_id, user_id, key) VALUES ('a0000000-0000-0000-0000-000000000000', 'ua', t.a(9,1))$$, 'saved_requests_pkey');
SELECT t.ok('no table with company_id lacks row-level security', NOT EXISTS (SELECT FROM pg_class c JOIN pg_attribute a ON a.attrelid=c.oid
  WHERE c.relnamespace='public'::regnamespace AND c.relkind='r' AND a.attname='company_id' AND NOT c.relrowsecurity));
SELECT t.ok('no foreign key between business tables omits company_id', NOT EXISTS (SELECT FROM pg_constraint k WHERE contype='f' AND connamespace='public'::regnamespace
  AND confrelid NOT IN ('companies'::regclass,'auth.users'::regclass) AND NOT EXISTS (SELECT FROM pg_attribute a WHERE a.attrelid=k.conrelid AND a.attnum=k.conkey[1] AND a.attname='company_id')));
\echo '# 13. Teams and Google calendars'
INSERT INTO employees(id, company_id, full_name, role, user_id) VALUES (t.a(1,80), :A, 'Team Manager', 'manager', NULL), (t.a(1,81), :A, 'Team Leader', 'employee', NULL);
INSERT INTO teams(id, company_id, name) VALUES (t.a(6,1), :A, 'Sound crew'), (t.a(6,2), :A, 'Drivers');
SELECT t.fails('two teams with one name refused, also in capitals', $$INSERT INTO teams(company_id, name) VALUES ('a0000000-0000-0000-0000-000000000000', 'SOUND crew')$$, 'teams_name_key');
SELECT t.fails('a team needs a name', $$INSERT INTO teams(company_id, name) VALUES ('a0000000-0000-0000-0000-000000000000', ' ')$$, 'teams_name_check');
INSERT INTO team_members(company_id, team_id, employee_id, is_leader) VALUES (:A, t.a(6,1), t.a(1,81), true), (:A, t.a(6,2), t.a(1,81), false), (:A, t.a(6,2), t.a(1,80), false);
SELECT t.fails('nobody is in a team twice', $$INSERT INTO team_members(company_id, team_id, employee_id) VALUES ('a0000000-0000-0000-0000-000000000000', t.a(6,1), t.a(1,81))$$, 'team_members_pkey');
SELECT t.fails('only managers can be limited to teams', $$UPDATE employees SET sees_only_teams = true WHERE id = t.a(1,81)$$, 'employees_only_managers_are_limited');
UPDATE employees SET sees_only_teams = true WHERE id = t.a(1,80);
SELECT t.fails('a limited manager cannot become an owner with the limit on', $$UPDATE employees SET role = 'owner' WHERE id = t.a(1,80)$$, 'employees_only_managers_are_limited');
UPDATE employees SET user_id = 'u90' WHERE id = t.a(1,80);
SELECT t.ok('login: a limited manager comes with their teams, and leads none', (SELECT only_teams = ARRAY[t.a(6,2)] AND leads = '{}' FROM app.companies_of_user('u90')));
UPDATE team_members SET is_leader = true WHERE employee_id = t.a(1,80);
UPDATE employees SET sees_only_teams = false WHERE id = t.a(1,80);
SELECT t.ok('login: without the limit there is no list', (SELECT only_teams IS NULL AND leads = ARRAY[t.a(6,2)] FROM app.companies_of_user('u90')));
UPDATE employees SET sees_only_teams = true WHERE id = t.a(1,80);
DELETE FROM team_members WHERE employee_id = t.a(1,80);
SELECT t.ok('a limited manager without a team sees nothing, not everything', (SELECT only_teams = '{}' FROM app.companies_of_user('u90')));
INSERT INTO employees(id, company_id, full_name, email) VALUES (t.a(1,83), :A, 'New Leader', 'e83@example.test');
INSERT INTO invitations(company_id, employee_id, email, token_hash) VALUES (:A, t.a(1,83), 'e83@example.test', 'h83');
INSERT INTO team_members(company_id, team_id, employee_id) VALUES (:A, t.a(6,1), t.a(1,83));
SELECT t.ok('joining a team keeps an unused link', EXISTS (SELECT FROM app.find_invitation('h83')));
UPDATE team_members SET is_leader = true WHERE employee_id = t.a(1,83);
SELECT t.ok('becoming a leader cancels it', NOT EXISTS (SELECT FROM app.find_invitation('h83')));
INSERT INTO invitations(company_id, employee_id, email, token_hash) VALUES (:A, t.a(1,83), 'e83@example.test', 'h84');
DELETE FROM team_members WHERE employee_id = t.a(1,83);
INSERT INTO team_members(company_id, team_id, employee_id, is_leader) VALUES (:A, t.a(6,1), t.a(1,83), true);
SELECT t.ok('joining as a leader cancels it too', NOT EXISTS (SELECT FROM app.find_invitation('h84')));
DELETE FROM team_members WHERE employee_id = t.a(1,83);
INSERT INTO auth.accounts(id, user_id, provider_id, account_id) VALUES ('ac1', 'u90', 'credential', 'u90');
SELECT t.ok('a password is no Google account', (SELECT google_known_at IS NULL FROM auth.users WHERE id = 'u90'));
INSERT INTO auth.accounts(id, user_id, provider_id, account_id) VALUES ('ac2', 'u90', 'google', '123');
DELETE FROM auth.accounts WHERE id = 'ac2';
SELECT t.ok('a login remembers its first Google account, also once it is disconnected', (SELECT google_known_at IS NOT NULL FROM auth.users WHERE id = 'u90'));
INSERT INTO event_teams(company_id, event_id, team_id) VALUES (:A, t.a(4,1), t.a(6,1)), (:A, t.a(4,1), t.a(6,2));
SELECT t.ok('teams of an event are part of its history, members of the person''s', EXISTS (SELECT FROM audit_log WHERE table_name = 'event_teams' AND subject_id = t.a(4,1))
  AND EXISTS (SELECT FROM audit_log WHERE table_name = 'team_members' AND subject_id = t.a(1,81)));
DELETE FROM teams WHERE id = t.a(6,2);
SELECT t.ok('deleting a team removes it from people and events, and keeps both', (SELECT count(*) FROM event_teams) = 1 AND (SELECT count(*) FROM team_members) = 1
  AND EXISTS (SELECT FROM employees WHERE id = t.a(1,81)) AND EXISTS (SELECT FROM events WHERE id = t.a(4,1)));
SELECT set_config('app.company_id', :B, false) \g /dev/null
SELECT t.ok('B sees none of A''s teams', NOT EXISTS (SELECT FROM teams) AND NOT EXISTS (SELECT FROM team_members) AND NOT EXISTS (SELECT FROM event_teams));
SELECT t.fails('B cannot put its person in A''s team', $$INSERT INTO team_members(company_id, team_id, employee_id) VALUES ('b0000000-0000-0000-0000-000000000000', t.a(6,1), 'b0000000-0000-0000-0001-000000000001')$$, '23503');
SELECT t.fails('B cannot put A''s team on its event', $$INSERT INTO event_teams(company_id, event_id, team_id) VALUES ('b0000000-0000-0000-0000-000000000000', 'b0000000-0000-0000-0004-000000000001', t.a(6,1))$$, '23503');
SELECT set_config('app.company_id', :A, false) \g /dev/null

-- calendars
SELECT t.event(:A, 181, '09:00', '17:00', 60, 'tentative'), t.shift(:A, 181, 181, '08:00', '12:00', 60), t.shift(:A, 182, 181, '12:00', '17:00', 60), t.assign(:A, 181, 81), t.assign(:A, 182, 81) \g /dev/null
INSERT INTO calendar_connections(id, company_id, employee_id, kind, google_sub, google_email, refresh_token) VALUES
  (t.a(7,1), :A, t.a(1,81), 'personal', 'g1', 'x@example.test', 'enc'), (t.a(7,2), :A, t.a(1,1), 'company', 'g2', 'y@example.test', 'enc');
SELECT t.fails('one calendar per person', $$INSERT INTO calendar_connections(company_id, employee_id, kind, google_sub, google_email, refresh_token) VALUES ('a0000000-0000-0000-0000-000000000000', t.a(1,81), 'personal', 'g', 'e', 'r')$$, 'calendar_connections_one_per_person');
SELECT t.fails('one company calendar', $$INSERT INTO calendar_connections(company_id, employee_id, kind, google_sub, google_email, refresh_token) VALUES ('a0000000-0000-0000-0000-000000000000', t.a(1,2), 'company', 'g', 'e', 'r')$$, 'calendar_connections_one_per_company');
SELECT t.ok('a tentative event is in no calendar', NOT EXISTS (SELECT FROM app.calendar_changes(t.a(7,1))) AND NOT EXISTS (SELECT FROM app.calendar_changes(t.a(7,2)) WHERE subject_id = t.a(4,181)));
SELECT t.save(181, $$UPDATE events SET status = 'confirmed' WHERE id = t.a(4,181)$$) \g /dev/null
SELECT t.ok('confirmed: both shifts are new, not answered yet', (SELECT count(*) = 2 AND bool_and(is_new AND content ->> 'answered' = 'false') FROM app.calendar_changes(t.a(7,1))));
SELECT t.ok('confirmed: the event is new in the company calendar, without names of people', (SELECT content ->> 'event' = 'event 181' AND NOT content ? 'duty' FROM app.calendar_changes(t.a(7,2)) WHERE subject_id = t.a(4,181)));
INSERT INTO calendar_entries(company_id, connection_id, subject_id, content_hash, ends_at) SELECT :A, t.a(7,1), subject_id, content_hash, ends_at FROM app.calendar_changes(t.a(7,1));
SELECT t.ok('once sent, there is nothing to do', NOT EXISTS (SELECT FROM app.calendar_changes(t.a(7,1))));
UPDATE shift_assignments SET response = 'accepted', responded_at = now() WHERE shift_id = t.a(5,181);
SELECT t.ok('an answer changes one entry', (SELECT array_agg(subject_id) = ARRAY[t.a(5,181)] AND bool_and(NOT is_new AND content ->> 'answered' = 'true') FROM app.calendar_changes(t.a(7,1))));
UPDATE shift_assignments SET response = 'declined', responded_at = now() WHERE shift_id = t.a(5,181);
UPDATE calendar_entries SET content_hash = '?' || content_hash WHERE subject_id = t.a(5,182);
SELECT t.ok('begun and not known to be done: it counts as a change until it is', (SELECT bool_or(subject_id = t.a(5,182) AND NOT is_new) FROM app.calendar_changes(t.a(7,1))));
UPDATE calendar_entries SET content_hash = substr(content_hash, 2) WHERE subject_id = t.a(5,182);
SELECT t.ok('declined: it is taken out', (SELECT content IS NULL FROM app.calendar_changes(t.a(7,1)) WHERE subject_id = t.a(5,181)));
UPDATE calendar_entries SET ends_at = now() - interval '1 day' WHERE subject_id = t.a(5,181);
SELECT t.ok('what is over stays as it is', NOT EXISTS (SELECT FROM app.calendar_changes(t.a(7,1)) WHERE subject_id = t.a(5,181)));
SELECT t.save(181, $$UPDATE events SET status = 'cancelled' WHERE id = t.a(4,181)$$) \g /dev/null
SELECT t.ok('cancelled: the rest is taken out', (SELECT array_agg(subject_id) = ARRAY[t.a(5,182)] AND bool_and(content IS NULL) FROM app.calendar_changes(t.a(7,1))));
UPDATE employees SET deactivated_at = now() WHERE id = t.a(1,81);
SELECT t.ok('deactivating someone ends their calendar', (SELECT ended_at IS NOT NULL FROM calendar_connections WHERE id = t.a(7,1)));
SELECT t.ok('and everything still ahead is taken out', (SELECT count(*) = 1 AND bool_and(content IS NULL) FROM app.calendar_changes(t.a(7,1))));
BEGIN;
INSERT INTO auth.users(id, name, email) VALUES ('u82', 'Second Owner', 'o82@example.test');
INSERT INTO employees(company_id, full_name, role, user_id) VALUES (:A, 'Second Owner', 'owner', 'u82');
UPDATE employees SET full_name = 'Owner Again' WHERE id = t.a(1,1);
SELECT t.ok('the company calendar stays while its owner is one', (SELECT ended_at IS NULL FROM calendar_connections WHERE id = t.a(7,2)));
UPDATE employees SET role = 'manager' WHERE id = t.a(1,1);
SELECT t.ok('an owner who becomes a manager takes the company calendar along', (SELECT ended_at IS NOT NULL FROM calendar_connections WHERE id = t.a(7,2)));
ROLLBACK;
SELECT set_config('app.company_id', :B, false) \g /dev/null
SELECT t.ok('B sees none of A''s calendars, also not through the function', NOT EXISTS (SELECT FROM calendar_connections) AND NOT EXISTS (SELECT FROM app.calendar_changes(t.a(7,2))));
SELECT set_config('app.company_id', :A, false) \g /dev/null
\echo 'END OF RULES'
