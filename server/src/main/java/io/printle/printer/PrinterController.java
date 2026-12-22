package io.printle.printer;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.DecimalMin;
import org.springframework.http.HttpStatus;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.UUID;
import java.math.BigDecimal;
import java.time.Instant;
import org.springframework.security.core.Authentication;
import io.printle.audit.AuditService;
import io.printle.user.AppUserRepository;

@RestController
@RequestMapping("/api/printers")
public class PrinterController {
    private final PrinterRepository printers; private final PrinterService service; private final PrinterAccessService access;
    private final PrinterAclRepository acls; private final AuditService audit; private final AppUserRepository users;
    private final PrinterDiscovery discovery;
    private final io.printle.ratelimit.ClientAddressResolver addresses;
    public PrinterController(PrinterRepository printers, PrinterService service, PrinterAccessService access, PrinterAclRepository acls, AuditService audit, AppUserRepository users, PrinterDiscovery discovery, io.printle.ratelimit.ClientAddressResolver addresses) { this.addresses = addresses; this.discovery = discovery; this.printers = printers; this.service = service; this.access = access; this.acls = acls; this.audit = audit; this.users = users; }
    @GetMapping public List<PrinterView> list(Authentication auth) { return printers.findAll().stream().filter(p -> access.allowed(auth.getName(), p, PrinterPermission.VIEW) || access.allowed(auth.getName(), p, PrinterPermission.RELEASE_OWN)).map(PrinterView::from).toList(); }
    @PostMapping("/ipp") @ResponseStatus(HttpStatus.CREATED) @PreAuthorize("hasRole('ADMIN')")
    public PrinterView addIpp(@Valid @RequestBody AddIppPrinter request, Authentication auth,
                              jakarta.servlet.http.HttpServletRequest connection) {
        if ((request.username() != null || request.password() != null) && !addresses.isSecure(connection))
            throw new org.springframework.web.server.ResponseStatusException(HttpStatus.BAD_REQUEST, "HTTPS required. If using a host proxy, check PRINTLE_PROXY_ON_HOST and X-Forwarded-Proto");
        var printer = service.addIpp(request.name(), request.uri(), request.username(), request.password());
        record(auth, "IPP_PRINTER_CREATED", printer.getId(), printer.getIppUri());
        return PrinterView.from(printer);
    }
    public record AddIppPrinter(@NotBlank @Size(max=120) String name, @NotBlank @Size(max=1024) String uri,
                                @Size(max=255) String username, @Size(max=1024) String password) {
        @Override public String toString() { return "AddIppPrinter[redacted]"; }
    }

    public record PrinterLogin(@NotBlank @Size(max=255) String username, @NotBlank @Size(max=1024) String password) {
        @Override public String toString() { return "PrinterLogin[redacted]"; }
    }

    @PutMapping("/{id}/credentials") @PreAuthorize("hasRole('ADMIN')") @ResponseStatus(HttpStatus.NO_CONTENT)
    public void replaceCredentials(@PathVariable UUID id, @Valid @RequestBody PrinterLogin login,
                                   jakarta.servlet.http.HttpServletRequest connection, Authentication auth) {
        if (!addresses.isSecure(connection))
            throw new org.springframework.web.server.ResponseStatusException(HttpStatus.BAD_REQUEST, "HTTPS required. If using a host proxy, check PRINTLE_PROXY_ON_HOST and X-Forwarded-Proto");
        service.changeCredentials(id, login.username(), login.password());
        record(auth, "PRINTER_CREDENTIALS_UPDATED", id, null);
    }

    @DeleteMapping("/{id}/credentials") @PreAuthorize("hasRole('ADMIN')") @ResponseStatus(HttpStatus.NO_CONTENT)
    public void removeCredentials(@PathVariable UUID id, jakarta.servlet.http.HttpServletRequest connection, Authentication auth) {
        if (!addresses.isSecure(connection))
            throw new org.springframework.web.server.ResponseStatusException(HttpStatus.BAD_REQUEST, "Open printLe over HTTPS to manage printer credentials");
        service.changeCredentials(id, null, null);
        record(auth, "PRINTER_CREDENTIALS_REMOVED", id, null);
    }

