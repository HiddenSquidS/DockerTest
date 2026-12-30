# Event and equipment management app: requirements (v1)

Status: agreed with the owner. Section 9 lists the defaults we chose; each can still be changed.

**Where each requirement comes from**

- **[U]** the owner's own words in the original request
- **[D]** decided by the owner in the follow-up questions
- **[A]** added by us because [U] or [D] needs it, or as a proposed default. Open to change.

## 1. Goal and scope

**Goal.** One place where a company that supplies musical and miscellaneous equipment can see what it owns, what is booked and when, who is working, and be certain the same gear is never promised to two events at once.

| What the owner asked for [U] | Covered by |
|---|---|
| Web app, with a PWA as the mobile option | FR-PWA |
| Manage an inventory of musical and miscellaneous equipment | FR-INV |
| Schedule events with location, name, time and day | FR-EVT |
| Manage employees and assign them to events | FR-ACC, FR-CREW, FR-NOT |
| Attach equipment from the inventory to events | FR-EQP |
| Named groups of people (teams), Google Calendar, sign-in with Google (asked for later) | FR-TEAM, FR-CAL, FR-ACC-7 |

**v1 is successful when** the owner can plan a real event from start to finish (create it, add gear, plan shifts, confirm it, get answers) and an employee can answer from a phone, without a spreadsheet or a phone call.

### Terms

| Term | Meaning |
|---|---|
| Item | A kind of equipment, for example "Shure SM58" or "XLR cable 10 m" |
| Unit | One physical piece of a unit-tracked item, with its own serial number and condition |
| Bulk item | An item tracked only as a total count |
| Team | A named group of people, for example "Sound crew". A person can be in several |
| Shift | A named working time on an event, for example "Stage set-up, Fri 08:00-12:00". People are assigned to shifts |
| Gear | The equipment. The screens and messages use only this word for it |
| Gear out / gear back | When equipment leaves stock and when it can be used again. Each event has one pair, used by all its gear |
| Own times | Different gear-out and gear-back times for one line of the gear list |
| Gear window | From gear out to gear back: the event's, or the line's own |
| Tentative / confirmed | A tentative event is a plan: it only warns. A confirmed event reserves its gear and contacts its crew |
| Open event | Not cancelled and not closed. Includes an event that is running now |
| Closed event | All its gear is due back and its last shift is over (BR-15) |

## 2. Roles and permissions

Every person in a company has one role. A person can exist **without a login**, for example an occasional helper. Owners and managers can also be assigned to events.

Two things refine the three roles [D]. A manager can be **limited to their teams** (BR-18): then "Manager" below means only the events and people of those teams. An employee can **lead a team** (BR-19): then they plan its people, and nothing else.

| Action | Owner | Manager | Employee |
|---|:-:|:-:|:-:|
| Edit company settings | Yes | No | No |
| Add, edit, invite **employees** | Yes | Yes | No |
| Deactivate and reactivate employees; make, rename and delete teams, choose their people and leaders | Yes | Unless limited to teams | No |
| Add, edit, invite, deactivate **owners and managers**; change roles; limit a manager to teams, and choose the teams of a limited manager | Yes | No | No |
| Connect the company calendar | Yes | No | No |
| View and manage inventory | Yes | Yes | No |
| View all events; create, edit, confirm, cancel, restore | Yes | Yes | No |
| Attach equipment, set own gear times | Yes | Yes | No |
| Plan shifts, assign crew, override a crew overlap | Yes | Yes | No |
| Record an answer on someone's behalf | Yes | Yes | No |
| Assign people of a team they lead to existing shifts of the team's events, take them off, ask them again, record their answer | Yes | Yes | **Team leaders** |
| View confirmed events they have a shift on, with all shifts and the equipment list | Yes | Yes | Yes |
| Accept or decline each of their own shifts | Yes | Yes | Yes |
| See names of others on the same event (not phone or email) | Yes | Yes | Yes |
| Edit own name, phone, password; turn push on or off per device; connect own Google account and calendar | Yes | Yes | Yes |
| Check gear in or out | Not in v1 | Not in v1 | Not in v1 [D] |

## 3. Functional requirements

Everything here is in v1. "Manager" means owner or manager unless stated otherwise.

### 3.1 Company and access

**FR-ACC-1 Company ownership of data [D].** Every business record belongs to exactly one company.
- An automated test with two companies shows that no page, search, or guessed record ID lets a user of company A read or change data of company B.
- An event in A cannot reference a person or equipment from B, even if the application code has a bug: the database refuses it.

**FR-ACC-2 Company setup without public signup [D].** A company and its first owner are created by a command on the server.
- No public page creates a company. There is no billing.
- The command also asks for the country and the contact phone (FR-ACC-6).

**FR-ACC-3 Invite a person [A].** A manager sends an email invitation, or copies the invitation link to send another way.
- The link works once and expires after 7 days. Sending a new one, or changing the person's email or role, cancels the old one. Otherwise a link that a manager made could become an owner's login. Making the person a team leader cancels it for the same reason.
- A limited manager (BR-18) can neither invite someone who leads a team that is not among the manager's own, nor change their email: with that person's login they would see events and people that are hidden from them. The person page says so before they try, without naming the team, and sends them to an owner.
- If the invitation email cannot be sent, the manager sees that at once and can copy the link instead.
- Accepting it connects the login to the existing person record, so past and future shifts are kept.
- One email address can have only one login on the server. An invitation to an address that already has one is refused when it is accepted, with a message to contact the company. If the login belongs to someone in the same company, the manager is told at once and no invitation is made; about other companies nothing is said.

**FR-ACC-4 Sign in, sign out, reset password [A].** Email and password.
- A reset link works once and expires after 1 hour; one that no longer works says so when it is opened. A new password, set by a link or in the profile, ends all other links. The page does not reveal whether an email has an account.
- Resetting the password signs the person out and stops push on all devices. A device gets push again after the next sign-in there.
- Changing the password in the profile signs out all other devices.
- A new password, set by a link or in the profile, also disconnects Google (FR-ACC-7), because someone else could have connected their account on an unlocked phone; only a first password leaves the account that the invitation was accepted with.
- Changing a person's email in the app changes where messages go, not the address they sign in with. In v1 the sign-in address is changed by a server command, which disconnects Google too.

