alter table instance_settings
    add column setup_completed boolean not null default true,
    add column hold_jobs boolean not null default true,
    add column quota_enabled boolean not null default true,
    add column signup_mode varchar(10) not null default 'NONE',
    add column signup_allowed_emails text not null default '',
    add column default_printer_id uuid references printer(id) on delete set null;

-- Installs that already have accounts have been set up by hand.
update instance_settings set setup_completed = exists (select 1 from app_user);
