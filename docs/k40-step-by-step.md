# ZKTeco K40 Pro: step-by-step set-up

*Version française : [k40-pas-a-pas.md](k40-pas-a-pas.md)*

This guide is for a beginner. Do **Part 1** first: it makes the scanner work on its own, with no
computer. Only when that works, do **Part 2**, which connects it to the school portal.

Words used here:

- **Scanner**: the ZKTeco K40 Pro box on the wall. (The same steps work for the plain K40.)
- **Portal**: our school system (the website teachers and admins sign in to).
- **School computer**: the PC in the office that runs the portal. The scanner sends scans to it.
- **User ID**: the number the scanner gives each person (for example `101`). The portal calls it
  the **staff number**.

Menu names can differ a little between firmware versions (for example *Comm.* or
*Communication*). Look for the closest name.

> **Check this first, ideally before paying:** on the K40 Pro, the network sending feature
> (called **ADMS** or **Cloud Server Setting**) is an *option*: some units have it, some do not.
> Open **Menu → Comm.** and look for **Cloud Server Setting** (or **ADMS**). If it is there, the
> scanner can send scans to the portal by itself (step 8). If it is not, ask the seller to enable
> it or update the firmware; otherwise you can still use the scanner fully with a USB stick, just
> not live.

---

## Part 1: make the scanner work on its own

### 1. Plug it in

1. Fix the scanner at chest height in the office, out of direct sun and rain.
2. Plug in the power adapter that came in the box (12 V). The screen lights up.
3. The K40 Pro has a built-in battery (about 4 to 5 hours in a power cut, say the sellers). Leave
   it plugged in so the battery stays charged.

### 2. Set the language, date and time

1. Press **M/OK** to open the menu.
2. **System → Date Time**. Set today's date and the exact time (Cameroon time).
   Set the time format to 24 hours if offered.
3. Language (if you want French): **System → Language** (on some versions *Personalize → Language*).
   The scanner restarts.

The time matters: the portal uses the scanner's time to know whether a teacher was on time.

### 3. Create two administrators first

Before anything else, enrol **two** people with the **Super Admin** role (for example the principal
and the head of studies). After that, the menu only opens with an admin's finger. Two admins means
you are not locked out if one is away.

1. **User Mgt. → New User**.
2. **User ID**: give admins numbers that teachers will never use, for example `1` and `2`.
3. **User Role**: *Super Admin*.
4. **Fingerprint**: press the same finger **3 times** when asked. Then enrol a second finger
   (useful if one finger is cut or dirty).
5. Press **M/OK** to save. Do the same for the second admin.

### 4. Enrol each teacher

> **Easier, once Part 2 is done:** you do not need to type teachers on the scanner. In the portal,
> **Scanner set-up → Staff numbers**, click **Give numbers automatically**: every teacher gets a
> number and is sent to the scanner by itself. Then, with the teacher standing at the scanner,
> click **Enrol fingerprint** next to their name: the scanner asks for their finger (3 presses).
> If your scanner's firmware does not show that request, do the steps below with the number the
> portal shows.

Do this with each teacher present.

1. **User Mgt. → New User**.
2. **User ID**: choose a simple number per teacher (up to 9 digits) and **write it in a list** (name and number).
   Example: Mr Abena = `101`, Mrs Ngo = `102`, and so on. You will type the same numbers in the
   portal in Part 2.
3. **Name**: optional (the keypad is slow; the number is what counts).
4. **User Role**: *Normal User*.
5. **Fingerprint**: 3 presses of the same finger, then a second finger.
6. Save.

Tip: ask teachers to place the **middle** of the finger flat, not the tip.

### 5. Test a scan

1. Leave the menu (press **ESC** until you see the clock).
2. The teacher places their finger. The scanner says **"Thank you"** (or *Verified*) and shows
   their User ID.
3. Check it was recorded: **Attendance Search** (or *Att. Record*) → choose the User ID → today.
   You should see the time of the scan.

