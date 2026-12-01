package io.printle.user;

import io.printle.audit.AuditService;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.Authentication;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.server.ResponseStatusException;

import java.io.IOException;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import io.printle.quota.QuotaService;

@RestController
@RequestMapping("/api/admin/users")
@PreAuthorize("hasRole('ADMIN')")
public class AdminUserController {
    private final AppUserRepository users; private final UserGroupRepository groups;
    private final PasswordEncoder passwords; private final AuditService audit;
    private final QuotaService quotas;
    private final org.springframework.security.core.session.SessionRegistry sessions;
    private final UserImportService userImportService;
    public AdminUserController(AppUserRepository users, UserGroupRepository groups, PasswordEncoder passwords, AuditService audit, QuotaService quotas, org.springframework.security.core.session.SessionRegistry sessions, UserImportService userImportService) {
        this.users = users; this.groups = groups; this.passwords = passwords; this.audit = audit; this.quotas = quotas; this.sessions = sessions; this.userImportService = userImportService;
    }
    @GetMapping public List<UserView> list() { return users.findAll().stream().map(UserView::from).toList(); }

    @PostMapping(value = "/import", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public UserImportService.ImportSummary importUsers(
        @RequestParam("file") MultipartFile file,
        @RequestParam(value = "dryRun", defaultValue = "false") boolean dryRun,
        Authentication auth) {
        if (file.isEmpty()) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "File is empty");
        try {
            return userImportService.importUsers(file.getInputStream(), dryRun, actor(auth));
        } catch (IOException e) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Could not read uploaded file", e);
        }
    }

    @PostMapping @ResponseStatus(HttpStatus.CREATED) @Transactional
    public UserView create(@Valid @RequestBody CreateUser request, Authentication auth) {
        if (io.printle.guest.GuestAccess.isGuest(request.email())) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, io.printle.guest.GuestAccess.RESERVED_MESSAGE);
        if (users.findByEmailIgnoreCase(request.email()).isPresent()) throw new ResponseStatusException(HttpStatus.CONFLICT, "Email is already in use");
        var user = users.save(new AppUser(request.email(), request.displayName(), passwords.encode(request.password()), request.role()));
        groups.findByName("Everyone").ifPresent(group -> group.addMember(user));
        audit.record(actor(auth), "USER_CREATED", "USER", user.getId().toString(), user.getEmail());
        return UserView.from(user);
    }

    @PutMapping("/{id}") @Transactional
    public UserView update(@PathVariable UUID id, @Valid @RequestBody UpdateUser request, Authentication auth) {
        var user = users.findById(id).orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND));
        if (io.printle.guest.GuestAccess.isGuest(user.getEmail()) && (request.role() != Role.USER
            || request.email() != null && !request.email().isBlank() && !io.printle.guest.GuestAccess.isGuest(request.email().trim())))
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "The Guest account can only be renamed, suspended or reactivated");
        if (!io.printle.guest.GuestAccess.isGuest(user.getEmail()) && io.printle.guest.GuestAccess.isGuest(request.email())) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, io.printle.guest.GuestAccess.RESERVED_MESSAGE);
        boolean removingLastAdmin = user.getRole() == Role.ADMIN && user.getStatus() == UserStatus.ACTIVE
            && (request.role() != Role.ADMIN || request.status() != UserStatus.ACTIVE)
            && users.countByRoleAndStatus(Role.ADMIN, UserStatus.ACTIVE) <= 1;
        if (removingLastAdmin) throw new ResponseStatusException(HttpStatus.CONFLICT, "The final active administrator cannot be suspended or demoted");
        if (request.email() != null && users.findByEmailIgnoreCase(request.email()).filter(other -> !other.getId().equals(id)).isPresent())
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Email is already in use");
        var actingUser = actor(auth);
        String previousEmail = user.getEmail();
        boolean revoke = user.getRole() != request.role() || user.getStatus() != request.status()
            || (request.email() != null && !request.email().isBlank() && !previousEmail.equalsIgnoreCase(request.email().trim()));
        user.update(request.email(), request.displayName(), request.role(), request.status(), request.monthlyPageQuota(), request.quotaExempt());
        if (revoke) revokeSessionsAfterCommit(previousEmail);
        audit.record(actingUser, "USER_UPDATED", "USER", user.getId().toString(), user.getEmail());
        return UserView.from(user);
    }
    @PostMapping("/{id}/quota-adjustments") @ResponseStatus(HttpStatus.NO_CONTENT) @Transactional
    public void adjustQuota(@PathVariable UUID id, @Valid @RequestBody QuotaAdjustment request, Authentication auth) {
        var user = users.findById(id).orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND));
        quotas.adjust(user, request.pages(), request.reason());
        audit.record(actor(auth), "QUOTA_ADJUSTED", "USER", id.toString(), request.pages() + " pages: " + request.reason());
    }
    @PostMapping("/{id}/password-reset") @ResponseStatus(HttpStatus.NO_CONTENT) @Transactional
    public void resetPassword(@PathVariable UUID id, @Valid @RequestBody PasswordReset request, Authentication auth) {
        var user = users.findById(id).orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND));
        // A known password would let anyone sign in as Guest outside simple mode's limits.
        if (io.printle.guest.GuestAccess.isGuest(user.getEmail())) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "The Guest account has no password");
        user.resetPassword(passwords.encode(request.temporaryPassword()));
        revokeSessionsAfterCommit(user.getEmail());
        audit.record(actor(auth), "PASSWORD_RESET", "USER", id.toString(), "Temporary password issued; change required");
    }
    private void revokeSessionsAfterCommit(String email) {
        org.springframework.transaction.support.TransactionSynchronizationManager.registerSynchronization(
            new org.springframework.transaction.support.TransactionSynchronization() {
                @Override public void afterCommit() {
                    for (Object principal : sessions.getAllPrincipals()) {
                        if (principal instanceof org.springframework.security.core.userdetails.UserDetails user
                            && user.getUsername().equalsIgnoreCase(email)) {
                            sessions.getAllSessions(principal, false).forEach(session -> session.expireNow());
                        }
                    }
                }
            });
    }

    private AppUser actor(Authentication auth) { return users.findByEmailIgnoreCase(auth.getName()).orElseThrow(); }

    public record CreateUser(@Email @NotBlank String email, @NotBlank @Size(max=120) String displayName,
                             @NotBlank @Size(min=12, max=128) String password, @NotNull Role role) {}
    public record UpdateUser(@Email String email, @NotBlank @Size(max=120) String displayName, @NotNull Role role, @NotNull UserStatus status,
                             @Min(0) Integer monthlyPageQuota, boolean quotaExempt) {}
    public record QuotaAdjustment(@Min(-100000) @Max(100000) int pages, @NotBlank @Size(max=255) String reason) {}
    public record PasswordReset(@NotBlank @Size(min=12, max=128) String temporaryPassword) {}
    public record UserView(UUID id, String email, String displayName, Role role, UserStatus status,
                           Integer monthlyPageQuota, boolean quotaExempt, Instant createdAt, Instant lastSignedInAt, boolean passwordChangeRequired) {
        static UserView from(AppUser u) { return new UserView(u.getId(), u.getEmail(), u.getDisplayName(), u.getRole(), u.getStatus(), u.getMonthlyPageQuota(), u.isQuotaExempt(), u.getCreatedAt(), u.getLastSignedInAt(), u.isPasswordChangeRequired()); }
    }
}
