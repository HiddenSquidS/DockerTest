# Operations guide

How to put Backline on a server, keep it running, and what to do when something fails. You need no programming, only patience: type each command as it stands, read what it answers, and go on only when it looks right. Words in CAPITALS such as `YOUR-DOMAIN` are yours to replace.

**Contents:** [1 What you need](#1-what-you-need) · [2 Domain](#2-domain) · [3 First images on GitHub](#3-first-images-on-github) · [4 Server](#4-server) · [5 Email](#5-email) · [6 Backup storage](#6-backup-storage) · [7 Settings](#7-settings) · [8 Start and first company](#8-start-and-first-company) · [9 SMS](#9-sms) · [10 Phone test](#10-phone-test) · [11 Monitoring](#11-monitoring) · [12 Update](#12-update) · [13 Backup and restore](#13-backup-and-restore) · [14 When messages do not leave](#14-when-messages-do-not-leave) · [15 Other problems](#15-other-problems) · [16 Launch checklist](#16-launch-checklist) · [17 Google sign-in and calendars](#17-google-sign-in-and-calendars)

## 1 What you need

| What | Notes |
|---|---|
| A domain name | For example `example.com`; the app gets its own address, such as `crew.example.com` |
| A server | Ubuntu 24.04, 2 CPU cores, 4 GB memory, 40 GB disk, with a public address. **Ask first whether outgoing email ports (587 or 465) are open**: some hosts block them |
| An email-sending account | Any provider that offers SMTP. An ordinary mailbox usually has low limits |
| Storage for backups, at another company than the server | Any storage that speaks "S3" |
| A monitoring account | One that checks web addresses, and one that raises an alarm when a nightly job does *not* report. Many services do both |
| A Google account for the company | Optional, for "Sign in with Google" and Google Calendar (section 17). Free |
| An SMS account | Optional, can come later. Start early: registering the sender name can take weeks |
| The GitHub account that holds the code | It builds the versions the server downloads |

Keep a **password safe** ready. By the end it holds: the server login, the file `.env`, and the logins of all accounts above.

## 2 Domain

At your domain company, add a DNS record of type **A**: name `crew`, value the IP address of the server. Add **AAAA** only if the server has an IPv6 address that works. After a while this shows the server's address:

```
nslookup crew.example.com
```

Certificates for HTTPS are fetched and renewed automatically, but only once this works.

## 3 First images on GitHub

Do this once, in the repository on github.com.

1. Bring the code into the `main` branch, because only that branch becomes a version. If `main` holds little more than a README, the code still waits in another branch: open **Pull requests → New pull request**, with `main` as "base" and the other branch as "compare". Create it, wait until its check is green, and choose **Merge pull request**.
2. Open **Actions**. Each change to `main` is tested, and then becomes a new version, which usually takes less than half an hour. All parts must be green.
3. On the account's **Packages** page there are now two packages: one named like the repository and one ending in `-backup`. Leave them **private**.
4. The server needs a token to download them: **Settings (of your account) → Developer settings → Personal access tokens → Tokens (classic)**, with only `read:packages` ticked. Note when it expires: after that, updates fail until you sign in on the server with a new one.

## 4 Server

Sign in as root (`ssh root@SERVER-ADDRESS`). Then, one block at a time:

```
apt update && apt upgrade -y && apt install -y unattended-upgrades openssl cron nano
curl -fsSL https://get.docker.com | sh
ufw allow OpenSSH && ufw allow 80/tcp && ufw allow 443 && ufw --force enable
```

The app lives in one folder. Use the image name in small letters, such as `ghcr.io/your-account/your-repository`:

```
mkdir -p /opt/backline && cd /opt/backline
docker login ghcr.io -u YOUR-GITHUB-NAME
docker run --rm --user root --volume "$PWD:/server" ghcr.io/YOUR-ACCOUNT/YOUR-REPOSITORY:latest cp -r server/. /server/
bash setup.sh ghcr.io/YOUR-ACCOUNT/YOUR-REPOSITORY
```

`docker login` asks for a password: paste the token of section 3, step 4. `setup.sh` makes the settings file `.env` with random passwords and the keys for push messages, and plans the nightly backup.

**Every command from here on is typed in `/opt/backline`.**

## 5 Email

1. At the email provider, add your domain as a sender. It shows some DNS records to add at your domain company:
   - **SPF** (type TXT, starts with `v=spf1`) says who may send for you. A domain may have only one: if there is one already, add the provider's `include:` part to it.
   - **DKIM** (type TXT or CNAME) signs each email.
   - **DMARC** (type TXT, name `_dmarc`): begin with `v=DMARC1; p=none; rua=mailto:YOUR-ADDRESS`. When all has gone well for a few weeks, change `none` to `quarantine`.
2. Wait until the provider shows the domain as verified. Without these records, messages land in spam.
3. Switch off "click tracking" and "open tracking" if the provider has them. They rewrite the links in emails, and invitation and password links are secret.
4. Note the SMTP server name, port, user name and password.
5. **Emails that come back.** The app sees only that the provider took an email. If the address turns out wrong later, the app still shows it as delivered. So switch on the provider's alert for bounced emails, or make `MAIL_FROM` a mailbox that someone reads. Try it once with an address that does not exist, and look at the provider's list of bounces every week. Correct a wrong address on the person's page.

## 6 Backup storage

Create a private "bucket" and an access key that can only use this bucket. Note four things: the address of the storage, the bucket name, the key and its secret.

In the monitoring account, create a check for a job that runs **once a day**, with a few hours of grace, and note its address (section 11).

## 7 Settings

Open the file with `nano .env`. Save with Ctrl+O and Enter, leave with Ctrl+X. Put values with special characters in single quotes.

| Setting | Value |
|---|---|
| `DOMAIN` | `crew.example.com`, without `https://` |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD` | From section 5. Port 587, or 465 |
| `MAIL_FROM` | `'Your Company <crew@example.com>'`, an address at the verified domain |
| `VAPID_SUBJECT` | `mailto:` and an email address that you read. Apple and Google write there if something is wrong |
| `RESTIC_REPOSITORY` | `s3:https://STORAGE-ADDRESS/BUCKET-NAME` |
| `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` | Key and secret of the backup storage, whichever company it is |
| `BACKUP_PING_URL` | Address of the daily check. It is called after a good backup, and with `/fail` at the end after a failed one |
| `SMS_PROVIDER` | Leave `off` for now |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Leave empty for now: section 17 |

Leave what `setup.sh` filled in. **Now copy the whole file into your password safe** (`cat .env` shows it), and again after every change. Without `RESTIC_PASSWORD` no backup can be read, by anyone. Without the `VAPID` keys everyone has to turn on notifications again.

## 8 Start and first company

```
docker compose up -d --wait
```

The first start takes a few minutes. It is good when every line ends in `Healthy`, `Started` or `Exited`. Then `https://YOUR-DOMAIN/health` shows `ok` in a browser. If not, see section 15.

Create the company and its first owner. The questions have a suggestion in brackets; Enter accepts it:

```
docker compose run --rm migrate node create-company.mjs
```

It ends with a password. Open `https://YOUR-DOMAIN`, sign in with the owner's email and this password, and change it in your profile. Then fill in the company settings, above all the phone number for crew: it stands in every message.

Two last things now, not later:

```
docker compose run --rm backup
```

It must end in `Backup done.` And test the email: sign out, choose "Forgot your password?", and check that the message arrives, not in spam.

## 9 SMS

SMS is sent only for urgent changes, close to the shift. The app is prepared for **Infobip**. The way it talks to Infobip was written from the documentation and has not been tried with a real account yet, so do the test at the end of this section with care.

1. Open an account, prepaid. Switch off automatic top-up, set an alert for a low balance, and allow **only the countries where your crew have numbers** (North Macedonia, +389).
2. Register the **sender name**, up to 11 letters without accents, such as your company name. For North Macedonia sources disagree on whether this is required. Plan for it: have the company registration papers ready and expect 14 to 21 working days. General names like INFO are refused. Ask the provider also:
   - Is the sender name accepted by all networks in the country?
   - What does one part cost, and is there a monthly fee?
   - Is an opt-out line needed in work messages to your own staff?
3. Create an API key that may only send SMS. Note it and your personal "base URL" (like `abc123.api.infobip.com`).
4. Set up the delivery reports for the address `https://YOUR-DOMAIN/api/sms/report`, with **signing (HMAC, SHA-256) switched on**. The secret is a long random text: `openssl rand -hex 32` makes one.
5. In `.env`: `SMS_PROVIDER=live`, `SMS_SENDER`, `SMS_BASE_URL` (without `https://`), `SMS_API_KEY`, and the secret as `SMS_REPORT_SECRET`. Then `docker compose up -d --wait`.
6. Test: create an event for tomorrow, put yourself on a shift with your own phone number, and confirm the event. The SMS should arrive within two minutes. Then do the same with a number that does not exist: after some minutes the event page must show that this SMS failed. If it stays "sent", the reports do not arrive: check step 4 and `docker compose logs worker web`.

One SMS has 160 characters, or 70 when it contains Cyrillic letters. The app shortens long event names, so that a message is one part, or two with Cyrillic.

## 10 Phone test

Do this with a real iPhone and a real Android phone before the crew gets the app, and again after a big update of the phones. Use a test employee with a login.

| Step | iPhone (iOS 16.4 or later, in Safari) | Android (Chrome) |
|---|---|---|
| 1. Open the invitation from the email, choose a password | | |
| 2. Install: iPhone "Share → Add to Home Screen"; Android "Install app" in the menu | | |
| 3. Open it **from the new icon**. On an iPhone it may ask you to sign in again; that is normal | | |
| 4. Turn on notifications in the app and allow them | | |
| 5. In the office, confirm an event with this person. A notification appears within 2 minutes, also with the phone locked | | |
| 6. Tap it: the right event opens. Tap "Accept"; the office sees it | | |
| 7. Change the shift time: a new notification with the new time; the app asks again | | |
| 8. Airplane mode: open the app. The next events are there, with the time of the last update | | |
| 9. Cancel the event: a notification says so | | |
| 10. Sign out: notifications stop, and no events are left without a connection | | |

If an iPhone user once tapped "Don't Allow", the app cannot ask again: iPhone Settings → Notifications → the app.

## 11 Monitoring

Set up these three alarms. They should reach a phone, not only a mailbox: when email is broken, an email alarm does not arrive.

| What | How | Meaning of an alarm |
|---|---|---|
| `https://YOUR-DOMAIN/health` | Every minute, expects status 200 | The app or the database is away: section 15 |
| `https://YOUR-DOMAIN/health/messages` | Every minute, expects status 200 | Messages have been waiting for more than 5 minutes: the worker is stopped, an account is refused or a provider is not reached: section 14 |
| The nightly backup | Reports by itself (`BACKUP_PING_URL`) | There is no backup of last night: section 13 |

After you have corrected a setting, `/health/messages` stays at 503 until the waiting messages have left, which can take an hour. It does not see a message that was refused for good, or that a provider keeps putting off. Therefore **once a week**, and whenever someone misses a message, look at the error log. No answer is good:

```
docker compose logs --since 168h web worker | grep -E '"level":(40|50)|⨯'
```

Section 14 explains the word after `"code":`. A single `email_550` is one wrong address; the same code many times is a fault. Lines without a code, or with ⨯, come from the app itself: if they come back, send them to the programmer.

**Once a month:** free disk space (`df -h /`, below 80%), the SMS balance, and waiting system updates (`apt update && apt upgrade`, then `reboot` at a quiet time; the app starts by itself).

Names, email addresses and phone numbers never stand in the logs. You may send them to a programmer. Never send `.env`.

## 12 Update

```
bash update.sh
```

It makes a backup, downloads the newest version, restarts the app and waits until it is healthy. The app is away for less than a minute. Do it at a quiet time, then open the app and check `https://YOUR-DOMAIN/health/messages`. If the backup fails, the update stops, and nothing has changed.

**To go back to an earlier version:** find its tag on the Packages page on GitHub, such as `sha-1a2b3c4` or `1.2.0`. Write it in `.env` as `TAG=sha-1a2b3c4` and run `docker compose up -d --wait`. If the newer version had changed the database, the old one may not work with it: then also restore the backup that `update.sh` made (section 13). Everything entered since then is lost. Set `TAG=latest` again for the next update.

**After any change in `.env`:** `docker compose up -d --wait`. The database passwords are an exception: see section 15.

## 13 Backup and restore

A backup is made every night at 03:17 server time, encrypted. Kept are all backups of the last 3 days, and one a day for 14 days. What it said last is in `backup.log`. To make one now: `docker compose run --rm backup`.

**If the backup failed**, read `cat backup.log`. Correct what it names, then make a backup now; it must end in `Backup done.`

| What it says | What to do |
|---|---|
| `config file already exists` | The storage answers, but `RESTIC_PASSWORD` is not the one of these backups: put back the one from your safe |
| `repository is already locked` | Another backup is running, or one was cut off, for example by a restart. Try again after half an hour |
| Nothing, or an error with the address of the storage | The storage is not reached or refuses the key: check `RESTIC_REPOSITORY`, `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY`. It tries for up to half an hour before it gives up |
| `connection to server at "db"` | The database is away: section 15 |

**Restore on the same server.** Everything entered since the backup is lost.

```
docker compose run --rm backup restore.sh list
docker compose stop web worker
docker compose run --rm backup restore.sh
docker compose up -d --wait
```

The third line takes the newest backup. For another one, add its id from the list: `restore.sh 1a2b3c4d`. It shows from when the backup is and asks before it changes anything. If anything fails on the way, the database stays as it was.

**Restore on a new server**, when the old one is lost:

1. Do section 4, but **before** `bash setup.sh`, create `.env` with the copy from your password safe (`nano .env`, paste, save).
2. Point the domain to the new server (section 2).
3. ```
   docker compose up -d --wait db
   docker compose run --rm backup restore.sh
   docker compose up -d --wait
   ```
4. Sign in and look at the newest events. Tell everyone from when the data is.

Messages that were waiting at the moment of the backup and are not older than 24 hours are sent, possibly for the second time.

**Practise this before launch and every three months** on a spare server, and write down how long it took; the aim is under 4 hours. The copy holds the real crew and the keys to the real backups. So give it an address of its own, never start its `worker`, and never run `update.sh` or a backup there.

1. Add a DNS record such as `test.example.com` for the spare server (section 2). Leave the one of the real app as it is.
2. Do section 4, but stop before `bash setup.sh`. Create `.env` with the copy from your password safe, and change four lines before anything starts: `DOMAIN=test.example.com`, `SMTP_HOST=localhost`, `SMS_PROVIDER=off`, and `BACKUP_PING_URL=` with nothing behind it. Do not run `setup.sh`: it would plan the nightly backup.
3. ```
   docker compose up -d --wait db
   docker compose run --rm backup restore.sh
   docker compose up -d --wait web caddy
   ```
4. Open `https://test.example.com`, sign in and look at the newest events.
5. Delete the spare server and its DNS record.

## 14 When messages do not leave

**1. Is the worker running?**

```
docker compose ps -a
```

`worker` must say `Up`. If it says `Restarting`, a setting is missing or wrong; `docker compose logs --tail 20 worker` names it. If it is `Up` but messages wait, start it again: `docker compose restart worker`. Nothing is lost: what waited is sent now, unless it is older than 24 hours or no longer true.

**2. What does it say?**

```
docker compose logs --since 1h worker
docker compose exec db psql -U postgres -d eventapp -c "SELECT channel, status, last_error, count(*), max(n.created_at) AS newest FROM notification_deliveries d JOIN notifications n ON n.id = d.notification_id WHERE n.created_at > now() - interval '1 day' GROUP BY 1, 2, 3 ORDER BY 1, 2, 3"
```

| Code | Meaning | What to do |
|---|---|---|
| `email_535`, `email_530` | The email account refuses the user name or password | Correct `SMTP_USER` and `SMTP_PASSWORD` |
| `email_timeout`, or a word after `email_`, such as `email_econnrefused` or `email_enotfound` | The email server cannot be reached | Check `SMTP_HOST` and `SMTP_PORT`. Does the server host block email ports? |
| The same with `sms_` or `push_` | The server cannot reach the provider | Wait. If it lasts, check `SMS_BASE_URL` and the internet connection of the server |
| `email_550` and other numbers from 500, `email_address` | This address does not exist or refuses us | Correct the person's email. If it is everyone: check SPF and DKIM, or a limit at the provider |
| `sms_401`, `sms_403` | Wrong SMS key, or it may not send | New key in `SMS_API_KEY` |
| `sms_refused`, `sms_400` | The provider does not accept this SMS | Balance? Country allowed? Sender name registered? Number correct? |
| `sms_undelivered` | The phone was off for hours, or the number is wrong | Call the person |
| `sms_429`, `sms_500` to `sms_599`, the same with `push_`, and `email_` with a number from 400 to 499 | The provider is busy or has a fault | Wait: it is tried again |
| `push_401`, `push_403` | The push keys do not fit | Put back the `VAPID` keys from your safe |
| `..._unknown` | The provider did not answer. It was tried once more | Nothing, if it is rare |
| `unknown_...` | An earlier try got no answer, then this happened | See the code after `unknown_` |
| Codes beginning with `google_` | About sign-in with Google or calendars, not messages | Section 17 |
| `..._internal` | A fault in the app | Send the log to the programmer |
| `skipped` with `no_device`, `no_address`, `sms_off` | The person has no notifications turned on, no email or no phone, or SMS is off | Nothing is broken |
| `skipped` with `outdated`, `unknown_outdated`, `inactive` | It was no longer true or already said, or the person was deactivated | Nothing: this is intended |
| `failed` with `expired` | It waited longer than 24 hours | Tell the people yourself |

Failures are tried again after 1, 2, 5, 15 and 30 minutes, then every hour, for 24 hours. After you have corrected a setting (`docker compose up -d --wait`), waiting messages leave by themselves within the hour.

**3. Until it works again, call the crew.** Beside each person, the event shows "Email not delivered yet, the app keeps trying" from the first failure on. Emails with a password or invitation link are sent once only: if one fails, `docker compose logs web` shows `password reset email not sent` or `invitation email not sent` with a code from the table. Ask for a new link once it works.

## 15 Other problems

| What you see | What to do |
|---|---|
| The browser shows no page at all, or a certificate warning | Does `nslookup YOUR-DOMAIN` show this server? Are ports 80 and 443 open, also in the firewall of the host? `docker compose logs --tail 50 caddy` |
| "502" | `web` is not running: `docker compose ps -a`, then `docker compose logs --tail 50 web migrate` |
| `required variable ... is missing a value` | This setting is empty in `.env` |
| `migrate` stopped with an error during an update | The old data is untouched. Go back to the earlier version (section 12) and send the log to the programmer |
| `password authentication failed` | The database keeps the passwords from its first start. After changing them in `.env`: `docker compose up -d --wait db`, then `docker compose exec db bash /docker-entrypoint-initdb.d/01-roles.sh`, then `docker compose up -d --wait` |
| `denied` when downloading | The GitHub token has expired: new token (section 3, step 4), `docker login` again |
| The disk is full | `docker system prune --force`. **Never** add `--volumes`: that can delete the database |
| Everything is odd | `docker compose down`, then `docker compose up -d --wait`. **Never** `down -v`: `-v` deletes the database |

**Commands for one person.** They ask before they change anything:

| | |
|---|---|
| Remove a former employee's personal details; the event history stays. If their Google calendar was connected, wait a few minutes after deactivating them: the worker disconnects it first | `docker compose run --rm migrate node erase-person.mjs` |
| Change the email address that someone signs in with. If they used Google, it is disconnected: they sign in with their password, or choose a first one with “Forgot your password?”, and connect Google again in their profile | `docker compose run --rm migrate node change-login-email.mjs` |

Backups still hold the removed details until they are 14 days old. After restoring an older backup, remove them again.

## 16 Launch checklist

- [ ] `https://YOUR-DOMAIN` opens with a valid certificate, and the owner has changed the first password
- [ ] Forgot-password email arrives, not in spam, at Gmail and at one other provider
- [ ] Phone test passed on an iPhone and an Android phone (section 10)
- [ ] SMS test passed, also with a number that does not exist (section 9)
- [ ] The three alarms work: `docker compose stop worker`, confirm a test event, and wait for the alarm; then `docker compose start worker`
- [ ] A backup was restored on another server, in under 4 hours
- [ ] The newest `.env` is in the password safe, and a second person can open it

## 17 Google sign-in and calendars

Optional, and it can be done at any time. Without it the app works as before and shows no Google buttons. It takes about half an hour, once. Google moves its menus now and then, so a name may differ a little from what stands here.

Use a Google account that belongs to the company, not to one person: whoever has it can switch this off for everyone.

1. Open <https://console.cloud.google.com>, sign in, and create a **project**, for example "Backline".
2. Search for **Google Calendar API** at the top, open it and choose **Enable**. Leave this out if you only want the sign-in.
3. Open **Google Auth Platform** in the menu and fill in what it asks for:
   - **Branding**: the name your crew will see, your support address, and your main domain as an authorised domain: `example.com`, without `crew.` in front and without `https://`. Google refuses the longer address here.
   - **Audience**: **Internal** if your whole crew has accounts in your company's own Google Workspace. Otherwise **External**. Not "Personal": that is for one single account, and it cannot be changed later.
   - **Data Access**: add these scopes: `openid`, `.../auth/userinfo.email`, `.../auth/userinfo.profile`, and for the calendars `.../auth/calendar.app.created` and `.../auth/calendar.freebusy`.
4. **Clients → Create client**, type **Web application**. Under **Authorised redirect URIs** add exactly this, with your own address:
   ```
   https://YOUR-DOMAIN/api/google/callback
   ```
   Google then shows a **client ID** and a **client secret**. Copy both now into your password safe.
5. Open the settings on the server with `nano .env` and look for these two lines. If they are not there, because your `.env` is older, add them at the end. Put the two values behind them:
   ```
   GOOGLE_CLIENT_ID=
   GOOGLE_CLIENT_SECRET=
   ```
   Both or neither: with only one, the app does not start. Then `docker compose up -d --wait`, and copy the whole file into your password safe again. The sign-in page now has a Google button.
6. **Audience → Publish app**, if you chose External. Do not leave it at "Testing": only people on a list can use it then, and Google ends the calendar connections after 7 days.
7. Try it: connect Google in your own profile, sign out, and sign in with it. Then connect your calendar, put yourself on a shift of a confirmed event, and look at Google Calendar after a minute.

**The warning "Google hasn't verified this app".** Google shows it when an External app asks for permissions that it counts as sensitive, and then lets at most 100 people in, ever, until it has checked the app. **Data Access** shows whether the two calendar scopes are listed as sensitive for you. If they are, there are two ways:

- For a small crew: tell them that the warning is expected. They choose "Advanced", then "Go to ...".
- Otherwise ask for the check under **Verification Center**. It needs a public page about the app and a privacy policy on your domain, and can take some time.

Signing in with Google alone needs none of this.

**What the crew should know.** The app makes a calendar of its own in their Google account and cannot see or change any other. Seeing when someone is busy is a separate permission, which each person gives or not. It shows times only, never what the appointment is.

| What you see | What to do |
|---|---|
| `redirect_uri_mismatch` at Google | The address in step 4 differs from `https://YOUR-DOMAIN/api/google/callback`: check `https`, the domain and the end |
| "This did not work with Google" for everyone, after choosing an account | `docker compose logs --tail 50 web`, and look for a code beginning with `google_` in the table below. `google_invalid_client` means that `GOOGLE_CLIENT_ID` or `GOOGLE_CLIENT_SECRET` is wrong |
| "Google did not give the app permission for the calendar" | They left a box empty at Google. They try again and tick every box |
| "Access blocked" or `access_denied` for some people only | The app is still in "Testing" (step 6), or "Internal" and they are not in your Google Workspace |
| "Connect again" in someone's profile | They took the permission back at Google, or the app was in "Testing", or it did not run for half a year. They connect once more |
| Every calendar has to be connected again | `BETTER_AUTH_SECRET` was changed: the stored permissions cannot be read any more. Another reason to keep `.env` safe |
| Nothing arrives in the calendars | `docker compose logs --tail 50 worker`, and look for a code beginning with `google_` in the table below |

| Code in the log | Meaning | What to do |
|---|---|---|
| `google_invalid_grant` | This person's permission has ended, or can no longer be read | They choose "Connect again" in their profile. For everyone at once: see `BETTER_AUTH_SECRET` above |
| `google_insufficientPermissions`, `google_forbidden` | Google does not let the app into this calendar | The same. After `google_forbidden` the app makes a new calendar, and they can delete the old one at Google |
| `google_invalid_client`, `google_deleted_client`, `google_disabled_client` | Google does not know this installation | Correct `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` |
| `google_accessNotConfigured` | The Google Calendar API is not enabled | Step 2 |
| `google_no_answer`, `google_rateLimitExceeded`, `google_http_` with a number from 500, `google_backendError` | Google is busy or cannot be reached | Wait: it is tried again, at least every hour |
| `google_internal`, or "Google does not take an entry or the name of a calendar" | A fault in the app | Send the log to the programmer |

Nobody misses a shift because of this: messages and "My shifts" do not depend on Google.
