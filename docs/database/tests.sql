-- Rule tests in one session. Run by run-tests.sh, connected as an ordinary (non-owner) login.
\set QUIET on
\pset tuples_only on
\pset format unaligned
\set ON_ERROR_STOP on
-- Fixed ids: company A = a0.., company B = b0.. (rows created by the owner in run-tests.sh)
\set A '\'a0000000-0000-0000-0000-000000000000\''
\set B '\'b0000000-0000-0000-0000-000000000000\''

SELECT '# connected as ' || current_user || ', superuser=' || rolsuper || ', bypassrls=' || rolbypassrls
  FROM pg_roles WHERE rolname = current_user;

\echo '# 1. Tenant isolation'
SELECT t.ok('no company set: nothing visible', (SELECT count(*) FROM employees) = 0 AND (SELECT count(*) FROM companies) = 0);
SELECT t.fails('no company set: cannot insert', $$INSERT INTO equipment_categories(company_id,name) VALUES ('a0000000-0000-0000-0000-000000000000','x')$$, '42501');

SELECT set_config('app.company_id', :A, false), set_config('app.user_id', 'ua', false) \g /dev/null
INSERT INTO equipment_items(id, company_id, item_group, name, tracking, bulk_quantity) VALUES
  ('a0000000-0000-0000-0002-000000000001', :A, 'miscellaneous', 'XLR cable', 'bulk', 10),
  ('a0000000-0000-0000-0002-000000000002', :A, 'musical', 'Stratocaster', 'individual', NULL);
INSERT INTO equipment_units(id, company_id, item_id, asset_label) VALUES
  ('a0000000-0000-0000-0003-000000000001', :A, 'a0000000-0000-0000-0002-000000000002', 'GTR-1'),
  ('a0000000-0000-0000-0003-000000000002', :A, 'a0000000-0000-0000-0002-000000000002', 'GTR-2');
INSERT INTO employees(id, company_id, full_name, email) VALUES
  ('a0000000-0000-0000-0001-000000000002', :A, 'Emp A2', 'a2@example.test');
SELECT t.event(:A, 1, '09:00', '12:00'), t.event(:A, 2, '13:00', '16:00'), t.event(:A, 3, '09:00', '16:00') \g /dev/null

SELECT set_config('app.company_id', :B, false) \g /dev/null
INSERT INTO equipment_items(id, company_id, item_group, name, tracking, bulk_quantity) VALUES
  ('b0000000-0000-0000-0002-000000000001', :B, 'miscellaneous', 'B cable', 'bulk', 5);
SELECT t.event(:B, 1, '09:00', '12:00') \g /dev/null

SELECT t.ok('B sees only its own rows', (SELECT count(*) FROM events) = 1 AND (SELECT count(*) FROM equipment_units) = 0
   AND (SELECT array_agg(name) FROM companies) = '{Company B}');
SELECT t.ok('B cannot read A''s item by id', NOT EXISTS (SELECT FROM equipment_items WHERE id = 'a0000000-0000-0000-0002-000000000001'));
UPDATE equipment_items SET name = 'hacked' WHERE id = 'a0000000-0000-0000-0002-000000000001';
DELETE FROM equipment_units WHERE id = 'a0000000-0000-0000-0003-000000000002';
SELECT t.fails('B cannot insert rows for A', $$INSERT INTO equipment_categories(company_id,name) VALUES ('a0000000-0000-0000-0000-000000000000','x')$$, '42501');
SELECT t.fails('B cannot move its row to A', $$UPDATE events SET company_id = 'a0000000-0000-0000-0000-000000000000'$$, '42501');
SELECT t.fails('B cannot book A''s unit', $$INSERT INTO event_units(company_id,event_id,unit_id) VALUES ('b0000000-0000-0000-0000-000000000000','b0000000-0000-0000-0004-000000000001','a0000000-0000-0000-0003-000000000001')$$, '23503');
SELECT t.fails('B cannot book A''s bulk item', $$INSERT INTO event_bulk_items(company_id,event_id,item_id,quantity) VALUES ('b0000000-0000-0000-0000-000000000000','b0000000-0000-0000-0004-000000000001','a0000000-0000-0000-0002-000000000001',1)$$, '23503');
SELECT t.fails('B cannot assign A''s employee', $$INSERT INTO event_assignments(company_id,event_id,employee_id) VALUES ('b0000000-0000-0000-0000-000000000000','b0000000-0000-0000-0004-000000000001','a0000000-0000-0000-0001-000000000002')$$, '23503');
SELECT t.ok('B sees none of A''s audit rows', (SELECT count(*) FROM audit_log WHERE company_id <> :B) = 0 AND (SELECT count(*) FROM audit_log) > 0);
SELECT t.fails('app role cannot write the audit log', $$DELETE FROM audit_log$$, '42501');
SELECT t.fails('app role cannot create companies', $$INSERT INTO companies(name) VALUES ('C')$$, '42501');
CREATE TEMP TABLE forged(id uuid, company_id uuid);
SELECT t.fails('app role cannot forge audit rows with its own trigger', $$CREATE TRIGGER f AFTER INSERT ON forged FOR EACH ROW EXECUTE FUNCTION app.write_audit('x')$$, '42501');

