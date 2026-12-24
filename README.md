# HR · uinmgm workplace

The HR team's platform, served at https://uinmgmapp.github.io/hr/ (same site as the Application Portal, so the sign-in carries over).

- People: staff records (position, unit, supervisor, start and end dates, employment type), invites with a link HR can copy while company email isn't set up, field app access, leave balances, phone activation codes, leaving.
- Leave: requests waiting, leave types, public holidays.
- Joining and leaving: checklists made from templates when someone is added or starts leaving.
- Change requests: details employees asked to change in the Employee portal.
- Attendance: clock-ins for a day, void a wrong one, add a missed one.

Data lives in the core Supabase project (uinmgm-core). Every change goes through a database function that checks the caller has HR or admin access and passed two-step sign-in. `src/shared` is copied from `packages/shared` in uinmgmapp/uinmgmapp.github.io; change it there and copy it over.

Build: `npm ci && npm run build`. Pushing to main publishes through GitHub Actions (Pages needs the repository to be public).