    @GetMapping("/discover") @PreAuthorize("hasRole('ADMIN')")
    public List<DiscoveredPrinter> discover() {
        var known = printers.findAll().stream().map(Printer::getIppUri).filter(java.util.Objects::nonNull).collect(java.util.stream.Collectors.toSet());
        return discovery.discover().stream().map(p -> new DiscoveredPrinter(p.name(), p.uri(), p.encrypted(), p.color(), known.contains(p.uri()))).toList();
    }
    public record DiscoveredPrinter(String name, String uri, boolean encrypted, boolean color, boolean added) {}
    @PostMapping("/{id}/test-page") @PreAuthorize("hasRole('ADMIN')")
    public java.util.Map<String, Integer> testPage(@PathVariable UUID id, Authentication auth) {
        int job = service.printTestPage(id, auth.getName());
        record(auth, "PRINTER_TEST_PAGE", id, "IPP job " + job);
        return java.util.Map.of("ippJobId", job);
    }
    @PostMapping("/sync") @PreAuthorize("hasRole('ADMIN')")
    public List<PrinterView> sync(Authentication auth) { var result = service.refresh(); record(auth, "PRINTERS_SYNCHRONIZED", null, result.size() + " printers"); return result.stream().map(PrinterView::from).toList(); }
    @PutMapping("/{id}") @PreAuthorize("hasRole('ADMIN')")
    public PrinterView update(@PathVariable UUID id, @Valid @RequestBody UpdatePrinter request, Authentication auth) {
        var printer = printers.findById(id).orElseThrow(() -> new org.springframework.web.server.ResponseStatusException(HttpStatus.NOT_FOUND));
        printer.configure(request.name(), request.description(), request.location(), request.enabled(), request.maintenance(), request.errorPolicy(), request.monoPageRate(), request.colorPageRate());
        record(auth, "PRINTER_UPDATED", id, request.name()); return PrinterView.from(printers.save(printer));
    }
    @GetMapping("/{id}/acl") @PreAuthorize("hasRole('ADMIN')")
    public List<AclView> acl(@PathVariable UUID id) { return acls.findAllByPrinterId(id).stream().map(AclView::from).toList(); }
    @PutMapping("/{id}/acl") @PreAuthorize("hasRole('ADMIN')") @org.springframework.transaction.annotation.Transactional
    public List<AclView> replaceAcl(@PathVariable UUID id, @RequestBody List<@Valid AclRule> rules, Authentication auth) {
        var printer = printers.findById(id).orElseThrow(() -> new org.springframework.web.server.ResponseStatusException(HttpStatus.NOT_FOUND));
        acls.deleteAllByPrinterId(id);
        // Flush deletes before replacement inserts can reuse the unique rule keys.
        acls.flush();
        var result = acls.saveAll(rules.stream().map(r -> new PrinterAcl(printer, r.principalType(), r.principalId(), r.permission())).toList());
        record(auth, "PRINTER_ACL_REPLACED", id, result.size() + " rules"); return result.stream().map(AclView::from).toList();
    }
    private void record(Authentication auth, String action, UUID id, String details) { audit.record(users.findByEmailIgnoreCase(auth.getName()).orElseThrow(), action, "PRINTER", id == null ? null : id.toString(), details); }
    public record UpdatePrinter(@NotBlank @Size(max=120) String name, @Size(max=500) String description,
                                @Size(max=160) String location, boolean enabled, boolean maintenance,
                                @jakarta.validation.constraints.NotNull PrinterErrorPolicy errorPolicy,
                                @DecimalMin("0.0") @NotNull BigDecimal monoPageRate,
                                @DecimalMin("0.0") @NotNull BigDecimal colorPageRate) {}
    public record AclRule(@NotNull PrinterPrincipalType principalType, @NotNull UUID principalId, @NotNull PrinterPermission permission) {}
    public record AclView(UUID id, PrinterPrincipalType principalType, UUID principalId, PrinterPermission permission) {
        static AclView from(PrinterAcl acl) { return new AclView(acl.getId(), acl.getPrincipalType(), acl.getPrincipalId(), acl.getPermission()); }
    }
    public record PrinterView(UUID id, String name, String description, PrinterStatus status, String ippUri,
                              String location, boolean enabled, boolean maintenance, boolean colorCapable,
                              boolean duplexCapable, String mediaSupported, String stateReasons, PrinterErrorPolicy errorPolicy,
                              String transport, Instant lastSeenAt, BigDecimal monoPageRate, BigDecimal colorPageRate, int rateVersion) {
        static PrinterView from(Printer p) { return new PrinterView(p.getId(), p.getName(), p.getDescription(), p.getStatus(), p.getIppUri(), p.getLocation(), p.isEnabled(), p.isMaintenance(), p.isColorCapable(), p.isDuplexCapable(), p.getMediaSupported(), p.getStateReasons(), p.getErrorPolicy(), p.getTransport(), p.getLastSeenAt(), p.getMonoPageRate(), p.getColorPageRate(), p.getRateVersion()); }
    }
}
