# LabPresensi

**Less paperwork. More practicum.**

An Android-first application built to make Informatics practicum management a whole lot easier.

Built with **React Native, Expo, TypeScript, and Firebase**.

---

## So, what's this all about?

LabPresensi is an app designed to make life a little easier for Informatics laboratory assistants, practicum assistants, and students.

The idea is pretty simple. Managing practicum sessions shouldn't mean jumping between spreadsheets, chat groups, and manually checking who's present and who's not.

So, why not have everything in one place?

There are exactly three roles: **Aslab** (laboratory assistant), **Asprak** (practicum assistant), and **Praktikan** (student). Each gets its own workspace.

**The goal?** Spend less time managing attendance and more time actually getting things done.

## What can it do?

### For Aslab
- **Practicum Offerings and Classes** — Open an offering for an assigned course and manage its classes.
- **Labs** — Maintain location, radius, and lateness tolerance.
- **Enrollment** — Add students one by one, select them from registered accounts, or import a CSV with row-by-row review.
- **Asprak Assignment and Transfers** — Assign existing Asprak accounts and move students or assignments between classes.
- **Dashboard** — Follow practicum activity and fine income for the courses under their responsibility.

### For Asprak
- **Session Management** — Create, schedule, open, and close practicum sessions for assigned classes.
- **Realtime Monitoring and Recaps** — See who is on time, late, on approved leave, or not yet recorded.
- **Leave Reviews** — Read the reason and the analysis result, then approve or reject.

### For Students
- **Self-registration** — Sign up with name, NIM, email, and password. Access to a practicum starts when an Aslab enrolls the account.
- **Practicum Schedule** — See upcoming sessions and their details.
- **Attendance Check-in** — Submit attendance from inside the lab radius while a session is open.
- **Leave Requests and Fines** — Submit a reason, track its review, and pay lateness fines through Duitku Sandbox.

### Behind the Scenes
- **Firebase Authentication** for account access.
- **Cloud Firestore** for data storage and realtime updates.
- **Cloud Functions** for attendance, distribution, payments, notifications, and leave analysis.
- **Role-based access** enforced in the app, the backend, and Security Rules.
- **Maps** with lab markers and the current and next activity of each lab.
- **AI-assisted leave analysis** as a hint only. The Asprak always makes the final decision.

## Built with

| Technology | What it's used for |
|---|---|
| React Native | Mobile application interface |
| Expo | Application development and tooling |
| TypeScript | Type-safe application code |
| Firebase Authentication | User authentication |
| Cloud Firestore | Database and realtime synchronization |
| Firestore Security Rules | Data access control |
| Cloud Functions | Server-side business rules |
| Duitku Sandbox | Test payments for lateness fines |

## Getting started

Want to run LabPresensi locally? Here's how.

**1. Clone the repository**

```bash
git clone https://github.com/AdmRss/LabPresensi.git
cd LabPresensi
```

**2. Install dependencies**

```bash
npm install
```

**3. Configure Firebase**

Create a local `.env` file based on `.env.example` and provide the Firebase configuration required by the application.

Keep credentials and private keys out of Git.

Some integrations, including AI-assisted leave classification, may require additional configuration.

**4. Start the application**

```bash
npx expo start
```

Follow the terminal instructions to open the application using a supported development environment.

For native features, use an appropriate Android development build when required.

To run everything against the local Firebase emulators with demo data, follow the [local guide](docs/duitku-sandbox-windows.md) (in Indonesian).

## Project status

**Active development — University Software Development Project**

LabPresensi is being developed as part of a university software development practicum project.

Sprint 1–4 workflows are tested against local Firebase emulators. See the [final review](docs/LABPRESENSI_FINAL_REVIEW.md) (in Indonesian) for what has and has not been verified.

## Why LabPresensi?

Because something as routine as practicum attendance shouldn't be more complicated than the practicum itself.

**Made to simplify the little things that take up way too much time.**
