-- Simple mode only uses the Guest account printLe created itself, marked here, never an ordinary
-- account that happens to use the reserved address. An existing row is marked only when it has
-- the exact shape GuestAccess created: role USER, named Guest, exempt from page limits, with no
-- temporary password. Anything else stays an ordinary account that can still sign in, and admins
-- can rename it to free the address.
alter table app_user add column system_guest boolean not null default false;

update app_user set system_guest = true
where lower(email) = 'guest@printle.local'
  and role = 'USER'
  and display_name = 'Guest'
  and quota_exempt
  and not password_change_required;