**FR-ACC-5 Role enforcement [A].** The permission matrix is enforced on the server.
- Calling a forbidden action directly, bypassing the screen, is refused.

**FR-ACC-6 Company settings [A].** Name, default time zone, default preparation and return time in minutes (both start at 0), **"close to the shift"** in hours (starts at 48, see BR-17), country, contact phone and optional contact email. The company is in **North Macedonia** [D], so the setup command suggests country MK and time zone Europe/Skopje.
- The contact phone cannot be empty: crew without a login are asked to call it. The country turns phone numbers typed in local form into international ones.
- Changing a default time affects only events created afterwards. Changing the hours affects only messages created afterwards.

**FR-ACC-7 Sign in with Google [D].** Beside email and password, never instead of it. The buttons appear only if the server has been set up for it.
- Signing in with Google never creates a person or a company. A Google account that belongs to nobody here is refused, with a message that says what to do.
- **The first time**, the app recognises someone by their email address, but only if Google itself vouches for the address: it ends in gmail.com or belongs to a company that uses Google Workspace. For any other address, the person signs in with the password once and connects Google in their profile. Otherwise whoever registers someone else's address at Google could get in [A].
- After that the Google account itself counts, not its address. The address may change at Google or in the app.
- The first time is once: a login that ever had a Google account is no longer recognised by its address. After disconnecting, a new password or a change of the sign-in address, the person signs in with the password and connects Google in their profile. Otherwise whoever has the address at Google by then could get in.
- An invitation can be accepted with Google instead of choosing a password. The link decides who the person is, so any Google account will do.
- In the profile, a person connects and disconnects Google. The last way to sign in cannot be removed. Disconnecting it, or connecting another account in its place, signs out all other devices.
- When a Google account is connected to an existing login, in the profile or by the address, an email to the login's address says so, and what to do if it was someone else. The same goes for a Google Calendar (FR-CAL), except when the same account is only renewed.
- The app asks Google only for the account's number, name and address, and stores only the number.
- Deactivating someone ends this way in too.

### 3.2 Inventory

**FR-INV-1 Manage items [U].** A manager creates, edits, finds, archives and restores items.
- Required: name, group (**Musical** or **Miscellaneous**), and tracking method. Optional: category, brand, model, notes.
- Categories (for example "Guitars", "Cables") are the company's own list.
- If there is an item with the same name already, the app says so once before it creates a second one.
- If someone else has changed an item or a unit since the form was opened, saving is refused with a message to reload. Nothing is silently overwritten.
- A new item can bring its first units along: how many, and what their labels start with. "Create and add another" keeps group, category and tracking method for the next item.

**FR-INV-2 Tracking method chosen per item [D].** Individual units, or bulk count.
- The method can be changed only while the item has no units and has never been booked. After that, archive the item and create a new one.

**FR-INV-3 Individual units [D].** Each unit has an asset label unique in the company, plus an optional serial number, a condition (good, worn, damaged) and notes.
- Each unit has a status: **in service**, **out of service** (repair or missing, with a note) or **retired**.
- Condition is information only. Status decides whether the unit can be booked.
- Several units can be added in one step.

**FR-INV-4 Bulk count [D].** A bulk item has one whole number: the usable quantity owned, from 0 to 100,000. The upper limit only catches typing errors [A].

**FR-INV-5 Find items [A].** Search by name, brand, model, asset label or serial number. Filter by group, category and unit status.

**FR-INV-6 See an item's bookings [A].** The item page lists current and future bookings with event, window and unit or quantity. Tentative events are listed too, marked as such.

**FR-INV-7 Keep history [A].** Items and units that were ever booked are archived or retired, never deleted.

### 3.3 Events

**FR-EVT-1 Schedule an event [U].** Required: name, location, start and end date and time.
- Location is a place name plus an optional address. The address opens in the phone's map app.
- Optional: gear-out time, gear-back time, notes (labelled "Visible to crew"). The crew can tap web addresses in them.
- An event can last past midnight or several days.
- A time whose year is wrong is refused, for events, shifts and gear alike: before 2000, more than 10 years from now, or an event or shift of more than a year.

**FR-EVT-2 Time zone [A].** Each event has its own time zone, starting from the company default. Times are always shown in the event's zone, and the zone is named if the viewer's device uses another. The event page also names it if it is not the company's.
- A local time that does not exist because clocks go forward is refused. A time that occurs twice because clocks go back asks which one is meant.
- Changing an event's zone keeps all local times as entered (18:00 stays 18:00), for the event, its shifts and own gear times. The real moments move, so it is handled as moving the whole event.

**FR-EVT-3 Tentative or confirmed [D].** A new event starts as **tentative** [A]. The manager confirms it when the job is certain (BR-5).
- A tentative event can be planned completely: gear, shifts and people. It holds no gear and its crew are not told anything.
- While planning, the event page lists every problem that would stop confirmation, and every other tentative event that wants the same gear. Once it is confirmed its gear is reserved, so its page no longer lists tentative events: theirs say which event has the gear.
- **Confirm** re-checks all gear, all or nothing, and shows crew overlaps. When it succeeds, everyone on a shift is asked.
- An event can be saved or confirmed with no gear and no crew.

**FR-EVT-4 Edit and move [A].** Two separate actions, both following BR-6 (gear) and BR-13 (crew):
- **Move event**: the manager picks a new start. End, gear times, own gear times and shifts all move by the same amount on the local clock: moved by a week, an 08:00 shift stays at 08:00, also when clocks change in between. The form lists every old and new time before saving, and each can still be changed. **What has already happened stays**, and is marked in the form:
  - Gear that is already out keeps its gear-out time. Only its gear back moves, so it stays blocked the whole time.
  - A shift that has started, and an own-times line that is over, do not move unless the manager ticks them.
