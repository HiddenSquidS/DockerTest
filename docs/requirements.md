# Event and equipment management app: requirements (v1)

Status: draft for the owner's review. Nothing is built yet.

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
| Manage employees and assign them to events | FR-ACC, FR-CREW |
| Attach equipment from the inventory to events | FR-EQP |

**v1 is successful when** the owner can plan a real event from start to finish (create it, add gear, assign crew, get answers) and an employee can answer from a phone, without a spreadsheet or a phone call.

### Terms

| Term | Meaning |
|---|---|
| Item | A kind of equipment, for example "Shure SM58" or "XLR cable 10 m" |
| Unit | One physical piece of a unit-tracked item, with its own serial number and condition |
| Bulk item | An item tracked only as a total count |
| Gear out / gear back | When equipment leaves stock and when it can be used again |
| Reservation window | From gear out to gear back. Always contains the event itself. |
| Open event | Not cancelled, and its gear-back time has not passed. Includes an event that is running now. |
| Closed event | Its gear-back time has passed (BR-15) |

## 2. Roles and permissions

Every person in a company has one role. A person can exist **without a login**, for example an occasional helper. Owners and managers can also be assigned to events.

| Action | Owner | Manager | Employee |
|---|:-:|:-:|:-:|
| Edit company settings | Yes | No | No |
| Add, edit, invite, deactivate **employees** | Yes | Yes | No |
| Add, edit, invite, deactivate **owners and managers**; change roles | Yes | No | No |
| View and manage inventory | Yes | Yes | No |
| View all events; create, edit, cancel, restore | Yes | Yes | No |
| Attach equipment, assign crew, override a crew overlap | Yes | Yes | No |
| Record an answer on someone's behalf | Yes | Yes | No |
| View events they are assigned to, with the equipment list | Yes | Yes | Yes |
| Accept or decline their own assignment | Yes | Yes | Yes |
| See names of others on the same event (not phone or email) | Yes | Yes | Yes |
| Edit own name, phone, password | Yes | Yes | Yes |
| Check gear in or out | Not in v1 | Not in v1 | Not in v1 [D] |

## 3. Functional requirements

Everything here is in v1. "Manager" means owner or manager unless stated otherwise.

### 3.1 Company and access

**FR-ACC-1 Company ownership of data [D].** Every business record belongs to exactly one company.
- An automated test with two companies shows that no page, search, or guessed record ID lets a user of company A read or change data of company B.
- An event in A cannot reference a person or equipment from B, even if the application code has a bug: the database refuses it.

**FR-ACC-2 Company setup without public signup [D].** A company and its first owner are created by a command on the server.
- No public page creates a company. There is no billing.

**FR-ACC-3 Invite a person [A].** A manager sends an email invitation, or copies the invitation link to send another way.
- The link works once and expires after 7 days. Sending a new one, or changing the person's email, cancels the old one.
- If the invitation email cannot be sent, the manager sees that at once and can copy the link instead.
- Accepting it connects the login to the existing person record, so past and future assignments are kept.
- One email address can have only one login on the server. An invitation to an address that already has one is refused when it is accepted, with a message to contact the company.

**FR-ACC-4 Sign in, sign out, reset password [A].** Email and password.
- A reset link works once and expires after 1 hour. The page does not reveal whether an email has an account.
- Resetting the password signs the person out on all devices.
- Changing a person's email in the app changes where notifications go, not the address they sign in with. In v1 the sign-in address is changed by a server command.

**FR-ACC-5 Role enforcement [A].** The permission matrix is enforced on the server.
- Calling a forbidden action directly, bypassing the screen, is refused.

**FR-ACC-6 Company settings [A].** Name, default time zone, and default preparation and return time in minutes (both start at 0).
- Changing a default affects only events created afterwards.

### 3.2 Inventory

**FR-INV-1 Manage items [U].** A manager creates, edits, finds, archives and restores items.
- Required: name, group (**Musical** or **Miscellaneous**), and tracking method. Optional: category, brand, model, notes.
- Categories (for example "Guitars", "Cables") are the company's own list.

**FR-INV-2 Tracking method chosen per item [D].** Individual units, or bulk count.
- The method can be changed only while the item has no units and has never been booked. After that, archive the item and create a new one.

**FR-INV-3 Individual units [D].** Each unit has an asset label unique in the company, plus an optional serial number, a condition (good, worn, damaged) and notes.
- Each unit has a status: **in service**, **out of service** (repair or missing, with a note) or **retired**.
- Condition is information only. Status decides whether the unit can be booked.
- Several units can be added in one step.

