package io.printle.job;

import io.printle.config.PrintleProperties;
import io.printle.guest.GuestAccess;
import io.printle.ratelimit.RateLimitExceededException;
import io.printle.ratelimit.RateLimitService;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

@RestController
@RequestMapping("/api/jobs")
public class JobController {
    private final JobService service; private final PrintleProperties properties;
    private final RateLimitService rateLimitService; private final io.printle.config.InstanceSettingsService settings;
    public JobController(JobService service, PrintleProperties properties, RateLimitService rateLimitService, io.printle.config.InstanceSettingsService settings) {
        this.service = service; this.properties = properties; this.rateLimitService = rateLimitService; this.settings = settings;
    }

    @GetMapping @Transactional(readOnly = true)
    public List<JobView> list(Authentication auth, jakarta.servlet.http.HttpSession session) {
        return service.list(auth.getName()).stream().filter(job -> visible(auth, session, job.getId())).map(JobView::from).toList();
    }
    @GetMapping("/quota") public JobService.QuotaView quota(Authentication auth) { return service.quota(auth.getName(), properties.defaultMonthlyPageQuota()); }
    @PostMapping @ResponseStatus(HttpStatus.CREATED)
    public JobView upload(Authentication auth, jakarta.servlet.http.HttpSession session, @RequestPart("file") MultipartFile file,
                          @RequestParam(defaultValue = "1") int copies,
                          @RequestParam(defaultValue = "MONOCHROME") ColorMode colorMode,
                          @RequestParam(defaultValue = "ONE_SIDED") DuplexMode duplexMode,
                          @RequestParam(defaultValue = "") String pages) {
        // Simple mode has no upload limit, like the original printLe.
        var limit = GuestAccess.isGuest(auth.getName()) ? RateLimitService.RateLimitResult.ok() : rateLimitService.tryUpload(auth.getName());
        if (!limit.allowed()) {
            throw new RateLimitExceededException("Too many upload requests. Please try again later.", limit.retryAfterSeconds());
        }
        var job = service.create(auth.getName(), file, copies, colorMode, duplexMode, pages);
        if (GuestAccess.isGuest(auth.getName())) guestJobs(session).add(job.getId());
        // With holding turned off, and always for guests, documents go straight to the default printer.
        var policy = settings.current();
        if ((!policy.isHoldJobs() || GuestAccess.isGuest(auth.getName())) && policy.getDefaultPrinterId() != null) {
            try { return JobView.from(service.release(auth.getName(), job.getId(), policy.getDefaultPrinterId())); }
            catch (org.springframework.web.server.ResponseStatusException printFailed) {
                // Report the job as it now stands: still held, or SUBMISSION_UNKNOWN if the printer may have it already.
                org.slf4j.LoggerFactory.getLogger(JobController.class).warn("Automatic print of {} failed: {}", job.getId(), printFailed.getReason());
                return JobView.from(service.find(job.getId()));
            }
        }
        return JobView.from(job);
    }
    @DeleteMapping("/{id}") @ResponseStatus(HttpStatus.NO_CONTENT)
    public void cancel(Authentication auth, jakarta.servlet.http.HttpSession session, @PathVariable UUID id) { requireVisible(auth, session, id); service.cancel(auth.getName(), id); }
    @PostMapping("/{id}/release")
    public JobView release(Authentication auth, jakarta.servlet.http.HttpSession session, @PathVariable UUID id, @RequestParam(required = false) UUID printerId) { requireVisible(auth, session, id); return JobView.from(service.release(auth.getName(), id, printerId)); }
    @PostMapping("/{id}/retry")
    public JobView retry(Authentication auth, jakarta.servlet.http.HttpSession session, @PathVariable UUID id) { requireVisible(auth, session, id); return JobView.from(service.retry(auth.getName(), id)); }
    @PostMapping("/{id}/flip")
    public JobView flip(Authentication auth, jakarta.servlet.http.HttpSession session, @PathVariable UUID id, @RequestParam(defaultValue = "false") boolean reverse) { requireVisible(auth, session, id); return JobView.from(service.confirmFlip(auth.getName(), id, reverse)); }

    // Everyone printing without signing in shares the Guest account, so each browser only sees its own documents.
    @SuppressWarnings("unchecked")
    private static java.util.Set<UUID> guestJobs(jakarta.servlet.http.HttpSession session) {
        synchronized (org.springframework.web.util.WebUtils.getSessionMutex(session)) {
            var jobs = (java.util.Set<UUID>) session.getAttribute("guestJobs");
            if (jobs == null) { jobs = java.util.concurrent.ConcurrentHashMap.newKeySet(); session.setAttribute("guestJobs", jobs); }
            return jobs;
        }
    }
    private static boolean visible(Authentication auth, jakarta.servlet.http.HttpSession session, UUID id) {
        return !GuestAccess.isGuest(auth.getName()) || guestJobs(session).contains(id);
    }
    private static void requireVisible(Authentication auth, jakarta.servlet.http.HttpSession session, UUID id) {
        if (!visible(auth, session, id)) throw new org.springframework.web.server.ResponseStatusException(HttpStatus.NOT_FOUND, "Job not found");
    }

    public record JobView(UUID id, String filename, long sizeBytes, int pages, int copies, ColorMode colorMode,
                          DuplexMode duplexMode, JobStatus status, Instant createdAt, Integer ippJobId,
                          String ippUri, String ippStateReasons, Instant submittedAt, Instant completedAt, Instant expiresAt,
                          UUID printerId, String printerName, java.math.BigDecimal estimatedCost, Integer costRateVersion, Instant pricedAt, int attempt,
                          String manualPhase, String pageRange, Integer oddIppJobId, Integer evenIppJobId) {
        static JobView from(PrintJob job) { return new JobView(job.getId(), job.getOriginalFilename(), job.getSizeBytes(), job.getPages(), job.getCopies(), job.getColorMode(), job.getDuplexMode(), job.getStatus(), job.getCreatedAt(), job.getIppJobId(), job.getIppUri(), job.getIppStateReasons(), job.getSubmittedAt(), job.getCompletedAt(), job.getExpiresAt(), job.getPrinter() == null ? null : job.getPrinter().getId(), job.getPrinter() == null ? null : job.getPrinter().getName(), job.getEstimatedCost(), job.getCostRateVersion(), job.getPricedAt(), job.getAttempt(), job.getManualPhase(), job.getPageRange(), job.getOddIppJobId(), job.getEvenIppJobId()); }
    }
}
