# Installing the app at a school, and updating every school from your computer

This guide is in two parts:

- **Part A, for you (the developer):** how to publish a new version. Every school then updates
  itself.
- **Part B, for the school:** how to install the app on the school computer, once.

A French version for schools is in [installation-et-mises-a-jour.md](installation-et-mises-a-jour.md).

---

## How it works, in one picture

```
 Your computer                 GitHub                         Each school computer
 ─────────────                 ──────                         ────────────────────
 you change the code   ──►  tests on Windows, macOS,   ──►   every 6 hours (when online):
 npm run release            Linux; builds installers;        "is there a newer version?"
                            publishes the release            yes → download, check, back up
                                                             the data, install, check again;
                                                             if anything is wrong → undo
```

You never need to visit a school to update it. A school only needs to be connected to the
internet from time to time.

---

## Part A — Publishing a new version (you)

1. Make your changes and merge them into `main` as usual.
2. On your computer, in the project folder:

   ```bash
   git checkout main
   git pull
   npm run release -- patch      # a fix:         0.1.0 → 0.1.1
   npm run release -- minor      # a new feature: 0.1.0 → 0.2.0
   ```

3. It asks **"What changed?"**. Write one or two sentences: the schools' administrators see
   them in **Administration > Updates**.

That's all. The command:

- refuses to continue if something is not committed, or if your `main` is not the same as
  GitHub's;
- runs the translation check and all the tests first, and stops if one fails;
- writes the new version number, and sends it to GitHub.

GitHub then (in about 15 minutes) tests the app again on Windows, macOS and Linux, builds the
installers, **installs each one on a real computer of that system and updates it**, and only if
all of that works, publishes the release. Follow it on the **Actions** tab of the repository; the
result is on the **Releases** page.

If a check fails on GitHub, nothing is published and no school is affected. Fix the problem and
release the next number (for example `patch` again).

### When do schools get it?

Each school computer checks every 6 hours while it is on and connected. It installs a new
version:

- in the evening or at night (19:00 to 06:00), or
- in the first 15 minutes after the computer is switched on, or
- straight away when the school's administrator clicks **Install now** in
  **Administration > Updates**.

Installing takes about a minute, during which the app does not answer.

### What protects the school's data

- The school's data (`data/`), backups (`backups/`) and settings (`.env`) live outside the app's
  code. An update only adds a new folder under `versions/`; it never replaces the data.
- Before every update, a verified copy of the database is written to `backups/`
  (`school-pre-update-v0.1.0-to-v0.1.1-….db`).
- The new version must start and answer correctly within 2 minutes. If it does not, the updater
  stops it, puts the database copy back, starts the previous version again and never tries that
  version again. The administrator sees what happened in **Administration > Updates**.
- Downloads come only over https from GitHub and are checked against their SHA-256 fingerprint.

### Things to know

- **Keep the repository public**, or the schools cannot download the releases.
- **Database changes** (new tables or columns) go in `src/migrations/`, as now. They run
  automatically when the new version starts, after the backup.
- **Security warnings on first install.** The installers are not yet signed with a paid
  certificate, so Windows and macOS show a warning the first time (see Part B for the clicks).
  Updates after that show nothing. To remove the warning, buy a Windows code-signing certificate
  and an Apple Developer account (about 99 USD a year); the build can then sign the installers.

---

## Part B — Installing at a school (once per computer)

Choose the school computer that stays on during the school day and is connected to the school
network (wired if possible). Teachers and parents will open the app from their own phones and
computers through it.

### 1. Download the installer

Open the **Releases** page of the project, newest version, and download the file for that
computer:

| Computer | File |
|---|---|
| Windows 10 or 11 | `CSMA-School-Setup-<version>-windows-x64.exe` |
| Mac with an Apple chip (M1, M2, M3…) | `CSMA-School-Setup-<version>-macos-arm64.pkg` |
| Mac with an Intel chip | `CSMA-School-Setup-<version>-macos-x64.pkg` |
| Ubuntu, Debian, Linux Mint | `CSMA-School-Setup-<version>-linux-x64.deb` |
| Other Linux (with systemd) | `CSMA-School-Setup-<version>-linux-x64.tar.gz` |