SELECT set_config('app.company_id', :A, false) \g /dev/null
SELECT t.ok('A''s rows survived B''s update and delete',
  (SELECT name FROM equipment_items WHERE id = 'a0000000-0000-0000-0002-000000000001') = 'XLR cable'
  AND (SELECT count(*) FROM equipment_units) = 2);

\echo '# 2. Bulk: peak, not sum (stock 10; event1 09-12, event2 13-16, event3 09-16)'
SELECT t.bulk(:A, 1, 6), t.bulk(:A, 2, 6) \g /dev/null
SELECT t.ok('booked peak for 09-16 is 6, not 12',
  app.bulk_peak('a0000000-0000-0000-0002-000000000001', (SELECT reservation FROM events WHERE name = 'event 3')) = 6);
SELECT t.fails('event 3 cannot take 5', $$SELECT t.bulk('a0000000-0000-0000-0000-000000000000', 3, 5)$$, 'bulk_stock_not_exceeded');
SELECT t.bulk(:A, 3, 4) \g /dev/null
SELECT t.ok('event 3 can take 4', app.bulk_peak('a0000000-0000-0000-0002-000000000001', tstzrange(now(), NULL)) = 10);
SELECT t.fails('raising a line above stock refused', $$UPDATE event_bulk_items SET quantity = 7 WHERE event_id = 'a0000000-0000-0000-0004-000000000001'$$, 'bulk_stock_not_exceeded');
SELECT t.fails('stock below booked peak refused', $$UPDATE equipment_items SET bulk_quantity = 9 WHERE name = 'XLR cable'$$, 'bulk_stock_not_exceeded');
UPDATE equipment_items SET bulk_quantity = 11 WHERE name = 'XLR cable';
UPDATE equipment_items SET bulk_quantity = 10 WHERE name = 'XLR cable';
SELECT t.ok('stock down to exactly the peak accepted', (SELECT bulk_quantity FROM equipment_items WHERE name = 'XLR cable') = 10);
SELECT t.fails('archiving a booked bulk item refused', $$UPDATE equipment_items SET archived_at = now() WHERE name = 'XLR cable'$$, 'bulk_stock_not_exceeded');

\echo '# 3. Units: no double booking, back-to-back allowed'
SELECT t.unit(:A, 1, 1), t.unit(:A, 2, 1) \g /dev/null
SELECT t.ok('same unit on two events that do not overlap', (SELECT count(*) FROM event_units) = 2);
SELECT t.fails('same unit on an overlapping event refused', $$SELECT t.unit('a0000000-0000-0000-0000-000000000000', 3, 1)$$, 'event_units_no_double_booking');
SELECT t.event(:A, 4, '16:00', '18:00'), t.unit(:A, 4, 1) \g /dev/null
SELECT t.ok('gear back 16:00, out again 16:00 accepted', (SELECT count(*) FROM event_units) = 3);

\echo '# 3b. Queries documented in database-schema.md'
SELECT t.ok('5.3 names the event that holds the clashing unit', (SELECT string_agg(u.asset_label || ' on ' || o.name, ',')
  FROM event_units mine
  JOIN event_units b ON b.unit_id = mine.unit_id AND b.event_id <> mine.event_id AND b.is_active AND b.reservation && tstzrange(t.at('11:00'), t.at('14:00'))
  JOIN events o ON o.id = b.event_id JOIN equipment_units u ON u.id = mine.unit_id
  WHERE mine.event_id = 'a0000000-0000-0000-0004-000000000002') = 'GTR-1 on event 1');
