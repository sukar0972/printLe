-- Simple mode only uses a Guest account that printLe created itself, never an ordinary account
-- that happens to use the reserved address. Keep an existing Guest only when it has nothing an
-- ordinary account could have been given: role USER, no printer grants, no groups but Everyone.
alter table app_user add column system_guest boolean not null default false;

update app_user u set system_guest = true
where lower(u.email) = 'guest@printle.local'
  and u.role = 'USER'
  and not exists (select 1 from printer_acl a where a.principal_id = u.id)
  and not exists (
      select 1 from group_member m join user_group g on g.id = m.group_id
      where m.user_id = u.id and g.name <> 'Everyone');