**FR-INV-4 Bulk count [D].** A bulk item has one whole number: the usable quantity owned. Zero is allowed.

**FR-INV-5 Find items [A].** Search by name, brand, model, asset label or serial number. Filter by group, category and unit status.

**FR-INV-6 See an item's bookings [A].** The item page lists current and future bookings with event, window and unit or quantity.

**FR-INV-7 Keep history [A].** Items and units that were ever booked are archived or retired, never deleted.

### 3.3 Events

**FR-EVT-1 Schedule an event [U].** Required: name, location, start and end date and time.
- Location is a place name plus an optional address. The address opens in the phone's map app.
- Optional: gear-out time, gear-back time, notes (labelled "Visible to crew"). Crew see the gear-out and gear-back times too.
- An event can last past midnight or several days.

**FR-EVT-2 Time zone [A].** Each event has its own time zone, starting from the company default. Times are always shown in the event's zone, and the zone is named if the viewer's device uses another.
- A local time that does not exist because clocks go forward is refused. A time that occurs twice because clocks go back asks which one is meant.
- Changing an event's zone keeps the local times as entered (18:00 stays 18:00). The real moment moves, so it counts as a time change (BR-6, BR-13).

**FR-EVT-3 Save an incomplete event [A].** An event can be saved with no gear and no crew.

**FR-EVT-4 Edit and reschedule [A].** Follows BR-6 (gear) and BR-13 (crew).
- When the event start moves, gear out moves by the same amount; when the event end moves, gear back does. The form shows the new gear times before saving, and the manager can change them.
- If two managers edit the details of the same event (name, location, times, notes) at once, the second save is refused with a message to reload. Nothing is silently overwritten. Adding gear or crew, or an employee answering, does not cause this refusal.

**FR-EVT-5 Cancel and restore [A].** Follows BR-7 and BR-8. Events are never deleted.

**FR-EVT-6 Browse events [A].** An upcoming list (open events, including those running now), a past list (closed events) and a month view, with search by name or location. An event lasting several days appears on each of its days in the month view. Cancelled events are hidden unless requested.

**FR-EVT-7 "Needs attention" list [A].** Open events, soonest first, with any of these causes:

| Cause | Leaves the list when |
|---|---|
| Unanswered assignment | It is accepted, or the person is removed |
| Declined assignment | It is accepted, or the person is removed (normally after a replacement is assigned) |
| Crew overlap nobody has confirmed (BR-11) | A manager confirms it, or the overlap ends |
| Booked unit that is out of service | The unit is swapped, removed or back in service |

- Crew causes also leave the list when the event ends. Nothing can be dismissed without one of these steps.

### 3.4 Crew

**FR-CREW-1 Manage employees [U].** Create, edit, deactivate and reactivate. Required: name. Optional: email, phone, notes (managers only). Email is required to invite.

**FR-CREW-2 Assign people to an event [U].** One or more people, each with an optional role on the event such as "Sound" (free text).
- A person appears at most once per event. Inactive people cannot be assigned.
- Every new assignment starts as **pending**.

**FR-CREW-3 Accept or decline [D].** An employee answers their own assignment on the PWA, and can change the answer until the event ends. A declined event stays visible to them, marked "Declined", until then.
- The manager sees the state (pending, accepted, declined) and when it changed.
- If the times changed after the employee opened the page, the answer is refused and the new times are shown.

**FR-CREW-4 Answer on someone's behalf [A].** A manager can record accepted or declined, for people without a login or who replied by phone. The event shows who recorded it.

**FR-CREW-5 Overlap warning [A].** Follows BR-11.
- The manager sees the clashing event's name and times, and can go ahead after confirming. Who confirmed, and when, is stored.
- The overlap stays marked on both events while it exists, also after it is confirmed.

**FR-CREW-6 Remove or ask again [A].** Until the event closes, a manager can remove a person from it. Until the event ends, a manager can set a declined assignment back to pending.

### 3.5 Equipment on events

**FR-EQP-1 Attach equipment from the inventory [U].** Managers pick items for an open event. The picker shows what is free in that event's window, for example "3 of 5 free". Units that are out of service or retired are in neither number.

**FR-EQP-2 Attach units [D].** The manager picks specific units, or enters a number and the app picks free units, which can be swapped.
- A booking always names actual units, never just "any two".

**FR-EQP-3 Attach bulk quantity [D].** One line per item per event, with a whole number of at least 1.