- **Edit times**: only what the manager changes. When the event start changes, gear out follows by the same amount, unless the gear is already out; when the end changes, gear back follows. Both can be changed. Shifts and own gear times stay, except those that were **equal to the event's old gear-out or gear-back time**: the form lists them, preselected to change with it, and the manager can untick each. Examples are a spare brought in with "Swap from now" and a "Whole event" shift. A time that has already passed does not change with it: a shift or line that is over is not listed, and one that has started keeps its start. Own gear times that now lie outside the event's are pointed out.
- If any change sets a gear-out time that has passed to a later one, the app warns: "This gear may already be out. Until <time> it will count as free." The server's clock decides what has left. If that happens while a form or the gear list is open, it changes with its next answer, and a save that would free the gear unseen is refused: Edit, Move event, own times of a line, swapping a unit, and removing a line from a confirmed event.
- If two managers change the same details or times at once, the second save is refused with a message to reload. Nothing is silently overwritten. Adding gear or crew, or an employee answering, does not cause this refusal. One exception: **Move event** also asks to reload if a shift or own gear time was added since the form was opened, because it would be left behind.

**FR-EVT-5 Cancel and restore [A].** Follows BR-7 and BR-8. Events are never deleted.

**FR-EVT-6 Browse events [A].** An upcoming list (open events, including those running now), a past list (closed events) and a month view, with search by name or location that filters while typing. An event lasting several days appears on each of its days in the month view. On a phone, a tap on a day leads to its events in the list below the month. Tentative events are clearly marked. An event that was called off shows "Gear still out" instead of "On now", "Confirmed" or how its crew stands, here and wherever else it is listed (BR-7); once none of its gear is out any more, "Called off". Cancelled events are hidden unless requested; a search that finds only cancelled ones says so.

**FR-EVT-7 "Needs attention" list [A].** On the home page for all open events, soonest first, and on the page of each event, with any of these causes:

| Cause | Leaves the list when |
|---|---|
| Confirmed event: unanswered shift | It is accepted, or the person is removed |
| Declined shift | It is accepted, or the person is removed (normally after a replacement is assigned) |
| Confirmed event: crew overlap nobody has confirmed (BR-11) | A manager confirms it, or the overlap ends |
| Confirmed event that was not called off: booked unit that is out of service | The unit is replaced, removed or back in service |
| Tentative event: gear that is no longer available (only on the home page; the event page has a panel "Not ready to confirm") | The gear is swapped, removed or free again |
| A crew member who does not know something they have to be told, because no message about it reached them, including about a cancelled event (FR-NOT-2) | They know it: a message says it, they answer or their answer is recorded, or a manager marks "I told them". Or it no longer matters: all was changed back, the shift is over, or the event has closed |

- **What someone still has to be told is the difference between what they know and what is true.** For every shift and for the place they know what the last text that reached them said, what a manager told them, or how it was when they last answered (or a manager recorded their answer), whichever is latest. A push or SMS counts only for what it names, not for "+ 2 more", and not for a place it does not mention. If the operator reports later that an SMS did not arrive, it counts for nothing. Everything after that is compared with now:
  - They expect to come, and the times are others: the times they know and those of now, however many changes lie between.
  - They expect to come, and no longer have to: cancelled or taken off, with the times they know, also if the shift was meanwhile moved into the past.
  - They never knew of the shift, or it was over and is now moved ahead: the question whether they can work it. If they are not on it any more either, nothing.
  - Moved and moved back: nothing, but if their yes was undone by it, the question again. If no answer came for a message in between, it may have arrived after all, so they are told the times again.
  - The event is at another place than the one they know, and they have a shift ahead: the new and the old place.
- If the person is on the crew but not in the teams of a limited manager (BR-18), that manager sees only that they were not reached.
- A person has one entry per event with all of this. It is not listed as unanswered too. It waits up to 10 minutes while a newer message about the same shift is being sent.
- Crew causes also leave the list when the shift ends. Nothing can be dismissed without one of these steps.

### 3.4 Crew and teams

**FR-CREW-1 Manage employees [U].** Create, edit, deactivate and reactivate. Required: name. Optional: email, phone, notes (managers only). Email is required to invite. If someone else, or the person in their own profile, has changed the same details since the form was opened, saving is refused with a message to reload, so that no old number or role comes back. The same goes for the profile and the company settings.

**FR-CREW-2 Plan shifts [D].** An event has any number of named shifts, each with a start and end, so that different crews can work at different times.
- A shift can lie before, during or after the event. One outside the event's gear times is pointed out, not refused [A].
- For the first shift the form suggests "Whole event", from gear out to gear back [A].
- A shift can be deleted. Crew who had been asked are told that it is cancelled. If someone else changed the shift or its crew meanwhile, it is not deleted, and the manager sees who would be told now.

**FR-CREW-3 Assign people to shifts [U][D].** One or more people per shift, each with an optional role such as "Sound" (free text). Several shifts can be picked for one person in one step.
- Two people with the same name are told apart wherever they are planned: by their teams, else by phone number or email [A].
- One person can work several shifts, but appears at most once on each. Inactive people cannot be assigned, and nobody can be added to a shift that is over.
- Every new assignment starts as **pending**. On a tentative event it is marked "not asked yet".
- If the person has neither an email address nor a device with push, the form says that the app reaches them only by SMS, and only for urgent messages, or not at all without a phone number or while SMS is off. The manager then has to call [A].

**FR-CREW-4 Accept or decline each shift [D].** An employee answers every shift separately on the PWA, and can change an answer until that shift ends. A declined shift stays visible to them, marked "Declined", until then.
- The manager sees the state (not asked yet, pending, accepted, declined) and when it changed.
- If the shift's times or the event's place changed after the employee opened the page, the answer is refused and the new times or place are shown. So an answer always means that they know both.
- An answered shift stays in its place, marked, until the page is opened again or the person comes back to it. If the next one moved up at once, a second tap would answer that one too.

