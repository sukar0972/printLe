package io.printle.config;

import io.printle.user.*;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

@Component
public class BootstrapData implements ApplicationRunner {
    private static final Logger log = LoggerFactory.getLogger(BootstrapData.class);
    private volatile String setupCode;

    public boolean acceptsSetupCode(String candidate) {
        String expected = setupCode;
        return expected != null && candidate != null && MessageDigest.isEqual(
            expected.getBytes(StandardCharsets.UTF_8), candidate.strip().getBytes(StandardCharsets.UTF_8));
    }

    private final AppUserRepository users; private final UserGroupRepository groups;
    private final PasswordEncoder passwords; private final PrintleProperties properties;
    public BootstrapData(AppUserRepository users, UserGroupRepository groups, PasswordEncoder passwords, PrintleProperties properties) {
        this.users = users; this.groups = groups; this.passwords = passwords; this.properties = properties;
    }
    @Override @Transactional public void run(ApplicationArguments args) {
        groups.findByName("Everyone").orElseGet(() -> groups.save(new UserGroup("Everyone", true)));
        if (users.count() > 0) return;
        String password = properties.bootstrapAdminPassword();
        boolean reserved = io.printle.guest.GuestAccess.isGuest(properties.bootstrapAdminEmail());
        if (reserved) {
            log.error("PRINTLE_BOOTSTRAP_ADMIN_EMAIL is reserved for the Guest account. Complete setup in the browser.");
        }
        if (!usableBootstrapPassword(password) || reserved) {
            if (password != null && !password.isBlank() && !usableBootstrapPassword(password)) {
                log.warn("PRINTLE_BOOTSTRAP_ADMIN_PASSWORD must be at least 12 characters and cannot be a placeholder. Complete setup in the browser.");
            }
            setupCode = java.util.UUID.randomUUID().toString();
            log.info("First administrator setup code: {}", setupCode);
            return;
        }
        var everyone = groups.findByName("Everyone").orElseThrow();
        var admin = users.save(new AppUser(properties.bootstrapAdminEmail(), "Administrator",
            passwords.encode(properties.bootstrapAdminPassword()), Role.ADMIN));
        everyone.addMember(admin);
        log.warn("Created bootstrap administrator {}. Change its password before exposing printLe.", admin.getEmail());
    }

    static boolean usableBootstrapPassword(String password) {
        return password != null && !password.isBlank() && password.length() >= 12
            && !password.startsWith("replace-with-")
            && !password.equals("change-me-now");
    }
}