SELECT t.ok('5.3 lists the bulk line that no longer fits (needs 6, 0 free)', (SELECT array_agg(ARRAY[l.quantity,
    i.bulk_quantity - app.bulk_peak(i.id, tstzrange(t.at('11:00'), t.at('14:00')), l.event_id)])
  FROM event_bulk_items l JOIN equipment_items i ON i.id = l.item_id
  WHERE l.event_id = 'a0000000-0000-0000-0004-000000000002'
    AND l.quantity > i.bulk_quantity - app.bulk_peak(i.id, tstzrange(t.at('11:00'), t.at('14:00')), l.event_id)) = '{{6,0}}');
BEGIN;
SELECT app.lock_gear() \g /dev/null
INSERT INTO event_units (company_id, event_id, unit_id)
SELECT e.company_id, e.id, u.id FROM events e JOIN equipment_units u ON u.item_id = 'a0000000-0000-0000-0002-000000000002'
WHERE e.id = 'a0000000-0000-0000-0004-000000000003' AND u.status = 'in_service'
  AND NOT EXISTS (SELECT FROM event_units b WHERE b.unit_id = u.id AND (b.event_id = e.id OR b.is_active AND b.reservation && e.reservation))
ORDER BY u.asset_label LIMIT 2;
SELECT t.ok('5.4 "add any 2" picks only the one free unit', (SELECT array_agg(asset_label) FROM event_equipment
  WHERE event_id = 'a0000000-0000-0000-0004-000000000003' AND unit_id IS NOT NULL) = '{GTR-2}');
ROLLBACK;

\echo '# 4. Bookings follow the event'
SELECT t.fails('reschedule onto a booked unit refused', $$SELECT t.move(4, '15:00', '18:00')$$, 'event_units_no_double_booking');
SELECT t.move(4, '18:00', '20:00') \g /dev/null
SELECT t.ok('unit booking moved with the event', (SELECT b.reservation = e.reservation AND lower(b.reservation) = t.at('18:00')
   FROM event_units b JOIN events e ON e.id = b.event_id WHERE e.name = 'event 4'));
SELECT t.move(4, '17:00', '20:00') \g /dev/null
SELECT t.ok('moving to overlap the event''s own old window works', (SELECT lower(reservation) = t.at('17:00') FROM event_units WHERE event_id = 'a0000000-0000-0000-0004-000000000004'));
DELETE FROM event_units WHERE event_id = 'a0000000-0000-0000-0004-000000000002';
SELECT t.fails('reschedule that breaks a bulk peak refused', $$SELECT t.move(2, '11:00', '14:00')$$, 'bulk_stock_not_exceeded');
SELECT t.ok('after refusal the event and its lines are unchanged', (SELECT lower(e.reservation) = t.at('13:00') AND b.reservation = e.reservation
   FROM events e JOIN event_bulk_items b ON b.event_id = e.id WHERE e.name = 'event 2'));
UPDATE events SET status = 'cancelled' WHERE name = 'event 1';
SELECT t.ok('cancel frees bulk and unit but keeps the lines', (SELECT count(*) FROM event_equipment WHERE event_id = 'a0000000-0000-0000-0004-000000000001') = 2
   AND app.bulk_peak('a0000000-0000-0000-0002-000000000001', tstzrange(t.at('09:00'), t.at('12:00'))) = 4);