**FR-CREW-5 Answer on someone's behalf [A].** Once the event is confirmed, a manager can record accepted or declined, for people without a login or who replied by phone. The event shows who recorded it.

**FR-CREW-6 Overlap warning [A].** Follows BR-11.
- The manager sees the clashing shift, its event and its times, and can go ahead after confirming. Who confirmed, and when, is stored.
- The overlap stays marked on both shifts while it exists, also after it is confirmed.

**FR-CREW-7 Remove or ask again [A].** Until the event closes, a manager can take a person off a shift. Until the shift ends, a manager can set a declined shift back to pending.

**FR-TEAM-1 Teams [D].** A team has a name that is unique in the company, any number of people, and any number of leaders among them. A person can be in several teams.
- Deleting a team keeps its people and events. A limited manager's last team, or the last team that a limited manager shares with an event, can go: they then see less, never more.
- Inactive people stay in their teams, marked, and are never offered.
- The list of people can be filtered by team, and shows everyone's teams.

**FR-TEAM-2 Teams of an event [D].** An event can have any number of teams. They say who works on it, and so who sees it (BR-18, BR-19). An event without a team is seen by owners and unlimited managers only, and by the crew on its shifts as before.
- Choosing a team when adding people to a shift adds that team to the event as well. The form says so.

**FR-TEAM-3 Add a whole team to a shift [D].** The form for adding people offers the teams. Choosing one ticks all its active people who are not on the shift yet. Each can be unticked, and those with another shift at the time are marked (FR-CREW-6). Nobody is added without being seen first.
- Someone who joins the team later is not added to shifts by themselves.

**FR-TEAM-4 Team leaders [D].** Leaders get "My team": the open events of the teams they lead, with all shifts and crew. Rights in BR-19.
- Someone without a login can be made leader. The team's page then says that they cannot plan until they can sign in.

**FR-TEAM-5 Managers limited to teams [D].** An owner sets for each manager whether they see everything or only their teams. Rules in BR-18.

### 3.5 Equipment on events

**FR-EQP-1 Attach equipment from the inventory [U].** Managers pick items for an open event. The picker shows what is free in the window concerned, for example "3 of 5 free". Units that are out of service or retired are in neither number. Gear that a tentative event also wants is shown as free with a warning that names that event [D].

**FR-EQP-2 Attach units [D].** The manager picks specific units, or enters a number and the app picks free units, which can be swapped.
- A booking always names actual units, never just "any two".

**FR-EQP-3 Attach bulk quantity [D].** A whole number from 1 to 100,000.

**FR-EQP-4 Own times for a line [D].** Each line uses the event's gear-out and gear-back times unless the manager gives it its own, for example the PA on Friday and the guitars on Saturday. The rules are in BR-1.
- The gear list shows clearly which lines have their own times.
- "Use the event's times" removes them again. If lines of one bulk item then have the same times, they become one line with all the pieces.

**FR-EQP-5 No overbooking [D].** The database refuses any change that would break BR-2 or BR-3 on confirmed events.
- 20 different events with overlapping windows request the same unit at the same moment: exactly 1 succeeds. The same when 20 tentative events holding one unit are confirmed at the same moment.
- 20 different events with the same window each request 1 piece of a bulk item with 10 in stock at the same moment: exactly 10 succeed.
- In repeated tests where bookings race with a move, a confirmation, a change of own times, a reduction of the count, a retirement or an archiving, BR-2, BR-3, BR-9 and BR-10 still hold afterwards.
- The refusal names the item and the event that holds it.

**FR-EQP-6 Equipment list for crew [D].** Employees see item names, asset labels, quantities and gear times for their events, read-only.

### 3.6 Notifications

**FR-NOT-1 Channels [D].** Every message about an event goes by **email and push**. **SMS** is added only for urgent ones (BR-17).

| Message | Who gets it | SMS |
|---|---|---|
| Event or shift cancelled | Its pending and accepted crew | Always |
| Shift times changed | Its pending and accepted crew, with old and new times | Always |
| Asked for a shift: event confirmed, newly assigned, or asked again | The employee | If close to the shift |
| Taken off a shift | The employee, unless they had declined | No |
| Location changed | Pending and accepted crew, with old and new place | No |
| Employee declined in the app (not when a manager records it) | The manager or team leader who assigned them. If that is the person themselves, or someone who can no longer plan them on this event: all other owners | No |

- Messages go only to active people. No change to a tentative event sends anything. Only people who were asked before hear about a change or cancellation.
- **Nothing is sent about a shift that is already over**, before and after the change. A shift moved from the future to a time that has passed is told, or its crew would still come. If a three-day festival is cancelled on day two, Friday's set-up crew hears nothing.
- **One save sends at most one message per person.** It lists everything that changed for them. If several rows of the table apply, the first one decides the title and whether SMS is used, so an urgent change is never hidden behind a small one.
- The email lists everything. Push and SMS are short: the first shift with its new time, and "+ 2 more" if there are others.
- **A message also makes up for what the person missed before** (the rule in FR-EVT-7). It names the old times they know, not those of a change that never reached them. If they do not know the new place yet, every message names it, whatever it is about, so that nobody drives to the old one.
- An event that was cancelled, restored and confirmed again is asked with "the event takes place after all". After a move to another time zone, old times are shown as they were told, and old and new times name their clock.
- Changes to the event's own times without a shift change, to the gear list or to notes, and acceptances, send nothing. They are visible in the app.
- A person without a login gets the details and is asked to call the company's contact phone, not a link to a page they cannot open.

