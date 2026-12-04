# Fingerprint scanner for teacher attendance

**New to this? Start with the step-by-step guide for the ZKTeco K40 Pro:**
[k40-step-by-step.md](k40-step-by-step.md) (English) · [k40-pas-a-pas.md](k40-pas-a-pas.md) (français).

Teachers scan a finger at the office **before going to class** and **again when they come back**.
The portal matches the two scans to the teacher's timetable and records the lesson as taught,
so the hours report fills itself in. Teachers can see their scans but never change them.

## What to buy

One **ZKTeco K40** or **K40 Pro** (about 100,000 FCFA in Yaoundé, network port and built-in battery) is enough
for a small school. The F18 or UA400 also work. Before paying, ask the seller to open
**Menu → Comm. → Cloud Server Setting** (sometimes called **ADMS**) on the device. If that menu
is missing, the device can still be used with a USB stick (see below).

## Privacy

Fingerprints stay inside the scanner. The portal only receives "staff number 102 scanned at
10:20". If the scanner sends user lists or fingerprint templates, the portal throws them away
without storing them. Scans are kept as evidence: the database refuses any change or deletion.
When a teacher leaves the school, delete their fingerprint on the scanner itself.

## Setting up (once)

1. **Run the portal on the school computer** (or a server) on the same network as the scanner.
   The free online demo cannot receive scans.
2. **Connect the scanner** with a network cable to the school router or switch.
3. **On the scanner**: Menu → Comm. → Cloud Server Setting. Server address = the address of the
   portal computer (for example `192.168.1.10`), port = the portal's port (`3000` unless changed).
   Turn off "domain name", "proxy" and "HTTPS". Restart the scanner.
4. **In the portal**: Administration → *Fingerprint scanner* → *Scanner set-up*. Within a minute
   the scanner appears as "Waiting for approval". Check the serial number against the sticker and
   click **Approve**. Optionally type its address in "Only from address".
5. **Enrol each teacher's finger on the scanner** (Menu → User Mgt. → New User). Note the
   "User ID" the scanner gives them, and type it as the teacher's **staff number** in the portal.
6. Give the scanner's admin menu a password, so teachers cannot enrol other fingers or change the clock.

Check the scanner's date and time. If its clock runs ahead, the set-up page shows a warning.

## Administration office

Administration staff scan when they arrive and when they leave. This is counted separately from
lessons and never as teaching hours.

- **Staff who do not teach** (principal, bursar...): give them an account (*Accounts*) with the
  role *Administrator* or *Bursar* (switch it off if they should not sign in). They appear in
  *Scanner set-up → Staff numbers* after the teachers.
- **A teacher who also works in the office** (for example a dean who teaches a few classes):
  keep their teacher account and tick **Administration office** next to their name in *Staff
  numbers*. Their lessons are matched exactly as before, and their office arrival and departure
  are counted as well.

*Give numbers automatically* and *Enrol fingerprint* work for everyone. The board shows today's
office arrivals and departures; the **Office attendance** tab shows each month: days present,
usual arrival and departure, and each day (arrival = first scan, departure = last scan).

## Without a network: USB file

On the scanner: Menu → USB Manager → Download → Attendance data. Plug the stick into the
portal computer, open *Scanner set-up → Upload a USB file*, choose `1_attlog.dat`, and upload.
Scans already received are ignored, so uploading the same file twice is safe.
A school that uses USB files only never approves a device: the first upload switches scanner
attendance on from that day (lessons with no scan count as missed from then on).

## The matching rules (defaults)

All of these can be changed in *Scanner set-up → Matching rules*.

| Situation | What the portal does |
| --- | --- |
| First scan up to 15 min before or after the start, second scan after the end | Lesson **finished**, counted in full |
| First scan 15 to 30 min late | Finished, flagged **late** |
| First scan more than 30 min late | **Very late**: waits for an admin decision before it counts |
| Second scan more than 10 min before the end | Finished, flagged **left early** |
| Two lessons with 10 min or less between them | One scan out and one scan back cover both; a scan at the change of lesson ends the first and starts the second |
| A scan less than 15 min before the next lesson | Starts the next lesson (it is not counted as a very late arrival in the lesson before) |
| The same teacher timetabled in two classes at the same time | One pair of scans covers both |
| No second scan 30 min after the end | **No scan back**: goes to the review list |
| Two scans within 2 min | Counted as one |
| A scan outside every lesson, or an unknown staff number | Listed under **Scans with no lesson** for the admin |
| No scan at all, once the day is over | Recorded as **missed** (only from the day the first scanner was approved, and only for teachers with a staff number) |

The portal brings the day up to date every 5 minutes and whenever a scan arrives, so a scan
that arrives late (scanner offline, USB upload) is matched using the time it was taken.

## Who can change what

- **Teachers** see *My scans*: their lessons of the day, their scans of the last 14 days, and
  their correction requests. They cannot edit a scanned lesson, and while a scanner is in use
  they cannot type timetabled lessons in by hand ("Teachers cannot type in timetabled lessons"
  rule, on by default). If something is wrong they send a **correction request** with a reason.
- **Administrators** open the **class calendar** (menu *Scanner*): the school day hour by hour,
  one column per class, each lesson with its teacher and subject and what the scans say: not
  started, **in class** (after the first scan), **finished** (after the scan back), no scan back,
  or no scan. A red line shows the time now. Pick one class to see only that class, or another day.
- **Administrators** also see *Lessons and review* (*Scanner: today's lessons*): every lesson with its scans, the review list
  and the correction requests. Every decision ("Count as taught" / "Mark missed") needs a reason
  and is kept in the history.
- **Nobody** can change or delete a scan.

The hours report has a **Scanned** column: hours held that are backed by a scan or an approved
correction, next to the total held hours.

## Trying it without a scanner

On a test or demo site, *Scanner set-up → Try it without a scanner* adds a scan as if a teacher
had used the device. This section does not appear on a real school site (`NODE_ENV=production`
without demo data).

On the online demo, `scripts/demo-scans.js` adds a simulated week of scans (fictional
teachers: most on time, a few late, forgetting the scan back or never scanning) and the demo
clock is frozen at 10:40 on the most recent school day (`DEMO_CLOCK`, ignored in production).
The script refuses to run on anything but a demo database.

## Technical notes

- Device endpoints (ZKTeco "push"/ADMS protocol): `GET/POST /iclock/cdata`, `GET /iclock/getrequest`,
  `POST /iclock/devicecmd`. They use no session or cookie and answer only to a serial number the
  admin has approved (an unknown device is registered as pending; at most 20 pending devices).
- If the portal is published on the internet, block `/iclock/` at the reverse proxy for
  everything outside the school network, or use "Only from address" on the device.
- Tables: `scan_devices`, `scans` (read-only by trigger), `scan_lessons`, `scan_corrections`,
  `scan_dismissals`; `users.scanner_pin`; `class_sessions.source` (`manual`, `scanner`, `correction`).
- Code: `src/scanner.js` (matching, `matchDay` is a pure function), `src/routes/iclock.js`,
  `src/routes/admin/scanner.js` (set-up, lessons and review, class calendar), `src/routes/scans.js`. Tests: `test/scanner.test.js`.