**FR-EQP-4 No overbooking [A].** The database refuses any change that would break BR-2 or BR-3.
- 20 different events with overlapping windows request the same unit at the same moment: exactly 1 succeeds.
- 20 different events with the same window each request 1 piece of a bulk item with 10 in stock at the same moment: exactly 10 succeed.
- In repeated tests where bookings race with a reschedule, a restore, a reduction of the count, a retirement or an archiving, BR-2, BR-3, BR-9 and BR-10 still hold afterwards.
- The refusal names the item and the event that holds it.

**FR-EQP-5 Equipment list for crew [D].** Employees see item names, asset labels and quantities for their events, read-only.

### 3.6 Notifications

**FR-NOT-1 Emails [A].** Sent only to active people with an email address, and never about an event that has already closed (BR-15). A person without a login gets the details and is asked to reply to the company, not a link to a page they cannot open.

| Trigger | Who gets it |
|---|---|
| Assigned, or asked again | The employee |
| Any event time changed | Pending and accepted crew, with old and new times |
| Location changed | Pending and accepted crew |
| Event cancelled or restored | Pending and accepted crew |
| Removed from an event | The employee, unless they had declined |
| Employee declined in the app (not when a manager records it) | The manager who assigned them, or all owners if that person is no longer an active owner or manager |

- Changes to the gear list or notes, and acceptances, do not send email. They are visible in the app.
- A failed email never blocks or undoes the change. It is retried for 24 hours, then shown to managers as "not delivered" beside that person on the event page.

**FR-NOT-2 In-app signals [A].** Employees see "Needs your answer" at the top of their home screen, marked "time changed" where relevant. Managers use "Needs attention" (FR-EVT-7). There is no separate inbox in v1.

### 3.7 PWA

**FR-PWA-1 Installable [U].** The app can be added to the home screen on Android and iPhone and opens full screen. It is the same application as the website, not a second product.
- iPhone has no automatic install prompt in Safari, so the app shows short "Add to Home Screen" steps. They say that the installed app may ask the person to sign in once more.

**FR-PWA-2 Fits a phone [U].** All employee screens work at 360 px width. Manager screens are designed for desktop and remain usable on a phone.

**FR-PWA-3 Read assigned events offline [A].** See section 6.

**FR-PWA-4 Updates [A].** A new version loads the next time the app is opened. A form being filled in is never reloaded without asking.

## 4. Business rules

### Availability

**BR-1 Reservation window.** Gear out <= event start < event end <= gear back. If not entered, gear out and gear back come from the company's default minutes. All gear on an event shares one window. Gear back cannot be earlier than the moment of saving.

**BR-2 Unit availability.** A unit can be newly booked for a window only if it is in service, its item is not archived, and no other non-cancelled event books it in an overlapping window.

**BR-3 Bulk availability.** At **every moment** in the window from now on, the quantities booked by all non-cancelled events must not exceed the usable quantity. An archived bulk item cannot be newly booked.
- It is the peak that counts, not the sum of all overlapping bookings. *Example: stock 10. Event A uses 6 from 09:00 to 12:00 and B uses 6 from 13:00 to 16:00. Event C, 09:00 to 16:00, can take 4, because the peak already booked is 6, not 12.*

**BR-4 Back-to-back is allowed.** The start of a window is included and the end is not. Gear back at 18:00 can go out on another event at 18:00. One minute of overlap is a conflict. Travel or cleaning time must be put into the preparation or return time.

**BR-5 What reserves gear.** Every non-cancelled event reserves its gear as soon as the gear is attached. There is no draft or tentative status. Crew answers have no effect on gear.

### Changes to events

**BR-6 Rescheduling with gear attached.** All or nothing.
- The new window is checked for every attached unit and quantity, ignoring the event's own current booking. If all fit, times and bookings change together.
- If anything conflicts, **nothing changes**. The manager sees each conflicting item, the event holding it and its window, and then picks another time or first removes or swaps that gear. The app never drops gear by itself.
- Units already out of service do not block a reschedule, but stay flagged (BR-9).
- The app also checks the crew for overlaps in the new window (BR-11) and shows them before saving.

**BR-7 Cancelling.** Gear is released immediately. If gear-out time has already passed, the app first warns that the gear may still be away, and suggests ending the event early and setting a realistic gear-back time instead (BR-15). Gear and crew lists stay visible for reference. Crew are notified, can no longer answer, and see "Cancelled" until the event's end time. An event whose gear-back time has passed cannot be cancelled.