SELECT t.unit(:A, 3, 1) \g /dev/null
SELECT t.fails('restore refused while the unit is taken', $$UPDATE events SET status = 'scheduled' WHERE name = 'event 1'$$, 'event_units_no_double_booking');
DELETE FROM event_units WHERE event_id = 'a0000000-0000-0000-0004-000000000003';
UPDATE equipment_units SET status = 'out_of_service' WHERE asset_label = 'GTR-1';
SELECT t.fails('restore refused while the unit is out of service', $$UPDATE events SET status = 'scheduled' WHERE name = 'event 1'$$, 'event_units_unit_bookable');
UPDATE equipment_units SET status = 'in_service' WHERE asset_label = 'GTR-1';
UPDATE events SET status = 'scheduled' WHERE name = 'event 1';
SELECT t.ok('restore works once everything fits', (SELECT bool_and(is_active) FROM event_units));
SELECT t.fails('app role cannot edit a copied window', $$UPDATE event_units SET is_active = false$$, '42501');
SELECT t.fails('app role cannot delete events', $$DELETE FROM events$$, '42501');
INSERT INTO event_units(company_id, event_id, unit_id, reservation, is_active)
  VALUES (:A, 'a0000000-0000-0000-0004-000000000003', 'a0000000-0000-0000-0003-000000000002', 'empty', false);
SELECT t.ok('a forged window on insert is overwritten', (SELECT is_active AND NOT isempty(reservation) FROM event_units WHERE unit_id = 'a0000000-0000-0000-0003-000000000002'));

\echo '# 5. Unit status, archiving, tracking method'
UPDATE equipment_units SET status = 'out_of_service' WHERE asset_label = 'GTR-2';
SELECT t.ok('out of service allowed while booked, and flagged', (SELECT needs_replacement FROM event_equipment WHERE asset_label = 'GTR-2'));
SELECT t.move(3, '09:00', '17:00') \g /dev/null
SELECT t.ok('out-of-service unit does not block a reschedule', (SELECT upper(reservation) = t.at('17:00') FROM events WHERE name = 'event 3'));
SELECT t.fails('out-of-service unit cannot be newly booked', $$SELECT t.unit('a0000000-0000-0000-0000-000000000000', 4, 2)$$, 'event_units_unit_bookable');
SELECT t.fails('retiring a booked unit refused', $$UPDATE equipment_units SET status = 'retired' WHERE asset_label = 'GTR-2'$$, 'equipment_still_booked');
SELECT t.fails('archiving an item with booked units refused', $$UPDATE equipment_items SET archived_at = now() WHERE name = 'Stratocaster'$$, 'equipment_still_booked');
SELECT t.fails('units under a bulk item refused', $$INSERT INTO equipment_units(company_id,item_id,asset_label) VALUES ('a0000000-0000-0000-0000-000000000000','a0000000-0000-0000-0002-000000000001','X')$$, '23503');
SELECT t.fails('quantity of an individual item refused', $$INSERT INTO event_bulk_items(company_id,event_id,item_id,quantity) VALUES ('a0000000-0000-0000-0000-000000000000','a0000000-0000-0000-0004-000000000001','a0000000-0000-0000-0002-000000000002',1)$$, '23503');
SELECT t.fails('switching tracking with units refused', $$UPDATE equipment_items SET tracking = 'bulk', bulk_quantity = 2 WHERE name = 'Stratocaster'$$, '23503');
SELECT t.fails('switching tracking with bookings refused', $$UPDATE equipment_items SET tracking = 'individual', bulk_quantity = NULL WHERE name = 'XLR cable'$$, '23503');
SELECT t.fails('deleting a booked unit refused', $$DELETE FROM equipment_units WHERE asset_label = 'GTR-2'$$, '23503');

\echo '# 6. Past bookings are not re-judged'
SELECT t.event(:A, 5, '09:00', '12:00', -30) \g /dev/null
SELECT t.bulk(:A, 5, 10) \g /dev/null
DELETE FROM event_bulk_items WHERE event_id <> 'a0000000-0000-0000-0004-000000000005';
UPDATE equipment_items SET bulk_quantity = 3 WHERE name = 'XLR cable';
SELECT t.ok('stock may drop below a past peak', (SELECT bulk_quantity FROM equipment_items WHERE name = 'XLR cable') = 3);
UPDATE event_bulk_items SET quantity = 9;
SELECT t.fails('moving that event to the future is judged', $$SELECT t.move(5, '09:00', '12:00')$$, 'bulk_stock_not_exceeded');
DELETE FROM event_bulk_items;
INSERT INTO equipment_units(id, company_id, item_id, asset_label) VALUES
  ('a0000000-0000-0000-0003-000000000003', :A, 'a0000000-0000-0000-0002-000000000002', 'GTR-3');