**FR-NOT-2 Delivery [A].** Each channel is sent, retried and recorded separately.
- A failed message never blocks or undoes the change. It is retried for 24 hours. Beside that person on the event page, managers see per channel "not delivered yet, the app keeps trying" from the first failure, and "not delivered" once it is given up. A missing email address, phone number or device is shown as "not possible".
- Before confirming, moving, editing or cancelling, the manager sees who gets a message, whether an SMS goes out, and separately whom the app cannot reach, with their phone number, to call them. "2 people are told" counts only those who get a message.
- **A message that is no longer true is not sent.** This is checked just before every attempt. Examples: a time change after the event was cancelled, a request after the person was taken off or has answered, or a cancellation after the event was confirmed again. A cancellation still goes out if the event was only restored, because the crew are not expected until it is confirmed again. It also goes to someone whom no request reached as far as the app knows.
- **Several changes that waited are told once per channel**, as they stand now, with the times the person last knew and never a time they were not told. Each channel tells a change, even if another already has.
- What no message has told a crew member appears in "Needs attention" (FR-EVT-7), so that someone can call. This includes a new place that did not fit into an SMS. Urgent ones appear after 10 minutes [A], while the app keeps trying. Others appear once every channel has failed or is not possible, for example a helper with only a phone number who is assigned weeks ahead.

**FR-NOT-3 Phone numbers [A].** Stored with country code, for example +38970123456, because SMS needs it. A local number such as 070 123 456 is completed with the company's country code (+389). Anything else is refused with an example.

**FR-NOT-4 In-app signals [A].** Employees see "Needs your answer" at the top of their home screen, one entry per shift, marked "time changed" where relevant. Managers use "Needs attention" (FR-EVT-7). There is no separate inbox in v1.

### 3.7 Google Calendar

Only offered if the server has been set up for Google. The rules are in BR-20.

**FR-CAL-1 Own shifts [D].** Anyone with a login can connect a Google account in their profile. It may be another one than they sign in with. Their shifts then appear there in a calendar of their own, "Shifts, <company>", and follow every change.
- It holds shifts of confirmed events for which they were asked and have not declined. Until they answer, the title says "Not answered yet".
- If the company's name or time zone changes, this calendar and that of FR-CAL-2 follow.
- An entry has the event, the shift, their duty, the place and a link to the event in the app. No names of others, and no notes.

**FR-CAL-2 Company calendar [D].** An owner connects one Google account in Settings. All confirmed events appear in a calendar "Events, <company>" there, with name, place, times and a link, without crew. The owner shares it in Google with whoever they like.
- An event that is called off or cancelled disappears.

**FR-CAL-3 Busy elsewhere [D].** Someone who has connected their calendar can also agree that planners see when they are busy. The form for assigning people then shows, for example, "Busy 14:00-16:00 in their own calendar".
- It is a warning and never blocks. If Google does not answer within a few seconds, planning goes on and the form says that the calendars could not be checked.
- The app reads busy times only: never what an appointment is, where, or with whom. It asks when the form opens and stores nothing.
- It is a second permission, off until the person turns it on, and it can be turned off alone.

**FR-CAL-4 Disconnect [D].** Disconnecting removes what is still ahead from the calendar and gives the permission back to Google. What is over stays. If Google withdraws the permission, or the person does so there, the app says so where it was connected, with a button to connect again. It finds this out within a day, also if no shift changes.

### 3.8 PWA

**FR-PWA-1 Installable [U].** The app can be added to the home screen on Android and iPhone and opens full screen. It is the same application as the website, not a second product.
- iPhone has no automatic install prompt in Safari, so the app shows short "Add to Home Screen" steps. They say that the installed app may ask the person to sign in once more.

**FR-PWA-2 Fits a phone [U].** All employee screens work at 360 px width. Manager screens are designed for desktop and remain usable on a phone.

**FR-PWA-3 Read own shifts offline [A].** See section 6.

**FR-PWA-4 Updates [A].** A new version loads the next time the app is opened. A form being filled in is never reloaded without asking: if the app was updated meanwhile, a message says so and offers to reload. Otherwise the page loads again a few seconds after something was saved, so that the message about it can be read.

**FR-PWA-6 Nothing typed is lost by accident [A].** Reloading, closing or leaving a page with a full form asks first while something in it is typed and not saved. So does closing a window with Escape, the cross or Back. Browsers that do not let a page ask on Back (Safari before 26.2) leave at once. On Android, Back closes an open dialog first.

**FR-PWA-5 Push on each device [D].** The app asks for permission only after the person taps "Turn on notifications", because a refusal is hard to undo. Tapping a push message opens the event, or "My shifts" if the person no longer has a shift on it. Links in emails and SMS do the same, also if the person has to sign in first.
- On iPhone, push works only after the app is added to the home screen. The app says so in that step.
- Signing out stops push on that device. Being deactivated or resetting the password stops it on all of them.

## 4. Business rules

### Availability

**BR-1 Gear windows.**
- The event: gear out <= event start < event end <= gear back. If not entered, both come from the company's default minutes.
- A line with own times: both are set, and its gear out is before its gear back. They **need not lie inside the event's gear times**: the event's times are the usual ones, a line's own times are the exception, earlier, later or shorter. The app points out when they lie outside.
- The same unit can be on one event twice at different times (out Friday, home Saturday, out again Sunday). The same bulk item too; where its lines overlap, the quantities add up.
- No gear-back time can be set earlier than the moment of saving.

**BR-2 Unit availability.** On a confirmed event, a unit can be newly booked for a window only if it is in service, its item is not archived, and no other line of a confirmed event books it in an overlapping window.

**BR-3 Bulk availability.** At **every moment** in the window from now on, the quantities booked by all confirmed events must not exceed the usable quantity. An archived bulk item cannot be booked.
- It is the peak that counts, not the sum of all overlapping bookings. *Example: stock 10. Event A uses 6 from 09:00 to 12:00 and B uses 6 from 13:00 to 16:00. Event C, 09:00 to 16:00, can take 4, because the peak already booked is 6, not 12.*

**BR-4 Back-to-back is allowed.** The start of a window is included and the end is not. Gear back at 18:00 can go out on another event at 18:00. One minute of overlap is a conflict. Travel or cleaning time must be put into the preparation or return time.

**BR-5 Status decides what reserves gear [D].**

