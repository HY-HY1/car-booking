-- Access levels, second version: four levels, one owner per business
-- (packages/core/src/team/access.ts):
--
--   owner     the account holder: everything, and the only one who can close
--             the account, handle billing, say where payouts go, erase a
--             customer, export all the business's data, remove a login or
--             make someone an admin
--   admin     everything else (was "manager")
--   manager   runs the bookings: diary, bookings, customers, enquiries and
--             money; settings and prices read-only (was "staff", Office)
--   employee  their own jobs only: the ones assigned to the staff entry
--             linked to their login (was "technician")
--
-- Existing people move to the level that matches what they had, except that
-- a business with more than one owner keeps the first one and the rest
-- become admins.
--
-- The database draws the same lines as the app where it can. Admins pass any
-- policy that asks for 'owner' (as managers did before); policies that must
-- stay with the account holder use private.is_tenant_owner. Employees see
-- only bookings assigned to them, and only the customers, cars, photos and
-- extra cars on those bookings.

-- ------------------------------------------------------------------ levels

alter table public.tenant_members drop constraint tenant_members_role_check;

update public.tenant_members set role = 'admin' where role = 'manager';
update public.tenant_members set role = 'manager' where role = 'staff';
update public.tenant_members set role = 'employee' where role = 'technician';

-- One owner each: the earliest added stays owner.
update public.tenant_members m
set role = 'admin'
where m.role = 'owner'
  and exists (
    select 1 from public.tenant_members o
    where o.tenant_id = m.tenant_id
      and o.role = 'owner'
      and (o.created_at, o.user_id) < (m.created_at, m.user_id)
  );

alter table public.tenant_members add constraint tenant_members_role_check
  check (role in ('owner', 'admin', 'manager', 'employee'));
alter table public.tenant_members alter column role set default 'employee';

create unique index tenant_members_one_owner on public.tenant_members (tenant_id) where role = 'owner';

create or replace function private.is_tenant_member(tid uuid, roles text[] default null)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.tenant_members m
    where m.tenant_id = tid
      and m.user_id = (select auth.uid())
      and (
        roles is null
        or m.role = any (roles)
        or (m.role = 'admin' and 'owner' = any (roles))
      )
  );
$$;

-- Hands the business to one of its admins; the old owner becomes an admin.
-- One statement, so there's never a moment with no owner or two. Called by
-- the server with the secret key after checking who's asking.
create or replace function public.transfer_tenant_ownership(p_tenant uuid, p_new_owner uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.tenant_members
    where tenant_id = p_tenant and user_id = p_new_owner and role <> 'owner'
  ) then
    return false;
  end if;
  -- The unique index is checked row by row, so the old owner steps down
  -- first.
  update public.tenant_members set role = 'admin' where tenant_id = p_tenant and role = 'owner';
  update public.tenant_members set role = 'owner' where tenant_id = p_tenant and user_id = p_new_owner;
  return true;
end;
$$;

revoke execute on function public.transfer_tenant_ownership (uuid, uuid) from public, anon, authenticated;
grant execute on function public.transfer_tenant_ownership (uuid, uuid) to service_role;

-- ------------------------------------------------- employees and their jobs

-- The login that works as this staff member, so an employee sees the jobs
-- assigned to them. Set by the server (Team → Logins & access), so it's not
-- in the dashboard's column grants.
alter table public.staff add column user_id uuid references auth.users (id) on delete set null;
create unique index staff_one_per_login on public.staff (tenant_id, user_id) where user_id is not null;

