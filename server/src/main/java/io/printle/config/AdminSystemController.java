package io.printle.config;

import io.printle.audit.AuditService;
import io.printle.printer.PrinterRepository;
import io.printle.user.AppUserRepository;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.Authentication;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;
import java.nio.file.*;
import java.time.ZoneId;
import java.util.Map;

@RestController
@RequestMapping("/api/admin/system")
@PreAuthorize("hasRole('ADMIN')")
public class AdminSystemController {
    private final InstanceSettingsService service; private final PrinterRepository printers; private final PrintleProperties properties;
    private final AppUserRepository users; private final AuditService audit;
    public AdminSystemController(InstanceSettingsService service, PrinterRepository printers, PrintleProperties properties, AppUserRepository users, AuditService audit) {
        this.service = service; this.printers = printers; this.properties = properties; this.users = users; this.audit = audit;
    }
    @GetMapping("/settings") @Transactional public SettingsView settings() { return SettingsView.from(service.current()); }
    @PutMapping("/settings") @Transactional public SettingsView update(@Valid @RequestBody UpdateSettings request, Authentication auth) {
        try { ZoneId.of(request.quotaTimezone()); } catch (Exception e) { throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Unknown quota timezone"); }
        var value = service.current(); value.update(request.defaultMonthlyPageQuota(), request.quotaTimezone(), request.heldJobTtlHours(), request.completedRetentionHours(), request.failedRetentionHours(), request.maxCopies(), request.maxPagesPerJob(), request.colorPrintingAllowed());
        var actor = users.findByEmailIgnoreCase(auth.getName()).orElseThrow(); audit.record(actor, "SETTINGS_UPDATED", "INSTANCE", "1", "Print and retention policy changed");
        return SettingsView.from(value);
    }
    /** How jobs flow, who pays attention to page limits, and who can sign up. */
    @PutMapping("/workflow") @Transactional public SettingsView workflow(@Valid @RequestBody UpdateWorkflow request, Authentication auth) {
        if (request.defaultPrinterId() != null && printers.findById(request.defaultPrinterId()).isEmpty())
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "That printer no longer exists");
        if (!request.holdJobs() && request.defaultPrinterId() == null)
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Choose a printer for documents to print on straight away");
        for (var email : request.allowedEmails() == null ? java.util.List.<String>of() : request.allowedEmails())
            if (!email.isBlank() && !email.trim().matches("[^\\s@]+@[^\\s@]+\\.[^\\s@]+")) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "\"" + email.trim() + "\" is not an email address");
        var value = service.current();
        value.updateWorkflow(request.holdJobs(), request.quotaEnabled(), request.signupMode(), request.allowedEmails(), request.defaultPrinterId());
        var actor = users.findByEmailIgnoreCase(auth.getName()).orElseThrow(); audit.record(actor, "SETTINGS_UPDATED", "INSTANCE", "1", "Printing and sign-up settings changed");
        return SettingsView.from(value);
    }
    @PostMapping("/setup/complete") @Transactional public SettingsView completeSetup(Authentication auth) {
        var value = service.current(); value.completeSetup();
        var actor = users.findByEmailIgnoreCase(auth.getName()).orElseThrow(); audit.record(actor, "SETUP_COMPLETED", "INSTANCE", "1", "Setup wizard finished");
        return SettingsView.from(value);
    }
    @GetMapping("/diagnostics") public Map<String, Object> diagnostics() {
        boolean storageWritable = Files.isWritable(Path.of(properties.storagePath()).toAbsolutePath().normalize());
        long registered = printers.countByIppUriIsNotNull();
        return Map.of("database", "ok", "storage", storageWritable ? "ok" : "not-writable",
            "printing", "IPP", "registeredPrinters", registered);

    }
    public record UpdateSettings(@Min(1) @Max(1000000) int defaultMonthlyPageQuota, @NotBlank String quotaTimezone,
        @Min(1) @Max(8760) int heldJobTtlHours, @Min(1) @Max(87600) int completedRetentionHours,
        @Min(1) @Max(87600) int failedRetentionHours, @Min(1) @Max(100) int maxCopies,
        @Min(1) @Max(10000) int maxPagesPerJob, boolean colorPrintingAllowed) {}
    public record UpdateWorkflow(boolean holdJobs, boolean quotaEnabled, @NotNull SignupMode signupMode,
        @Size(max = 500) java.util.List<@Size(max = 254) String> allowedEmails, java.util.UUID defaultPrinterId) {}
    public record SettingsView(int defaultMonthlyPageQuota, String quotaTimezone, int heldJobTtlHours,
        int completedRetentionHours, int failedRetentionHours, int maxCopies, int maxPagesPerJob,
        boolean colorPrintingAllowed, java.time.Instant updatedAt, boolean setupCompleted, boolean holdJobs,
        boolean quotaEnabled, SignupMode signupMode, java.util.List<String> allowedEmails, java.util.UUID defaultPrinterId) {
        static SettingsView from(InstanceSettings s) { return new SettingsView(s.getDefaultMonthlyPageQuota(), s.getQuotaTimezone(), s.getHeldJobTtlHours(), s.getCompletedRetentionHours(), s.getFailedRetentionHours(), s.getMaxCopies(), s.getMaxPagesPerJob(), s.isColorPrintingAllowed(), s.getUpdatedAt(), s.isSetupCompleted(), s.isHoldJobs(), s.isQuotaEnabled(), s.getSignupMode(), s.getSignupAllowedEmails(), s.getDefaultPrinterId()); }
    }
}