| | Tentative | Confirmed | Cancelled |
|---|---|---|---|
| Blocks its gear for others | No, others see a warning | Yes | No |
| May list gear that is not available | Yes, with a warning | No (exception: BR-9) | Yes |
| Crew are contacted and can answer | No | Yes | No |
| Employees see it | No | Yes, if they have a shift on it | Until it would have closed, if they had been asked |

- Tentative can become confirmed or cancelled. Confirmed can only be cancelled: there is no quiet way back to tentative, because crew have been asked [A]. Cancelled can be restored to tentative (BR-8).
- **Confirming is all or nothing.** Every line is checked again, including lines that were free when they were added. If anything is missing, nothing changes and the manager sees each problem. Two tentative events that want the same unit can both exist; the first to be confirmed gets it.
- Crew answers have no effect on gear. An event that nobody confirms simply passes and moves to the past list, marked "never confirmed".

### Changes to events

**BR-6 Moving or changing times with gear attached.** All or nothing.
- Every line is checked in its new window, ignoring the event's own old booking. If all fit, the event, its gear, its own-times lines and its shifts change together. Which of them move is in FR-EVT-4.
- If anything conflicts on a confirmed event, **nothing changes**. The manager sees each conflicting item, the event holding it and its window, and then picks another time or first removes or swaps that gear. The app never drops gear by itself. On a tentative event the same list is only a warning, and the change can be saved.
- Units already out of service do not block a move, but stay flagged (BR-9).
- The app also checks the crew for overlaps at the new shift times (BR-11) and shows them before saving.

**BR-7 Cancelling.** Gear is released immediately. Gear, shifts and answers stay visible for reference, but cannot be edited. Crew who were asked are told, can no longer answer, and see "Cancelled" until the event would have closed (BR-15). A closed event cannot be cancelled.
- **If gear has already left**, releasing it would let another event book gear that is not back. The app says so and offers **"Call off, gear still out"** instead [A]:
  - All shifts not yet over are deleted, so their crew are told it is cancelled, by SMS too. The shifts then disappear from "My shifts".
  - Gear that has not left is taken off. For the rest the manager enters when it will be back.
  - The event stays confirmed and holds that gear until then. It ends at that time, and if it had not started yet, its start is set to now. "Called off" is added to its name, and it is marked "Gear still out", or "Called off" once the last of that gear was removed or entered as back. Until then the manager can free the gear by cancelling, or change when it will be back. It then closes by itself and cannot be restored, also if it is cancelled to free the gear earlier. It cannot be moved to a later start or get new shifts.
- *Example: a concert is called off an hour before it starts, with the PA on site. The crew get an SMS at once. The PA stays blocked until 23:00, when the truck is back.*

**BR-8 Restoring.** Allowed until the event would have closed. It returns as **tentative**: gear can be changed freely, and confirming checks everything as usual. Accepted answers to shifts not yet over return to pending, declined ones stay declined, and nobody is asked, or can say yes, until it is confirmed again. Shifts already worked keep their answers. An event postponed past its old closing time cannot be restored; create a new one.

**BR-9 A unit goes out of service with bookings ahead.**
- The change is always allowed, because it records a fact. The manager first sees the affected current and future events.
- Those bookings stay, are marked "out of service" and appear in "Needs attention". The app does not swap units by itself.
- No new bookings on confirmed events are possible while it is out of service, whatever the date. Bringing back a line that is already over counts as new. Returning it to service removes the marks.
- **Retiring** a unit or archiving an item is refused while a confirmed event books it now or later. Swap or remove those bookings first. A line that has ended, for example after "Swap from now", does not prevent it. Tentative events do not prevent it; they get a warning, and the manager first sees which they are.
- **Swapping gear on a running event.** "Swap from now" ends the broken unit's line now and adds the spare with own times from now until the old gear-back time. The spare must be free only from now on, and follows if the event is extended (FR-EVT-4). *Example: the mixer fails on Saturday of a Friday-to-Sunday festival. A spare that was on another job until Saturday morning can take over at once.*

**BR-10 Reducing a bulk count.** Refused if the new number is below the highest quantity booked by confirmed events at any moment from now on. The message gives that minimum and the events involved. *Example: 50 cables owned, 45 booked at the peak. 45 is accepted, 44 is refused until a booking is reduced.* Past bookings do not count. Increasing is always allowed.

### Crew

**BR-11 Double-booked person.** A warning, never a block. It applies when two shifts of one person overlap, on one event or on two, and the person is pending or accepted on both. Back-to-back is not an overlap. Only shift times count, not the event's or its gear's. Declined shifts and cancelled events do not count.
- It is checked when assigning, when a shift or event moves, and when confirming. A clash with a tentative event is shown as such, and reaches "Needs attention" only once both events are confirmed.
- A manager's confirmation covers that person on those two shifts. It lapses if either shift's times change.
- An overlap can also appear without a manager present, when an employee changes a declined answer to accepted. The answer is saved, and the overlap goes to "Needs attention" for a manager to confirm or solve.
- Travel time between two places is not included. The manager has to judge it, or make the shift longer.

**BR-12 Deactivating a person.**
- The manager first sees the person's shifts that have not ended, including on tentative events and on cancelled ones that could be restored, and confirms. Messages go only to active people, so if the person had been asked, the page tells the manager to call them.
- Those shifts become **declined**, recorded as made by that manager. The gap therefore shows in "Needs attention". Shifts that have ended are unchanged; if one is later moved ahead or made longer, it becomes declined then.
- Their sign-in, push messages and any unused invitation link stop working at once, and all sessions end. The record and history are kept. Reactivating does not bring old answers back.
- A company always keeps at least one active owner with a login. Deactivating or demoting the last one is refused.