SELECT t.unit(:A, 5, 3) \g /dev/null
UPDATE equipment_units SET status = 'retired' WHERE asset_label = 'GTR-3';
SELECT t.ok('a unit with only past bookings can be retired', (SELECT status = 'retired' FROM equipment_units WHERE asset_label = 'GTR-3'));
SELECT t.fails('moving that event to the future with a retired unit refused', $$SELECT t.move(5, '09:00', '12:00')$$, 'event_units_unit_bookable');
UPDATE events SET gear_back_at = gear_back_at + interval '1 hour' WHERE name = 'event 5';
SELECT t.ok('correcting it within the past still works', (SELECT upper(reservation) = t.at('13:00', -30) FROM event_units WHERE unit_id = 'a0000000-0000-0000-0003-000000000003'));
INSERT INTO equipment_items(id, company_id, item_group, name, tracking, archived_at) VALUES
  ('a0000000-0000-0000-0002-000000000003', :A, 'musical', 'Old model', 'individual', now());
SELECT t.fails('a booked unit cannot move to an archived item', $$UPDATE equipment_units SET item_id = 'a0000000-0000-0000-0002-000000000003' WHERE asset_label = 'GTR-1'$$, 'equipment_still_booked');
UPDATE equipment_items SET archived_at = NULL WHERE name = 'Old model';
UPDATE equipment_units SET item_id = 'a0000000-0000-0000-0002-000000000003' WHERE asset_label = 'GTR-1';
SELECT t.ok('it can move to an active item', (SELECT item_name = 'Old model' FROM event_equipment WHERE asset_label = 'GTR-1' LIMIT 1));
UPDATE equipment_units SET item_id = 'a0000000-0000-0000-0002-000000000002' WHERE asset_label = 'GTR-1';

\echo '# 7. Crew'
INSERT INTO event_assignments(company_id, event_id, employee_id) VALUES
  (:A, 'a0000000-0000-0000-0004-000000000001', 'a0000000-0000-0000-0001-000000000002'),
  (:A, 'a0000000-0000-0000-0004-000000000003', 'a0000000-0000-0000-0001-000000000002');
SELECT t.ok('overlapping crew is allowed and the warning query finds it', t.crew_clashes('a0000000-0000-0000-0001-000000000002', 'a0000000-0000-0000-0004-000000000001') = 1);
-- queries 5.6 and 5.7 of database-schema.md
CREATE TEMP VIEW unconfirmed AS
SELECT x.name || ' + ' || y.name AS pair
FROM event_assignments a
JOIN event_assignments b ON b.employee_id = a.employee_id AND b.event_id > a.event_id AND b.response <> 'declined'
JOIN events x ON x.id = a.event_id AND x.is_active AND x.ends_at > now()
JOIN events y ON y.id = b.event_id AND y.is_active AND y.ends_at > now() AND y.reservation && x.reservation
WHERE a.response <> 'declined' AND NOT EXISTS (SELECT FROM crew_overlap_confirmations c
  WHERE c.employee_id = a.employee_id AND c.event_id = x.id AND c.other_event_id = y.id
    AND c.reservation = x.reservation AND c.other_reservation = y.reservation);