(On a Mac: Apple menu > About This Mac. "Chip: Apple M…" means Apple chip; "Processor: Intel"
means Intel.)

Nothing else needs to be installed first: each installer carries everything the app needs.

### 2. Run it

- **Windows:** right-click the file > **Run as administrator**. If a blue window says
  *"Windows protected your PC"*, click **More info**, then **Run anyway**.
- **Mac:** double-click the file. If macOS says it *cannot check it for malicious software*,
  click **Done**, open **System Settings > Privacy & Security**, scroll down and click
  **Open Anyway** next to the installer's name, then double-click it again. Enter the Mac's
  password when asked.
- **Ubuntu / Debian:** double-click the `.deb` file and click **Install**, or in a terminal:
  `sudo apt install ./CSMA-School-Setup-<version>-linux-x64.deb`
- **Other Linux:** `tar -xzf CSMA-School-Setup-<version>-linux-x64.tar.gz`, then
  `sudo ./csma-school-setup-<version>/install.sh`

The installer takes about a minute. At the end, the app is running.

### 3. Open the app and create the administrator account

Open **CSMA School** from the desktop (Windows), the Applications folder or Launchpad (Mac), or
the applications menu (Linux). It opens in its own window.

The first time, it asks you to **create the administrator account**: full name, username and a
password. This page only appears on that computer, and only until the first account exists.
Then go to **Administration > Settings** to enter the school's details.

### 4. Other computers and phones

At the end of the installation, the installer shows the address for the school network, for
example `http://192.168.1.20:3000`. Open it in any browser on the same network. (On Windows, the
installer opens that port in the firewall.)

Tip: ask whoever manages the school's internet box to give that computer a fixed address, so the
address never changes.

### Day to day

- The app starts by itself when the computer starts, even before anyone signs in on it.
- It updates itself when the computer is connected to the internet.
- **Administration > Updates** shows the version in use, the last check, what is new, and has the
  **Check now** and **Install now** buttons.

### Where things are

| | Windows | Mac | Linux |
|---|---|---|---|
| Install folder | `C:\ProgramData\CSMA School` | `/Library/Application Support/CSMA School` | `/opt/csma-school` |

In that folder: `data/` (the database), `backups/`, `.env` (settings: port, update hours),
`logs/school.log` (what happened, newest at the end).

Copy the `backups` folder to a USB key or another computer regularly: a copy on the same disk
does not protect against a broken disk or a theft.

### Settings (in `.env`)

| Setting | Default | Meaning |
|---|---|---|
| `PORT` | `3000` | Port of the app on the school network |
| `UPDATE_CHECK_HOURS` | `6` | Hours between checks (0 = never) |
| `UPDATE_INSTALL` | `auto` | `ask` = download, then wait for **Install now** |
| `UPDATE_QUIET_HOURS` | `19-6` | Hours when an update may install by itself |
| `UPDATE_AFTER_START_MINUTES` | `15` | An update found just after the computer starts installs at once |

After changing `.env`, restart the computer.

### Removing the app

- **Windows:** Settings > Apps > CSMA School > Uninstall.
- **Mac:** in Terminal:
  `sudo "/Library/Application Support/CSMA School/runtime/node" "/Library/Application Support/CSMA School/setup.js" uninstall`
- **Ubuntu / Debian:** `sudo apt remove csma-school`
- **Other Linux:** `sudo /opt/csma-school/runtime/node /opt/csma-school/setup.js uninstall`

Removing the app **keeps the school's data and backups**. Installing again later uses them as
they are.

### If something goes wrong

- The app icon opens an error page: wait a minute (the computer may have just started, or an
  update may be installing) and try again.
- **Administration > Updates** shows the last update's result and any message.
- `logs/school.log` in the install folder records everything, with the reason for any problem.