**BR-13 Shift times change after people accepted [A].**
- If a shift's start or end changes, and the old or the new start is still in the future, every accepted answer **to that shift** returns to pending and those people are asked again. An old yes never counts for new times. Answers to other shifts are not touched. *Example: a shift due to start at 18:00 is postponed at 18:30 to next week. The new start is in the future, so everyone is asked again.*
- Declined stays declined; the manager can ask again. Pending stays pending.
- If the shift is already running and stays running (for example it ends later than planned), people are told but answers are kept.
- Correcting a shift that is over, before and after the change, keeps answers and tells nobody.
- Someone who was never asked, because the shift was over when the event was confirmed, is asked for the first time if it is moved into the future or made longer, so that it is not over any more. Those who had answered keep their answer if it only became longer. On an event that was restored and is still tentative, an old yes to such a shift stops counting, as in BR-8.
- Moving the whole event changes all its shifts that have not started, so everyone who had accepted one is asked again, with one message each.
- Changing only the event's or gear's times, or the location, keeps all answers.

**BR-14 Incomplete crew.** The app shows per shift how many are accepted, pending and declined. v1 has no "crew needed" number, so it cannot say that too few people were assigned.

### Past events

**BR-15 Closing.** An event closes when its last gear-back time (the event's or a line's own) and its last shift end have passed. Then times, shifts, gear and crew become read-only; notes stay editable. Until then, a manager can move a gear-back time earlier to free gear (not before now; the event's own not before the event end, which can be moved earlier too), or later if no other booking is in the way.

**BR-16 No return tracking.** v1 assumes gear is back at gear-back time. If it is late, the manager extends that line's time or sets the unit out of service.

### Messages

**BR-17 What is urgent [D].** SMS is sent, besides email and push, only for:
1. a cancelled event or shift (nothing is sent about shifts already over)
2. changed shift times
3. being asked for a shift that starts **within 48 hours** [A]. The owner can change this number in Settings; 0 switches this case off

- The time is counted to the start of the person's shift, not of the event, because set-up can be a day earlier [A]. If one message covers several shifts, the earliest one counts.
- Cases 1 and 2 are urgent however far ahead the shift is [A].
- Confirming an event shortly before it starts therefore sends SMS to all its crew.
- Messages leave at once, also at night [A].

### Teams

**BR-18 A manager limited to teams.** They see and plan only events that have one of their teams, and only people who are in one of their teams.
- Everything else does not exist for them: not in lists, searches, the month view, "Needs attention" or by its address. The inventory is the exception: gear is shared, so they see all of it.
- On their events they can do what a manager can: times, gear, shifts, confirming, cancelling. People of other teams on such an event are shown by name, and only someone who sees those people can assign them, take them off or answer for them.
- Where another event matters to them, because it holds the gear or the person they want, the app says "another event" with the times, without its name or a link.
- They leave the email and the invitation of someone who leads a team outside their own to others (FR-ACC-3).
- A new event gets at least one of their teams, a new person too. They can add and remove only their own teams, and an event or person of theirs always keeps one.
- Without any team they see nothing. Leaving a team never makes someone see more.

**BR-19 A team leader** may plan the people of the teams they lead, on the open events of those teams. That is: assign them to shifts that exist, change their duty, take them off, ask them again, record their answer and accept an overlap. They see those people's phone numbers, to call them.
- They see those events also while they are tentative, marked as such. This is the only exception to the rule that employees do not.
- They cannot create or change shifts, times, gear or the event, and do not see notes about people. Other people's crew are shown by name only.
- An owner or manager who leads a team has their own rights and needs no others.

### Google

**BR-20 Google calendars.**
- The app makes calendars of its own and can touch no others: it asks Google for nothing more. Changes that someone makes to its entries in Google are not read, and are overwritten at the next change in the app.
- A change arrives within a minute under normal conditions. If Google does not answer, the app keeps trying. The app itself never waits for Google.
- The permission is stored encrypted, and only for calendars.
- Deactivating a person disconnects their calendar. The company calendar is disconnected when the owner who connected it is no longer an owner.
- The calendar is a convenience. Only the app counts: an answer is given there.

## 5. Non-functional requirements [A]

| ID | Area | Requirement |
|---|---|---|
| NFR-1 | Size | Tested at launch with one company of 50 people, 2,000 items, 5,000 units and 1,000 events a year, with 20 people using it at once. About 3 shifts per event and 4 people per shift. Load tests with many companies belong to phase 5 |
| NFR-2 | Speed | In a load test at that size on the NFR-3 server, 95% of server responses take under 500 ms, including the availability check. The employee home shows its events within 3 s in a mid-range phone test limited to 10 Mbit/s and 100 ms delay |
| NFR-3 | Hosting [D] | Self-hosted with Docker on one server with 2 CPU cores and 4 GB memory. One documented command to start, one to update |
| NFR-4 | Uptime | Target 99.5% a month (about 3.6 hours down). An update may cause up to 5 minutes of downtime |
| NFR-5 | Backup | Automatic daily database backup, a copy kept off the server, 14 days retained. At most 24 hours of data lost; restored within 4 hours. A test restore passes before launch |
| NFR-6 | Security | HTTPS only (a PWA needs it too). Passwords 12 to 128 characters, not only spaces, and stored hashed. Sign-in limited to 10 failed tries per account per 15 minutes. Sessions end after 30 days without use |
| NFR-7 | Personal data | Store only name, email, phone and notes on people. Never written to logs. No IP address or browser is kept with a sign-in, and ended sessions are deleted daily. The email and SMS providers and the phone makers' push services receive only what is needed to deliver a message, and Google only what FR-CAL names, for those who connect it. A documented server command removes a former employee's personal details but keeps event history |
| NFR-8 | Devices | Computers: latest two versions of Chrome, Edge, Firefox and Safari. iPhone: Safari on iOS 16.4 or later (needed for push). Android: latest two versions of Chrome |
| NFR-9 | Accessibility | WCAG 2.1 AA for main tasks. With letters of twice the size, a phone page need not be scrolled sideways. Phone buttons at least 44 x 44 px. State never shown by colour alone |
| NFR-10 | Language | English at launch. All interface text in translation files; dates and numbers formatted by locale. Lists of names follow the Macedonian alphabet |
| NFR-11 | Traceability | For events, shifts, bookings and answers, the system stores who changed what, and when |
| NFR-12 | Monitoring | Health check addresses for the app and for waiting messages, so that a stopped message worker is noticed within minutes, and an error log the operator can read. Messages on all three channels leave within 2 minutes under normal conditions |
| NFR-13 | Lost connection | Pressing a button once never saves something twice, also if the connection breaks and the browser or the person repeats it. If no answer comes within 25 seconds, the button is free again and the app says that it does not know whether it was saved. Pressing the same button again is then safe. The menu works while waiting. Someone who has left the page or closed the dialog meanwhile still gets that message |

## 6. Offline behaviour of the PWA [A]

| Situation | Behaviour |
|---|---|
| Employee opens the app with no signal | All their upcoming shifts open, including ones never opened before, with their answer, and the event's times, location, notes, all shifts with crew names, and the equipment list. The app saves all of these each time it opens with a connection |
| Opening a push message with no signal | The saved copy opens. The banner matters here: the copy can be older than the message |
| Showing saved data | A clear banner: "Offline. Last updated 14:05", with the date if it was not today |
| Accept or decline offline | Button disabled with "Connect to answer". Answers are **not** queued, since the shift may have changed |
| The signal is too weak or breaks off, or the server or its database is down | Waiting is visible and ends: a page that does not come, or comes only in part, gives way to the saved copy, an answer to a message that there was no reply. The saved copy is replaced only by a real answer of the app |
| Past events, inventory, manager screens | Need a connection |
| Signal returns | Data refreshes by itself and the banner disappears |
| Sign out, or access removed | Saved data and the notifications still shown are deleted at sign-out, or at the next contact with the server if access was removed. It is never shown when older than 14 days |

The phone's system can clear saved data to free space, so offline reading is a convenience, not a guarantee.

*Test: with shifts on two confirmed events and one tentative event, open the app online and stay on the home screen until it has loaded. Switch on airplane mode and reopen the app. Both confirmed events, all shifts and gear lists are readable, answering is disabled, and the tentative event is nowhere to be found.*

## 7. Main screens

**Owner and manager (desktop first)**

1. **Home**: "Needs attention", then the next events
2. **Events**: upcoming and past lists, month view, tentative events marked
3. **Event page**: status with **Confirm** and the list of what stands in the way; times and place, with **Move event**, and links to the crew and equipment further down; shifts with their crew and answers, long lists folded after eight people; equipment with own times marked and a picker showing what is free; messages not delivered. Everything about one event is on this page
4. **Move event**: every old and new time of the event, its gear and its shifts, with conflicts, before saving
5. **Inventory**: searchable list with group, category and quantity
6. **Item page**: details, units or count, upcoming bookings
7. **People**: list, role, teams, login status; person page with shifts; **Teams** with their people and leaders
8. **Settings** (owner only), with the company calendar

**Employee (phone first)**

1. **My shifts**: "Needs your answer", then upcoming shifts by date
2. **Event**: own shifts first, each with Accept / Decline; then location with map link, event times, notes, all shifts with crew names, equipment list
3. **My team** (team leaders only): the team's events; per event its shifts, and the team's people on them
4. **Profile**: own details, password, Google sign-in and calendar, notifications on this device, install steps, sign out

Shared: sign in, accept invitation, reset password.

## 8. Out of scope for v1

Phases show likely order, not a promise.

| Phase | Feature |
|---|---|
| **2: daily use** | Reminders; changing one's own sign-in email with a confirmation link; reason when declining; gear check-out and check-in, with barcode or QR labels; equipment photos; import from a spreadsheet; copy an event; saved locations; calendars other than Google's; printable packing list |
| **3: deeper planning** | Kits (one entry adds a set of gear); employee availability and time off; "crew needed" numbers per shift; warning when travel time between two shifts is short; repair log; hired-in gear from other suppliers; a screen to browse the change log (changes are already recorded in v1) |
| **4: business** | Customers, quotes, invoices and prices; hours and pay; reports |
| **5: SaaS** | Public signup, plans and billing; one login in several companies; company branding; support tools |

Not planned: a separate app in the app stores, chat, route planning.

## 9. Defaults we chose

Used throughout this document unless the owner says otherwise.

1. Three roles: owner, manager, employee. Managers do everything except settings and managing owners or managers.
2. New events start as tentative. A confirmed event cannot go back to tentative; it can be cancelled and restored.
3. "Close to the event" means: the person's shift starts within 48 hours. The owner can change the number.
4. A cancellation or a changed shift time sends an SMS however far ahead it is. A changed location, or being taken off a shift, never does.
5. Messages are sent at any hour, day or night.
6. When a whole event moves, its shifts and own gear times move by the same amount unless the manager changes them in the form. Gear already out, and shifts already started, stay.
7. A changed shift time cancels earlier acceptances of that shift, even for a small change. Changing only the event's own times tells and asks nobody.
8. Own gear times may lie outside the event's gear times, and a shift may too.
9. Crew are considered busy only during their shifts. Travel time is not included.
10. Employees do not see tentative events at all, except team leaders those of their team.
11. Crew may see each other's names and shifts on a shared event, but not contact details.
12. Default preparation and return time is 0 until the owner sets it.
13. Hired-in gear is rare. Until phase 3, add it as temporary inventory and retire it afterwards.
14. Employees who log in have an email address. The company has a phone number that crew can call, a domain name, an email-sending account and a paid SMS account.
15. English only at launch. Macedonian can be added later as one translation file. SMS texts use the Latin alphabet, because one Cyrillic letter cuts an SMS from 160 to 70 characters; a Cyrillic event name is still sent as typed.
16. The size figures in section 5 are estimates, not figures given by the owner.
17. If an event is called off while its gear is out, it stays on the calendar as "Called off", marked "Gear still out", and holds that gear until it is back.
18. An urgent message that has reached a person on no channel after 10 minutes is shown to managers, so that someone can call.
19. No single line or stock count is above 100,000 pieces.
20. A team can have several leaders. A manager limited to teams sees no events without a team.