-- The signed-in person's staff entry in this business, if any.
create or replace function private.my_staff_id(tid uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select s.id from public.staff s where s.tenant_id = tid and s.user_id = (select auth.uid()) limit 1;
$$;

-- Everyone from manager up sees every booking; anyone else on the business
-- (an employee) sees the ones assigned to their staff entry.
create or replace function private.sees_booking(tid uuid, booking_staff uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.is_tenant_member (tid, array['owner', 'manager'])
    or (
      booking_staff is not null
      and private.is_tenant_member (tid)
      and booking_staff = private.my_staff_id (tid)
    );
$$;

create or replace function private.sees_booking_id(bid uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.bookings b
    where b.id = bid and private.sees_booking (b.tenant_id, b.staff_id)
  );
$$;

-- A customer: manager and up, or an employee with one of their jobs.
create or replace function private.sees_customer(tid uuid, cid uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.is_tenant_member (tid, array['owner', 'manager'])
    or (
      private.is_tenant_member (tid)
      and exists (
        select 1 from public.bookings b
        where b.tenant_id = tid
          and b.customer_id = cid
          and b.staff_id is not null
          and b.staff_id = private.my_staff_id (tid)
      )
    );
$$;

revoke execute on function private.my_staff_id (uuid) from public, anon;
revoke execute on function private.sees_booking (uuid, uuid) from public, anon;
revoke execute on function private.sees_booking_id (uuid) from public, anon;
revoke execute on function private.sees_customer (uuid, uuid) from public, anon;
grant execute on function private.my_staff_id (uuid) to authenticated;
grant execute on function private.sees_booking (uuid, uuid) to authenticated;
grant execute on function private.sees_booking_id (uuid) to authenticated;
grant execute on function private.sees_customer (uuid, uuid) to authenticated;

-- Bookings: employees see and update (mark done, notes) their own; adding
-- them is for manager and up.
drop policy "Members can view bookings" on public.bookings;
drop policy "Members can add bookings" on public.bookings;
drop policy "Members can update bookings" on public.bookings;
create policy "Members can view the bookings they work on" on public.bookings
  for select to authenticated using (private.sees_booking (tenant_id, staff_id));
create policy "Managers and up can add bookings" on public.bookings
  for insert to authenticated with check (private.is_tenant_member (tenant_id, array['owner', 'manager']));
create policy "Members can update the bookings they work on" on public.bookings
  for update to authenticated
  using (private.sees_booking (tenant_id, staff_id))
  with check (private.sees_booking (tenant_id, staff_id));

drop policy "Members can view extra cars" on public.booking_vehicles;
create policy "Members can view extra cars on their bookings" on public.booking_vehicles
  for select to authenticated using (private.sees_booking_id (booking_id));

-- Customers: employees see the customer on their jobs, read-only. Erasing
-- one is the owner's.
drop policy "Members can view their tenant's customers" on public.customers;
drop policy "Members can update their tenant's customers" on public.customers;
drop policy "Owners can delete their tenant's customers" on public.customers;
drop policy "Office and up can add customers" on public.customers;
create policy "Members can view the customers they work with" on public.customers
  for select to authenticated using (private.sees_customer (tenant_id, id));
create policy "Managers and up can add customers" on public.customers
  for insert to authenticated with check (private.is_tenant_member (tenant_id, array['owner', 'manager']));
create policy "Managers and up can update customers" on public.customers
  for update to authenticated
  using (private.is_tenant_member (tenant_id, array['owner', 'manager']))
  with check (private.is_tenant_member (tenant_id, array['owner', 'manager']));
create policy "The owner can delete customers" on public.customers
  for delete to authenticated using (private.is_tenant_owner (tenant_id));

drop policy "Members can view vehicles" on public.vehicles;
drop policy "Members can add vehicles" on public.vehicles;
drop policy "Members can update vehicles" on public.vehicles;
create policy "Members can view the cars they work on" on public.vehicles
  for select to authenticated using (private.sees_customer (tenant_id, customer_id));
create policy "Managers and up can add vehicles" on public.vehicles
  for insert to authenticated with check (private.is_tenant_member (tenant_id, array['owner', 'manager']));
create policy "Managers and up can update vehicles" on public.vehicles
  for update to authenticated
  using (private.is_tenant_member (tenant_id, array['owner', 'manager']))
  with check (private.is_tenant_member (tenant_id, array['owner', 'manager']));

-- Photos: manager and up see them all; an employee sees those on their
-- jobs.
drop policy "Members can view their tenant's photos" on public.photos;
create policy "Members can view the photos they work with" on public.photos
  for select to authenticated
  using (
    private.is_tenant_member (tenant_id, array['owner', 'manager'])
    or (booking_id is not null and private.sees_booking_id (booking_id))
  );

-- ---------------------------------------------------- money and the office

-- Payments and payment links: manager and up (managers handle money now).
drop policy "Members can view booking payments" on public.booking_payments;
create policy "Managers and up can view booking payments" on public.booking_payments
  for select to authenticated using (private.is_tenant_member (tenant_id, array['owner', 'manager']));

drop policy "Owners can view payment links" on public.payment_links;
create policy "Managers and up can view payment links" on public.payment_links
  for select to authenticated using (private.is_tenant_member (tenant_id, array['owner', 'manager']));

-- Emails sent to customers: not for employees.
drop policy "Members can view their email log" on public.email_log;
create policy "Managers and up can view the email log" on public.email_log
  for select to authenticated using (private.is_tenant_member (tenant_id, array['owner', 'manager']));

-- API keys: admins too now.
drop policy "Owners can view API keys" on public.api_keys;
create policy "Admins can view API keys" on public.api_keys
  for select to authenticated using (private.is_tenant_member (tenant_id, array['owner']));

-- What used to say 'staff' (Office) now says 'manager'.
drop policy "Office and up can view leads" on public.leads;
drop policy "Office and up can add leads" on public.leads;
drop policy "Office and up can update leads" on public.leads;
create policy "Managers and up can view leads" on public.leads
  for select to authenticated using (private.is_tenant_member (tenant_id, array['owner', 'manager']));
create policy "Managers and up can add leads" on public.leads
  for insert to authenticated with check (private.is_tenant_member (tenant_id, array['owner', 'manager']));
create policy "Managers and up can update leads" on public.leads
  for update to authenticated
  using (private.is_tenant_member (tenant_id, array['owner', 'manager']))
  with check (private.is_tenant_member (tenant_id, array['owner', 'manager']));

drop policy "Office and up can view consent history" on public.consent_log;
create policy "Managers and up can view consent history" on public.consent_log
  for select to authenticated using (private.is_tenant_member (tenant_id, array['owner', 'manager']));

drop policy "Office and up can view data requests" on public.data_requests;
drop policy "Office and up can log data requests" on public.data_requests;
drop policy "Office and up can update data requests" on public.data_requests;
create policy "Managers and up can view data requests" on public.data_requests
  for select to authenticated using (private.is_tenant_member (tenant_id, array['owner', 'manager']));
create policy "Managers and up can log data requests" on public.data_requests
  for insert to authenticated
  with check (private.is_tenant_member (tenant_id, array['owner', 'manager']) and source = 'manual');
create policy "Managers and up can update data requests" on public.data_requests
  for update to authenticated
  using (private.is_tenant_member (tenant_id, array['owner', 'manager']))
  with check (private.is_tenant_member (tenant_id, array['owner', 'manager']));

drop policy "Office and up can view the Google Business connection" on public.google_business_connections;
create policy "Managers and up can view the Google Business connection" on public.google_business_connections
  for select to authenticated using (private.is_tenant_member (tenant_id, array['owner', 'manager']));

drop policy "Office and up can view reviews" on public.google_reviews;
create policy "Managers and up can view reviews" on public.google_reviews
  for select to authenticated using (private.is_tenant_member (tenant_id, array['owner', 'manager']));