**BR-8 Restoring.** Allowed until gear-back time. Gear is checked as a new booking (BR-2, BR-3), all or nothing. The manager can remove conflicting gear from the cancelled event and try again; no other edits are possible while cancelled. Accepted crew return to pending; declined crew stay declined. An event postponed past its old gear-back time cannot be restored; create a new one.

**BR-9 A unit goes out of service with bookings ahead.**
- The change is always allowed, because it records a fact. The manager first sees the affected current and future events.
- Those bookings stay, are marked "needs replacement" and appear in "Needs attention". The app does not swap units by itself.
- No new bookings are possible while it is out of service, whatever the date. Returning it to service removes the marks.
- **Retiring** a unit or archiving an item is refused while an open event books it. Replace or remove those bookings first.
- **Replacing gear on an event that is already running.** The replacement must be free for the event's whole window, including the part already past. *Example: the mixer fails on Saturday of a Friday-to-Sunday festival. A spare that was on another job until Saturday morning is refused.* In that case the manager creates a second event, for example "Festival: replacement mixer", from now until gear back, and books the spare there. This is a known v1 limit.

**BR-10 Reducing a bulk count.** Refused if the new number is below the highest quantity booked at any moment from now on. The message gives that minimum and the events involved. *Example: 50 cables owned, 45 booked at the peak. 45 is accepted, 44 is refused until a booking is reduced.* Past bookings do not count. Increasing is always allowed.

### Crew

**BR-11 Double-booked person.** A warning, never a block. It applies when a person's pending or accepted assignments are on non-cancelled events with overlapping reservation windows, because crew normally handle preparation and return. Back-to-back is not an overlap. It is also checked when an event is rescheduled or restored. Declined assignments do not count.
- A confirmation covers that person on those two events. It lapses if the window of either event changes.
- An overlap can also appear without a manager present, when an employee changes a declined answer to accepted. The answer is saved, and the overlap goes to "Needs attention" for a manager to confirm or solve.

**BR-12 Deactivating a person.**
- The manager first sees the person's assignments on events that have not ended, including cancelled events that could be restored, and confirms.
- Those assignments become **declined**, recorded as made by that manager. The gap therefore shows in "Needs attention". Events that have ended are unchanged.
- Their sign-in and any unused invitation link stop working at once, and all sessions end. The record and history are kept. Reactivating does not bring old answers back.
- A company always keeps at least one active owner with a login. Deactivating or demoting the last one is refused.

**BR-13 Event times change after people accepted.**
- If event start, event end, gear out or gear back changes, and the old or the new event start is still in the future, every accepted assignment returns to **pending** and the person is asked again. An old yes never counts for new times.
- Declined stays declined; the manager can ask again. Pending stays pending.
- If the event is already running and stays running (for example it ends later than planned), time changes notify people but do not reset answers. *Example: an event due to start at 18:00 is postponed at 18:30 to next week. The new start is in the future, so everyone is asked again.*
- A location change notifies people but keeps acceptances.

**BR-14 Incomplete crew.** The app shows how many are accepted, pending and declined. v1 has no "crew needed" number, so it cannot say that too few people were assigned.

### Past events

**BR-15 Closing.** Once gear-back time passes, times, gear and crew become read-only; notes stay editable. Until then, a manager can move gear back earlier to free gear (not before now, and not before the event end, which can be moved earlier too), or later if no other booking is in the way.

**BR-16 No return tracking.** v1 assumes gear is back at gear-back time. If it is late, the manager extends the time or sets the unit out of service.

## 5. Non-functional requirements [A]

