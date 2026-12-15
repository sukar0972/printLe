-- Simple mode only uses the Guest account printLe creates itself, marked by this column, never an
-- ordinary account that happens to use the reserved address. Existing rows aren't marked: an
-- unmarked row can't be told apart from an account a person made, so it stays an ordinary account
-- that can still sign in. If one sits at guest@printle.local, simple mode stays off (the server log
-- says why) until an admin changes that account's email; printLe then creates a fresh Guest.
alter table app_user add column system_guest boolean not null default false;