If the scanner says "Please try again", enrol that finger again or use the second finger.

**When step 5 works, Part 1 is done.** The scanner already keeps every scan in its memory, even
before it is connected to anything.

---

## Part 2: connect the scanner to the portal

### What you need

- The portal running on the **school computer** (not in Codespace, see the box below).
- The scanner and the school computer on the **same network**: both plugged into the same router
  or switch (the scanner with a network cable).

> **Why not Codespace?** Codespace runs on a computer on the internet, far from the school. The
> scanner can only send scans to a computer it can reach on the school's own network. While you
> are still using Codespace, you can practise with *Try it without a scanner* and with the
> **USB file** (see *Using a USB stick instead*), which works anywhere because you upload the file yourself.

### 6. Give the scanner and the computer fixed addresses

Every device on a network has an address, like `192.168.1.10`. The scanner must always find the
school computer at the same address.

1. On the school computer, find its address: on Windows, open *Command Prompt* and type
   `ipconfig`. Look for **IPv4 Address**, for example `192.168.1.10`. Also note the
   **Default Gateway** (the router, for example `192.168.1.1`).
2. Ask whoever manages the router to **reserve** that address for the school computer, so it
   never changes. (Router menu: *DHCP reservation* or *Static lease*.)
3. On the scanner: **Comm. → Ethernet** (or *Network*):
   - **DHCP**: off.
   - **IP Address**: a free address in the same family as the computer, for example
     `192.168.1.201`.
   - **Subnet Mask**: `255.255.255.0`.
   - **Gateway**: the router address from step 1, for example `192.168.1.1`.
   - Leave **TCP COMM. Port** at `4370`. The portal does not use it, so leave it as it is.
4. Check: on the school computer, in Command Prompt, type `ping 192.168.1.201`. You should see
   "Reply from 192.168.1.201". If you see "timed out", check the cable and the addresses.

### 7. Start the portal on the school computer

1. Install the portal as described in the README, section **Real installation**, then `npm start`.
2. Allow it through the Windows firewall. When Windows asks about Node.js, tick **Private
   networks** and click *Allow*. If it did not ask, open Command Prompt **as administrator** and
   type:

   ```
   netsh advfirewall firewall add rule name="School portal" dir=in action=allow protocol=TCP localport=3000
   ```