| ID | Area | Requirement |
|---|---|---|
| NFR-1 | Size | Tested at launch with one company of 50 people, 2,000 items, 5,000 units and 1,000 events a year, with 20 people using it at once. Load tests with many companies belong to phase 5 |
| NFR-2 | Speed | In a load test at that size on the NFR-3 server, 95% of server responses take under 500 ms, including the availability check. The employee home shows its events within 3 s in a mid-range phone test limited to 10 Mbit/s and 100 ms delay |
| NFR-3 | Hosting [D] | Self-hosted with Docker on one server with 2 CPU cores and 4 GB memory. One documented command to start, one to update |
| NFR-4 | Uptime | Target 99.5% a month (about 3.6 hours down). An update may cause up to 5 minutes of downtime |
| NFR-5 | Backup | Automatic daily database backup, a copy kept off the server, 14 days retained. At most 24 hours of data lost; restored within 4 hours. A test restore passes before launch |
| NFR-6 | Security | HTTPS only (a PWA needs it too). Passwords at least 12 characters and stored hashed. Sign-in limited to 10 failed tries per account per 15 minutes. Sessions end after 30 days without use |
| NFR-7 | Personal data | Store only name, email, phone and notes on people. Never written to logs. A documented server command removes a former employee's personal details but keeps event history |
| NFR-8 | Devices | Computers: latest two versions of Chrome, Edge, Firefox and Safari. iPhone: Safari on iOS 16.4 or later. Android: latest two versions of Chrome |
| NFR-9 | Accessibility | WCAG 2.1 AA for main tasks. Phone buttons at least 44 x 44 px. State never shown by colour alone |
| NFR-10 | Language | English at launch. All interface text in translation files; dates and numbers formatted by locale |
| NFR-11 | Traceability | Events, bookings and assignments store who created and last changed them, and when |
| NFR-12 | Monitoring | A health check address, and an error log the operator can read. Emails leave within 2 minutes under normal conditions |

## 6. Offline behaviour of the PWA [A]

| Situation | Behaviour |
|---|---|
| Employee opens the app with no signal | All their upcoming events open, including ones never opened before, with times, location, notes, equipment list and crew names. The app saves all of these each time it opens with a connection |
| Showing saved data | A clear banner: "Offline. Last updated 14:05", with the date if it was not today |
| Accept or decline offline | Button disabled with "Connect to answer". Answers are **not** queued, since the event may have changed |
| Past events, inventory, manager screens | Need a connection |
| Signal returns | Data refreshes by itself and the banner disappears |
| Sign out, or access removed | Saved data is deleted at sign-out, or at the next contact with the server if access was removed. It is never shown when older than 14 days |

The phone's system can clear saved data to free space, so offline reading is a convenience, not a guarantee.

*Test: with two assigned events, open the app online and stay on the home screen until it has loaded. Switch on airplane mode and reopen the app. Both events and their gear lists are readable and answering is disabled.*

## 7. Main screens

**Owner and manager (desktop first)**

1. **Home**: "Needs attention", then the next events
2. **Events**: upcoming and past lists, month view
3. **Event page**: details and times; equipment with a picker showing what is free; crew with answers. Everything about one event is on this page
4. **Inventory**: searchable list with group, category and quantity
5. **Item page**: details, units or count, upcoming bookings
6. **People**: list, role, login status; person page with assignments
7. **Settings** (owner only)

**Employee (phone first)**

1. **My events**: "Needs your answer", then upcoming events by date
2. **Event**: times, location with map link, notes, equipment list, crew names, and Accept / Decline always in reach
3. **Profile**: own details, password, install steps, sign out

Shared: sign in, accept invitation, reset password.

## 8. Out of scope for v1

Phases show likely order, not a promise.

| Phase | Feature |
|---|---|
| **2: daily use** | Push notifications and reminders; changing one's own sign-in email with a confirmation link; reason when declining; gear check-out and check-in, with barcode or QR labels; equipment photos; import from a spreadsheet; copy an event; saved locations; calendar feed; printable packing list |
| **3: deeper planning** | Kits (one entry adds a set of gear); separate times per person or per item; employee availability and time off; "crew needed" numbers; repair log; hired-in gear from other suppliers; a screen to browse the change log (changes are already recorded in v1); draft or tentative events |
| **4: business** | Customers, quotes, invoices and prices; hours and pay; reports |
| **5: SaaS** | Public signup, plans and billing; one login in several companies; company branding; support tools |

Not planned: a separate app in the app stores, chat, route planning.

## 9. Assumptions to confirm

Used throughout this document unless the owner says otherwise.

1. Three roles: owner, manager, employee. Managers do everything except settings and managing owners or managers.
2. Every planned event is firm enough to block gear, and assigning someone emails them right away.
3. Everyone and everything on an event shares the same times. If a festival needs some gear or people on one day only, plan that day as a separate event; otherwise they count as busy for the whole festival.
4. A changed time cancels earlier acceptances, even for a small change.
5. Crew are considered busy during preparation and return, not only during the event.
6. Crew may see each other's names on a shared event, but not contact details.
7. Default preparation and return time is 0 until the owner sets it.
8. Hired-in gear is rare. Until phase 3, add it as temporary inventory and retire it afterwards.
9. Employees who log in have an email address, and the company has a domain name and an email-sending account.
10. English only at launch.
11. The size figures in section 5 are estimates, not figures given by the owner.
