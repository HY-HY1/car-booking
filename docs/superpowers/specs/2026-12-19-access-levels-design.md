# Access levels: Owner / Admin / Manager / Employee (design, 19 Dec 2026)

## Context

The dashboard already has four fixed access levels (Owner, Manager, Office, Technician), defined in
`packages/core/src/team/access.ts`. They are checked on every page and action through
`requireAccess` / `can` in `apps/admin/src/lib/auth.ts`, and enforced in the database where possible
(`supabase/migrations/20261027120000_team_access.sql`).

Harvey wants the lines moved so that:

- the Owner is the account holder only, keeping the dangerous things;
- an Admin can run everything else;
- a Manager runs bookings;
- an Employee only sees their own work.

The levels stay fixed and the same for every business. There are no per-business custom levels.

## The new levels (decided with Harvey)

| | Owner | Admin | Manager | Employee |
|---|:-:|:-:|:-:|:-:|
| Diary and bookings | all | all | all | **own jobs only** |
| Mark jobs done or no-show, job notes, job photos | ✓ | ✓ | ✓ | own jobs |
| Approve, decline, cancel, edit, create bookings | ✓ | ✓ | ✓ | – |
| Customers and leads (view, add, edit) | ✓ | ✓ | ✓ | only the customer on their own jobs, read only |
| Payments, income, payment links, refunds, invoices | ✓ | ✓ | ✓ | – |
| See prices and settings | ✓ | ✓ | ✓ | – |
| Change prices, settings, booking page, coverage, staff list | ✓ | ✓ | – | – |
| Customer export and import, merge customers, delete photos | ✓ | ✓ | – | – |
| Reply to Google reviews, campaigns, activity log, setup wizard | ✓ | ✓ | – | – |
| API keys and integrations | ✓ | ✓ | – | – |
| Add people, and change a level to Manager or Employee | ✓ | ✓ | – | – |
| Remove a login, or make someone Admin or Owner | ✓ | – | – | – |
| Erase a customer permanently (GDPR) | ✓ | – | – | – |
| Export the whole business's data | ✓ | – | – | – |
| Where payouts go (Stripe connect) | ✓ | – | – | – |
| Billing with ASCND, closing the account | ✓ | – | – | – |
| Own account (password, 2FA) | ✓ | ✓ | ✓ | ✓ |

### Calls made in planning (approved with the plan)

1. **One Owner per business.** This follows from "only the account holder". The Owner can hand ownership to an Admin, and the old Owner becomes an Admin.
   - If a business has more than one Owner today, the migration keeps the earliest-added one as Owner and makes the rest Admins.
2. **Existing people move to the nearest new level:**
   - Manager → Admin
   - Office → Manager
   - Technician → Employee

   No one gains or loses anything on the day it goes live, except:
   - extra Owners become Admins (see call 1);
   - Office staff gain money access, as decided.
3. **An Admin can change levels only below Admin.** That means between Manager and Employee. An Admin can't touch the Owner or another Admin.
4. **Employees only see jobs assigned to a staff record linked to their login.**
   - Logins & access gets a "Their jobs" picker on each login, which links it to a Staff entry.
   - An Employee with no link sees an empty diary and a note: "Ask your admin to link you to your staff entry."
   - Unassigned jobs are hidden from Employees.
5. **Merging customers counts as everyday tidying (Admin).** Only full GDPR erasure counts as "big, permanent" (Owner only).
6. **Rename the role values in the database to match** (`owner`, `admin`, `manager`, `employee`). The alternative was keeping the old values and only changing the labels. That's cheaper, but `'staff'` would mean Manager in the code forever.

## Implementation

### 1. Permissions (`packages/core/src/team/access.ts`)

- **Levels:** set `ROLES` to `owner | admin | manager | employee`, with new labels and descriptions. Groups: `ALL`, `OFFICE` (owner, admin, manager), `ADMIN` (owner, admin), `OWNER`.
- **New and changed permission keys:**
  - `customers.delete` is split into:
    - `customers.erase` (Owner): used by `deleteCustomer`;
    - `customers.bulk` (Admin+): customer export and import, the one-customer export, `mergeCustomerAction`;
    - `photos.delete` (Admin+): used by `deletePhoto`.
  - `team.manage` is split into `team.invite` (Admin+) and `team.remove` (Owner).
  - `api` becomes Admin+.
  - `money` becomes OFFICE.
  - `setup`, `activity.view`, `reviews.reply`, `settings.edit`, `pricing.edit`, `staff.edit` become Admin+.
  - New key `bookings.all` (OFFICE). Without it, a person sees only their own jobs.
- **New helpers:**
  - `canAssignRole(actorRole, targetCurrentRole, newRole)`: encodes calls 1 and 3.
  - Replace `wouldLeaveNoOwner` with a check for exactly one Owner.
- **Team page table:** update `ROLE_SUMMARY`.
- **Tests:** update `access.test.ts`, with one case per row of the table above, and add tests for `canAssignRole`.

### 2. Database migration (new `supabase/migrations/2026121912xxxx_access_levels.sql`)

- **Role values:**
  - Drop the role check constraint.
  - Update rows in this order: `manager → admin`, then `staff → manager`, then `technician → employee`.
  - Demote extra Owners per business to `admin`, keeping the earliest `created_at`.
  - Re-add the constraint with the new values.
  - Add a unique partial index so there is one `owner` per tenant.