3. Check from another device on the school Wi-Fi (a phone): open `http://192.168.1.10:3000`
   (your computer's address). If the portal's page opens, the scanner will reach it too.

### 8. Tell the scanner where to send scans

1. On the scanner: **Comm. → Cloud Server Setting** (on some versions *ADMS*).
2. **Server Mode**: *ADMS* (if asked).
3. **Enable Domain Name**: off.
4. **Server Address**: the school computer's address, for example `192.168.1.10`.
5. **Server Port**: `3000`.
6. **Enable Proxy Server**: off.
7. **HTTPS** (if shown): **off**. The portal on the school computer uses plain HTTP; with HTTPS on,
   the scans never arrive.
8. Save, then restart the scanner (switch off and on).

**No *Cloud Server Setting* menu?** ADMS is an option on the K40 Pro. Ask the seller to enable it
or update the firmware. Until then, skip steps 8 and 9 and use the USB stick every day (see
*Using a USB stick instead*, below); do step 10 as usual.

### 9. Approve the scanner in the portal

1. Sign in to the portal as admin. Menu **Fingerprint scanner**, then the **Scanner set-up** tab.
2. Within about a minute, under **Scanners**, the scanner appears as *Waiting for approval*.
3. Check that the serial number matches the sticker on the back of the scanner (also shown on
   the scanner in **System Info → Device Info**). Click **Approve**.
4. Optional but safer: type the scanner's address (`192.168.1.201`) in **Only from address**.
   Then nothing else can pretend to be the scanner.

### 10. Type the teachers' staff numbers in the portal

(Skip this step if you used **Give numbers automatically** in the portal: the numbers are
already there, and already on the scanner.)

1. Still in **Scanner set-up**, section **Staff numbers**.
2. Next to each teacher, type the **User ID** from your list in step 4 (`101`, `102`...). Save.
3. Scans the scanner sent before you typed a number are not lost: they appear under
   *Scans received with numbers no teacher has yet*, and are given to the teacher as soon as you type the number.

**Administration office.** Administration staff scan when they arrive and when they leave; it is
counted apart from lessons, never as teaching hours.

- Staff who do not teach: in **Accounts**, create an account with the role *Administrator* or
  *Bursar* (switch it off if they will not sign in). They appear in **Staff numbers** after the
  teachers.
- A teacher who also works in the office: tick **Administration office** next to their name in
  **Staff numbers**. Their lessons stay as usual; their office arrival and departure are counted too.

Give them a number and enrol their finger the same way. See the month in the **Office
attendance** tab.

### 11. Test the whole chain

1. A teacher scans a finger.
2. Within a few seconds, in the portal: menu **Fingerprint scanner** (class calendar), the teacher's lesson
   shows **In class**. The teacher sees the scan in **My scans**.
3. After the lesson, the teacher scans again: the lesson shows **Finished**.

If nothing appears, see *Problems* below.

### 12. Lock the scanner

Make sure only the two Super Admins can open the menu (step 3 already does this). Teachers must
not be able to change the clock or enrol other fingers.

---

## Using a USB stick instead (or as a backup)

Use this when there is no network, when the *Cloud Server* menu is missing, or while you still
run the portal in Codespace.

1. Plug a USB stick into the scanner.
2. **USB Manager → Download → Attendance Data** (*AttLog*). Wait for "Download completed".
3. On the computer, the stick holds a file named like `1_attlog.dat`.
4. In the portal: **Scanner set-up → Upload a USB file**, choose the file, click upload.

Uploading the same file twice is safe: scans already received are ignored. A school that only
uses USB files does not need step 8 or step 9: the first upload switches scanner attendance on,
from that day. Do step 10 (staff numbers) as usual. With USB files, the portal is up to date only
after each upload, so upload at least once a day (for example after the last lesson).

---

## Every day / every month

- **Daily**: glance at the class calendar. The set-up page warns you if the scanner's clock runs
  ahead.
- **Monthly**: check the scanner's date and time (**System → Date Time**), especially after a
  long power cut.
- **A teacher leaves**: delete them on the scanner (**User Mgt. → All Users → choose → Delete**)
  and clear their staff number in the portal.
- **New teacher**: enrol them (step 4) and type their number (step 10).

## Problems

| What you see | What to check |
| --- | --- |
| Scanner never appears in *Scanners* | Is the portal running? Does `ping` work (step 6)? Does the phone test work (step 7, firewall)? Is the server address/port right and HTTPS off (step 8)? Restart the scanner. |
| It appeared once, then *Last contact* stops updating | The school computer changed address (reserve it, step 6) or went to sleep (set Windows *Sleep* to *Never*). |
| Scans arrive but show under *Scans with no lesson* | The staff number is not typed for that teacher (step 10), or the scan is outside any lesson of the timetable. |
| Lessons show late although the teacher was on time | The scanner's clock is wrong: fix it (step 2). |
| "Please try again" for one teacher | Enrol the finger again, or use their second finger. Clean the sensor with a dry cloth. |
| Locked out of the menu | Use the second admin. If both are gone, the seller can reset the scanner. |

## Privacy

Fingerprints stay inside the scanner. The portal only receives "number 102 scanned at 07:28".
Scans cannot be changed or deleted in the portal; mistakes are fixed by a correction request that
an admin approves with a reason.

For the matching rules (late, left early, no scan back...) see
[fingerprint-scanner.md](fingerprint-scanner.md).