\set CONFIRM 'INSERT INTO crew_overlap_confirmations (company_id, employee_id, event_id, other_event_id, reservation, other_reservation, confirmed_by) SELECT x.company_id, :emp, x.id, y.id, x.reservation, y.reservation, (SELECT id FROM employees WHERE role = \'owner\') FROM events x, events y WHERE x.id = least(:e1, :e2) AND y.id = greatest(:e1, :e2) ON CONFLICT (company_id, employee_id, event_id, other_event_id) DO UPDATE SET reservation = excluded.reservation, other_reservation = excluded.other_reservation, confirmed_by = excluded.confirmed_by, confirmed_at = now();'
\set emp '\'a0000000-0000-0000-0001-000000000002\'::uuid'
\set e1 '\'a0000000-0000-0000-0004-000000000003\'::uuid'
\set e2 '\'a0000000-0000-0000-0004-000000000001\'::uuid'
SELECT t.ok('the overlap is listed until confirmed', (SELECT string_agg(pair, ',') FROM unconfirmed) = 'event 1 + event 3');
:CONFIRM
SELECT t.ok('confirmed: gone from the list', NOT EXISTS (SELECT FROM unconfirmed));
SELECT t.event(:A, 7, '09:00', '10:00') \g /dev/null
INSERT INTO event_assignments(company_id, event_id, employee_id) VALUES (:A, 'a0000000-0000-0000-0004-000000000007', :emp);
SELECT t.ok('a third event is a new overlap with each of the two', (SELECT count(*) FROM unconfirmed) = 2);
DELETE FROM event_assignments WHERE event_id = 'a0000000-0000-0000-0004-000000000007';
SELECT t.move(1, '09:30', '12:00') \g /dev/null
SELECT t.ok('moving an event makes the confirmation lapse', (SELECT count(*) FROM unconfirmed) = 1);
:CONFIRM
SELECT t.ok('it can be confirmed again', NOT EXISTS (SELECT FROM unconfirmed) AND (SELECT count(*) FROM crew_overlap_confirmations) = 1);
SELECT t.move(1, '09:00', '12:00') \g /dev/null
SELECT t.fails('same person twice on one event refused', $$INSERT INTO event_assignments(company_id,event_id,employee_id) VALUES ('a0000000-0000-0000-0000-000000000000','a0000000-0000-0000-0004-000000000001','a0000000-0000-0000-0001-000000000002')$$, '23505');
SELECT t.fails('answer without a time refused', $$UPDATE event_assignments SET response = 'accepted'$$, 'event_assignments_answer_has_time');
UPDATE event_assignments SET response = 'declined', responded_at = now(), responded_by = employee_id WHERE event_id = 'a0000000-0000-0000-0004-000000000003';
SELECT t.ok('a declined assignment no longer clashes', t.crew_clashes('a0000000-0000-0000-0001-000000000002', 'a0000000-0000-0000-0004-000000000001') = 0);

\echo '# 8. Invitations and logins'
INSERT INTO invitations(company_id, employee_id, email, token_hash) VALUES (:A, 'a0000000-0000-0000-0001-000000000002', 'A2@example.test', 'hash1');
SELECT t.fails('second open invitation refused', $$INSERT INTO invitations(company_id,employee_id,email,token_hash) VALUES ('a0000000-0000-0000-0000-000000000000','a0000000-0000-0000-0001-000000000002','x','hash2')$$, 'invitations_one_open_per_employee');
SELECT set_config('app.company_id', '', false) \g /dev/null
INSERT INTO auth.users(id, name, email) VALUES ('ua2', 'Emp A2', 'a2@example.test');
SELECT t.ok('invitation readable before a company is known', (SELECT email FROM app.find_invitation('hash1')) = 'A2@example.test');
SELECT t.fails('login with another email cannot accept', $$SELECT app.accept_invitation('hash1', 'ub')$$, '28000');
SELECT t.ok('invited person accepts', app.accept_invitation('hash1', 'ua2') = :A);
SELECT t.fails('link works once', $$SELECT app.accept_invitation('hash1', 'ua2')$$, '28000');
SELECT t.ok('login finds its company, earlier assignments kept', (SELECT employee_id FROM app.companies_of_user('ua2')) = 'a0000000-0000-0000-0001-000000000002');
SELECT t.ok('worker can list companies with none set', (SELECT count(*) FROM app.company_ids()) = 2);
SELECT set_config('app.company_id', :A, false) \g /dev/null
SELECT t.fails('last owner cannot be demoted', $$UPDATE employees SET role = 'manager' WHERE role = 'owner'$$, 'company_keeps_an_owner');
SELECT t.fails('last owner cannot be deactivated', $$UPDATE employees SET deactivated_at = now() WHERE role = 'owner'$$, 'company_keeps_an_owner');
SELECT t.fails('last owner''s login cannot be deleted', $$DELETE FROM auth.users WHERE id = 'ua'$$, 'company_keeps_an_owner');