- **Who passes an Owner check:** in `private.is_tenant_member`, Admin now passes `'owner'` checks (Manager used to). `private.is_tenant_owner` stays strict.
- **Policies that name old values:** every policy that lists `'staff'` (`array['owner','staff']`) changes to `'manager'`. Grep all migrations and `20261112120000_integrations.sql` for `'staff'`, `'technician'` and `'manager'`.
- **API keys policy:** switch from `is_tenant_owner` to `is_tenant_member(..., array['owner'])`, so Admins can use it.
- **Login ↔ staff link:** `alter table staff add column user_id uuid references auth.users on delete set null`, unique per `(tenant_id, user_id)`.
  - Do not add it to the column `grant update` list: the link is set by the server with the secret key, Admin+ only.
  - See [[column-grants-pitfall]].
- **New function `private.sees_booking(tid, staff_id)`:** true for owner, admin or manager; for an employee, true only when `staff_id` is their linked staff row.
- **Policies that use it:**
  - `bookings` select and update;
  - `booking_payments` select: change to `array['owner','manager']`, since employees see no money;
  - job photos and booking cars or extras select: use the booking's `staff_id`;
  - `customers` select: owner, admin or manager, or an employee with a booking assigned to them for that customer.
- **Header comment:** rewrite it with the new matrix, in the same style as the 27 Oct migration.

### 3. App changes (`apps/admin`)

- **Swap the split permissions at each call site** (about 80 files use `requireAccess` / `can`; most need no change):
  - `customers/actions.ts`, `customers/[id]/page.tsx`, `customers/export/route.ts`, `customers/[id]/export/route.ts`, `customers/import/*`: use `customers.erase`, `customers.bulk` or `photos.delete`;
  - `team/access/actions.ts`: add and change levels use `team.invite` plus `canAssignRole`; remove uses `team.remove`; add a new "transfer ownership" action (Owner only, confirm dialog).
- **Logins & access page** (`team/access/page.tsx`, `components/dashboard/settings/team-forms.tsx`):
  - limit the level dropdown to the roles the viewer may assign;
  - add the "Their jobs" staff picker;
  - show "Remove" to the Owner only;
  - add "Make owner" on Admin rows, for the Owner.
- **Employee diary and bookings:** the diary (`diary/page.tsx`), bookings list and overview (`[tenant]/page.tsx`) already use the database client, so the new policies filter them. Audit any booking or customer reads in `[tenant]/**` that use the secret-key admin client and add the same filter there.
  - Hide staff and van filters and the "new booking" button when the viewer lacks `bookings.all` or `bookings.manage`.
  - Show the "not linked" note when an Employee has no staff link.
- **Old role strings:** replace them in `components/platform/member-form.tsx` (super-admin panel), `team/actions.ts`, `team/page.tsx`, `bookings/new/page.tsx`, `bookings/[id]/edit/page.tsx`, `packages/core/src/booking/edit.ts`, `activity/rules.test.ts`, and the API docs page if it shows roles.
- **Wording:** update the text on the access page and in `ROLES` descriptions to the new level names.

### 4. Docs and memory

- Write `docs/superpowers/specs/2026-12-19-access-levels-design.md` from this plan.
- Update the memory note when done.

## Verification

1. Run `npx vitest run packages/core/src/team` from uppercase `D:\Leadgen\Site`. The access tests must cover every row of the table.
2. Run the type check for both apps (`npm run typecheck` or `tsc --noEmit` per workspace).
3. Apply the migration to remote. After the user confirms, check:
   - `select role, count(*) from tenant_members group by role` shows only the new values;
   - there is one owner per tenant.
4. In the browser (`npm run dev`), create test logins at each level in one business:
   - **Owner:** check everything.
   - **Admin:**
     - can add a Manager or Employee;
     - can't remove a login, erase a customer, export all data, open Billing or connect Stripe;
     - can export customers and delete a photo.
   - **Manager:** sees Payments and can refund; can't edit prices or settings.
   - **Employee, linked to a staff entry:**
     - sees only their assigned jobs in the diary and bookings;
     - opening another job's URL gives no access or not found;
     - can mark their job done;
     - has no Customers, Leads, Payments or Settings beyond their own account.
   - **Employee, unlinked:** sees the "not linked" note.
5. Transfer ownership to the Admin. Check that the old Owner becomes an Admin, and that Billing moves to the new Owner.

## Approaches considered

- **Rename the role values in the database (chosen).** Needs a data migration, but the code and the database use the same names as the screens.
- **Keep the old values and relabel them.** Cheaper, but `staff` would mean Manager and `manager` would mean Admin forever.
- **Per-business custom levels.** Ruled out: Harvey wants fixed levels, the same for every business.

## Built differently from the plan

- **Platform admins join a business as Admin, not Owner.** That covers both "Join to open dashboard" and "Add me too" when creating a business. Adding someone as Owner from the platform panel hands the business to them.
- **Employees get a cut-down overview:** today's jobs given to them only, with no business totals.
- **Employees see customer names as plain text.** They can't open the customer list, so names aren't links in the diary, the bookings list or a booking's page.
