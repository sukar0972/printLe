package io.printle.config;

import jakarta.persistence.*;
import java.time.Instant;

@Entity
@Table(name = "instance_settings")
public class InstanceSettings {
    @Id private int id;
    @Column(name = "default_monthly_page_quota", nullable = false) private int defaultMonthlyPageQuota;
    @Column(name = "quota_timezone", nullable = false, length = 80) private String quotaTimezone;
    @Column(name = "held_job_ttl_hours", nullable = false) private int heldJobTtlHours;
    @Column(name = "completed_retention_hours", nullable = false) private int completedRetentionHours;
    @Column(name = "failed_retention_hours", nullable = false) private int failedRetentionHours;
    @Column(name = "max_copies", nullable = false) private int maxCopies;
    @Column(name = "max_pages_per_job", nullable = false) private int maxPagesPerJob;
    @Column(name = "color_printing_allowed", nullable = false) private boolean colorPrintingAllowed;
    @Column(name = "updated_at", nullable = false) private Instant updatedAt;
    @Column(name = "setup_completed", nullable = false) private boolean setupCompleted;
    @Column(name = "hold_jobs", nullable = false) private boolean holdJobs = true;
    @Column(name = "quota_enabled", nullable = false) private boolean quotaEnabled = true;
    @Enumerated(EnumType.STRING) @Column(name = "signup_mode", nullable = false, length = 10) private SignupMode signupMode = SignupMode.NONE;
    @Column(name = "signup_allowed_emails", nullable = false) private String signupAllowedEmails = "";
    @Column(name = "default_printer_id") private java.util.UUID defaultPrinterId;
    protected InstanceSettings() {}
    public InstanceSettings(PrintleProperties properties) {
        id = 1; defaultMonthlyPageQuota = properties.defaultMonthlyPageQuota(); quotaTimezone = properties.quotaTimezone();
        heldJobTtlHours = Math.toIntExact(properties.heldJobTtl().toHours()); completedRetentionHours = Math.toIntExact(properties.completedJobRetention().toHours());
        failedRetentionHours = Math.toIntExact(properties.failedJobRetention().toHours()); maxCopies = 100; maxPagesPerJob = 1000;
        colorPrintingAllowed = true; updatedAt = Instant.now();
    }
    public int getDefaultMonthlyPageQuota() { return defaultMonthlyPageQuota; }
    public String getQuotaTimezone() { return quotaTimezone; }
    public int getHeldJobTtlHours() { return heldJobTtlHours; }
    public int getCompletedRetentionHours() { return completedRetentionHours; }
    public int getFailedRetentionHours() { return failedRetentionHours; }
    public int getMaxCopies() { return maxCopies; }
    public int getMaxPagesPerJob() { return maxPagesPerJob; }
    public boolean isColorPrintingAllowed() { return colorPrintingAllowed; }
    public Instant getUpdatedAt() { return updatedAt; }
    public boolean isSetupCompleted() { return setupCompleted; }
    public boolean isHoldJobs() { return holdJobs; }
    public boolean isQuotaEnabled() { return quotaEnabled; }
    public SignupMode getSignupMode() { return signupMode; }
    public java.util.UUID getDefaultPrinterId() { return defaultPrinterId; }
    /** Allowed sign-up addresses, lower-cased, one per entry. */
    public java.util.List<String> getSignupAllowedEmails() {
        return java.util.Arrays.stream(signupAllowedEmails.split("[\\s,;]+")).map(String::trim).filter(v -> !v.isEmpty())
            .map(v -> v.toLowerCase(java.util.Locale.ROOT)).distinct().toList();
    }
    public boolean allowsSignup(String email) {
        return switch (signupMode) {
            case OPEN -> true;
            case LIST -> getSignupAllowedEmails().contains(email.trim().toLowerCase(java.util.Locale.ROOT));
            case NONE -> false;
        };
    }
    public void updateWorkflow(boolean holdJobs, boolean quotaEnabled, SignupMode signupMode, java.util.List<String> allowedEmails, java.util.UUID defaultPrinterId) {
        this.holdJobs = holdJobs; this.quotaEnabled = quotaEnabled; this.signupMode = signupMode;
        this.signupAllowedEmails = String.join("\n", allowedEmails == null ? java.util.List.of() : allowedEmails.stream().map(String::trim).filter(v -> !v.isEmpty()).map(v -> v.toLowerCase(java.util.Locale.ROOT)).distinct().toList());
        this.defaultPrinterId = defaultPrinterId; this.updatedAt = Instant.now();
    }
    public void completeSetup() { this.setupCompleted = true; this.updatedAt = Instant.now(); }
    public void update(int defaultQuota, String timezone, int heldHours, int completedHours, int failedHours,
                       int maxCopies, int maxPages, boolean colorAllowed) {
        this.defaultMonthlyPageQuota = defaultQuota; this.quotaTimezone = timezone; this.heldJobTtlHours = heldHours;
        this.completedRetentionHours = completedHours; this.failedRetentionHours = failedHours; this.maxCopies = maxCopies;
        this.maxPagesPerJob = maxPages; this.colorPrintingAllowed = colorAllowed; this.updatedAt = Instant.now();
    }
}