BEGIN;
-- unused links die for good, and a half-finished accept can be told apart from a taken address
INSERT INTO employees(company_id, id, full_name, email) VALUES (:A, 'a0000000-0000-0000-0001-000000000090', 'Emp 90', 'e90@example.test');
INSERT INTO invitations(company_id, employee_id, email, token_hash) VALUES (:A, 'a0000000-0000-0000-0001-000000000090', 'E90@example.test', 'h90');
SELECT t.ok('invitation: no login yet', (SELECT login_id IS NULL AND NOT login_is_linked FROM app.find_invitation('h90')));
INSERT INTO auth.users(id, name, email) VALUES ('u90', 'Emp 90', 'e90@example.test');
SELECT t.ok('invitation: login left over from a failed accept', (SELECT login_id = 'u90' AND NOT login_is_linked FROM app.find_invitation('h90')));
UPDATE employees SET deactivated_at = now() WHERE id = 'a0000000-0000-0000-0001-000000000090';
UPDATE employees SET deactivated_at = NULL WHERE id = 'a0000000-0000-0000-0001-000000000090';
SELECT t.ok('reactivating does not revive an old link', NOT EXISTS (SELECT FROM app.find_invitation('h90')));
INSERT INTO invitations(company_id, employee_id, email, token_hash) VALUES (:A, 'a0000000-0000-0000-0001-000000000090', 'e90@example.test', 'h91');
UPDATE employees SET email = 'new90@example.test' WHERE id = 'a0000000-0000-0000-0001-000000000090';
SELECT t.ok('changing the email cancels an unused link', NOT EXISTS (SELECT FROM app.find_invitation('h91')));
INSERT INTO invitations(company_id, employee_id, email, token_hash) VALUES (:A, 'a0000000-0000-0000-0001-000000000090', 'a2@example.test', 'h92');
SELECT t.ok('invitation: address already in use', (SELECT login_is_linked FROM app.find_invitation('h92')));
-- a cancelled event shows archived gear before a restore is tried
INSERT INTO equipment_items(company_id, id, item_group, name, tracking, bulk_quantity) VALUES
  (:A, 'a0000000-0000-0000-0002-000000000090', 'musical', 'Item 90', 'individual', NULL),
  (:A, 'a0000000-0000-0000-0002-000000000091', 'miscellaneous', 'Item 91', 'bulk', 5);
INSERT INTO equipment_units(company_id, id, item_id, asset_label) VALUES
  (:A, 'a0000000-0000-0000-0003-000000000090', 'a0000000-0000-0000-0002-000000000090', 'U90');
SELECT t.event(:A, 90, '09:00', '12:00', 60) \g /dev/null
SELECT t.unit(:A, 90, 90) \g /dev/null
SELECT t.bulk(:A, 90, 2, 'a0000000-0000-0000-0002-000000000091') \g /dev/null
SELECT t.ok('usable gear is not flagged', (SELECT count(*) FROM event_equipment WHERE event_id = 'a0000000-0000-0000-0004-000000000090' AND NOT needs_replacement) = 2);
UPDATE events SET status = 'cancelled' WHERE name = 'event 90';
UPDATE equipment_items SET archived_at = now() WHERE name IN ('Item 90', 'Item 91');
SELECT t.ok('archived gear on a cancelled event is flagged', (SELECT count(*) FROM event_equipment WHERE event_id = 'a0000000-0000-0000-0004-000000000090' AND needs_replacement) = 2);
SELECT t.fails('and the restore is refused', $$UPDATE events SET status = 'scheduled' WHERE name = 'event 90'$$, NULL);
SELECT t.fails('unknown message kind refused', $$INSERT INTO notifications(company_id, employee_id, kind) VALUES ('a0000000-0000-0000-0000-000000000000','a0000000-0000-0000-0001-000000000090','x')$$, 'notifications_kind_known');
ROLLBACK;

\echo '# 9. Data quality, audit, isolation level'
SELECT t.fails('end before start refused', $$UPDATE events SET ends_at = starts_at - interval '1 minute'$$, 'events_times_in_order');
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
   AND actor_user_id = 'ua' AND changes -> 'status' = '["scheduled", "cancelled"]'));
SELECT t.ok('audit holds no names, emails or phones', NOT EXISTS (SELECT FROM audit_log WHERE table_name = 'employees' AND changes ?| '{full_name,email,phone,notes}'));
BEGIN ISOLATION LEVEL REPEATABLE READ;
SELECT t.fails('booking in REPEATABLE READ refused', $$SELECT t.bulk('a0000000-0000-0000-0000-000000000000', 6, 1)$$, '0A000');
COMMIT;
