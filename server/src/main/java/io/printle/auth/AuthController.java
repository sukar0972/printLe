package io.printle.auth;

import io.printle.user.AppUser;
import io.printle.user.AppUserRepository;
import io.printle.user.Role;
import io.printle.user.UserGroupRepository;
import io.printle.audit.AuditService;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import org.springframework.http.HttpStatus;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.session.SessionRegistry;
import org.springframework.security.core.userdetails.UserDetails;
import org.springframework.security.web.csrf.CsrfToken;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.web.bind.annotation.*;
import jakarta.servlet.http.HttpServletRequest;

import java.util.Map;

@RestController
@RequestMapping("/api/auth")
public class AuthController {
    private final AppUserRepository users; private final UserGroupRepository groups; private final PasswordEncoder passwords; private final AuditService audit;
    private final SessionRegistry sessions;
    @org.springframework.beans.factory.annotation.Autowired private io.printle.config.InstanceSettingsService settings;
    @org.springframework.beans.factory.annotation.Value("${printle.fake-printer:false}") private boolean fakePrinter;
    @org.springframework.beans.factory.annotation.Autowired private io.printle.config.BootstrapData bootstrap;
    public AuthController(AppUserRepository users, UserGroupRepository groups, PasswordEncoder passwords, AuditService audit, SessionRegistry sessions) {
        this.users = users; this.groups = groups; this.passwords = passwords; this.audit = audit; this.sessions = sessions;
    }

    @GetMapping("/csrf")
    public Map<String, String> csrf(CsrfToken token) { return Map.of("token", token.getToken()); }

    @GetMapping("/setup")
    public Map<String, Object> setup() {
        // Tells the sign-in page whether to show first-run setup and a "Create an account" link.
        var signup = users.count() == 0 ? io.printle.config.SignupMode.NONE : settings.current().getSignupMode();
        return Map.of("required", users.count() == 0, "signup", signup.name());
    }

    @PostMapping("/signup") @ResponseStatus(HttpStatus.NO_CONTENT) @Transactional
    public void signup(@Valid @RequestBody SetupRequest request) {
        var policy = settings.current();
        String email = request.email().trim();
        if (io.printle.guest.GuestAccess.isGuest(email)) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, io.printle.guest.GuestAccess.RESERVED_MESSAGE);
        if (policy.getSignupMode() == io.printle.config.SignupMode.NONE)
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Sign-up is turned off. Ask your administrator for an account.");
        if (!policy.allowsSignup(email))
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "This email address isn't on the sign-up list. Ask your administrator to add it.");
        if (users.findByEmailIgnoreCase(email).isPresent())
            throw new ResponseStatusException(HttpStatus.CONFLICT, "An account with this email already exists. Sign in instead.");
        var everyone = groups.findByNameForUpdate("Everyone").orElseThrow();
        var user = users.save(new AppUser(email, request.displayName().trim(), passwords.encode(request.password()), Role.USER));
        everyone.addMember(user);
        audit.record(user, "USER_SIGNED_UP", "USER", user.getId().toString(), policy.getSignupMode() == io.printle.config.SignupMode.OPEN ? "Open sign-up" : "Sign-up list");
    }

    @PostMapping("/setup") @ResponseStatus(HttpStatus.NO_CONTENT) @Transactional
    public void completeSetup(@Valid @RequestBody SetupRequest request) {
        // Bootstrap creates this built-in group before requests are served. Hold its
        // database lock through commit so concurrent setup requests cannot both win.
        var everyone = groups.findByNameForUpdate("Everyone").orElseThrow();
        if (users.count() > 0) throw new ResponseStatusException(HttpStatus.CONFLICT, "An administrator already exists");
        if (io.printle.guest.GuestAccess.isGuest(request.email())) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, io.printle.guest.GuestAccess.RESERVED_MESSAGE);
        if (!bootstrap.acceptsSetupCode(request.setupCode()))
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Enter the latest setup code from the server logs");
        var admin = users.save(new AppUser(request.email(), request.displayName(), passwords.encode(request.password()), Role.ADMIN));
        everyone.addMember(admin);
        audit.record(admin, "SETUP_ADMIN", "USER", admin.getId().toString(), "First-run administrator");
    }

    @GetMapping("/me")
    public UserView me(Authentication authentication) {
        var user = users.findByEmailIgnoreCase(authentication.getName()).orElseThrow();
        return new UserView(user.getId().toString(), user.getEmail(), user.getDisplayName(), user.getRole().name(), user.isPasswordChangeRequired(), fakePrinter && user.getRole() == Role.ADMIN,
            user.getRole() == Role.ADMIN && !settings.current().isSetupCompleted(),
            io.printle.guest.GuestAccess.isGuest(authentication));
    }
    @PostMapping("/password") @ResponseStatus(HttpStatus.NO_CONTENT) @Transactional
    public void changePassword(Authentication authentication, HttpServletRequest http, @Valid @RequestBody PasswordChange request) {
        var user = users.findByEmailIgnoreCase(authentication.getName()).orElseThrow();
        if (!passwords.matches(request.currentPassword(), user.getPasswordHash()))
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Current password is incorrect");
        if (request.currentPassword().equals(request.newPassword()))
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Choose a different password");
        user.changePassword(passwords.encode(request.newPassword()));
        audit.record(user, "PASSWORD_CHANGED", "USER", user.getId().toString(), "Self-service password change");
        var current = http.getSession(false);
        revokeOtherSessions(user.getEmail(), current == null ? null : current.getId());
    }

    private void revokeOtherSessions(String email, String currentId) {
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override public void afterCommit() {
                for (Object principal : sessions.getAllPrincipals()) {
                    if (principal instanceof UserDetails details && details.getUsername().equalsIgnoreCase(email)) {
                        sessions.getAllSessions(principal, false).forEach(session -> {
                            if (currentId == null || !currentId.equals(session.getSessionId())) session.expireNow();
                        });
                    }
                }
            }
        });
    }
    public record PasswordChange(@NotBlank String currentPassword, @NotBlank @Size(min=12, max=128) String newPassword) {}
    public record SetupRequest(@NotBlank @Email String email, @NotBlank @Size(min=1, max=80) String displayName, @NotBlank @Size(min=12, max=128) String password, String setupCode) {}
    public record UserView(String id, String email, String displayName, String role, boolean passwordChangeRequired, boolean fakePrinter, boolean setupRequired, boolean guest) {}
}
