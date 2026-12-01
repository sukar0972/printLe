package io.printle.guest;

import io.printle.config.InstanceSettingsService;
import io.printle.user.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;

import java.security.SecureRandom;
import java.util.Base64;
import java.util.Optional;

/**
 * Simple mode (PRINTLE_SIMPLE_MODE=true) works like the original printLe: people print without
 * signing in. They act as one built-in Guest account that can only upload and print. Admins still
 * sign in to manage printers, and can suspend the Guest account to turn guest printing off.
 */
@Component
public class GuestAccess {
    public static final String EMAIL = "guest@printle.local";
    private final boolean enabled;
    private final AppUserRepository users; private final UserGroupRepository groups;
    private final PasswordEncoder passwords; private final TransactionTemplate transactions;
    private final InstanceSettingsService settings;

    public GuestAccess(@Value("${printle.simple-mode:false}") boolean enabled, AppUserRepository users, UserGroupRepository groups,
                       PasswordEncoder passwords, TransactionTemplate transactions, InstanceSettingsService settings) {
        this.enabled = enabled; this.users = users; this.groups = groups;
        this.passwords = passwords; this.transactions = transactions; this.settings = settings;
    }

    public boolean enabled() { return enabled; }

    /** Only the account printLe made for simple mode, and only while an admin hasn't suspended it. */
    private static final java.util.concurrent.atomic.AtomicBoolean WARNED = new java.util.concurrent.atomic.AtomicBoolean();
    private static boolean usable(AppUser user) {
        if (!user.isSystemGuest()) {
            if (!WARNED.getAndSet(true)) org.slf4j.LoggerFactory.getLogger(GuestAccess.class).warn("Simple mode is off: {} belongs to an ordinary account. An admin can change that account's email in Users & Reports to use simple mode.", EMAIL);
            return false;
        }
        return user.getStatus() == UserStatus.ACTIVE;
    }

    /** Authority on the per-request Guest authentication, so a signed-in account is never mistaken for Guest. */
    public static final String AUTHORITY = "GUEST";
    public static boolean isGuest(org.springframework.security.core.Authentication auth) {
        return auth != null && auth.getAuthorities().stream().anyMatch(a -> AUTHORITY.equals(a.getAuthority()));
    }

    /** Whether an address is the reserved Guest address, which no new or renamed account may use. */
    public static boolean isGuest(String email) { return email != null && EMAIL.equalsIgnoreCase(email.trim()); }
    public static final String RESERVED_MESSAGE = "This email address is reserved for printLe's Guest account";

    /** The Guest account, created on first use. Empty when simple mode is off, before an admin exists, or when an admin suspended it. */
    public Optional<AppUser> account() {
        if (!enabled) return Optional.empty();
        var existing = users.findByEmailIgnoreCase(EMAIL);
        if (existing.isPresent()) return existing.filter(GuestAccess::usable);
        if (users.count() == 0) return Optional.empty();
        try { return Optional.of(create()).filter(GuestAccess::usable); }
        catch (org.springframework.dao.DataIntegrityViolationException raced) { return users.findByEmailIgnoreCase(EMAIL).filter(GuestAccess::usable); }
    }

    private AppUser create() {
        return transactions.execute(status -> users.findByEmailIgnoreCase(EMAIL).orElseGet(() -> {
            var bytes = new byte[32]; new SecureRandom().nextBytes(bytes);
            // Nobody knows this password, so the Guest account can never be signed in to.
            var guest = users.save(AppUser.systemGuest(EMAIL, passwords.encode(Base64.getEncoder().encodeToString(bytes))));
            groups.findByName("Everyone").ifPresent(everyone -> everyone.addMember(guest));
            return guest;
        }));
    }

    /** Guests print straight away: to the default printer if one is set. */
    public java.util.UUID printer() { return settings.current().getDefaultPrinterId(); }
}
