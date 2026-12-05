package io.printle.fakeprinter;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import org.springframework.http.HttpStatus;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;
import java.io.IOException;

@RestController
@org.springframework.boot.autoconfigure.condition.ConditionalOnProperty(prefix = "printle", name = "fake-printer", havingValue = "true")
public class FakePrinterController {
    private final FakePrinterService printer;
    private final String host;
    public FakePrinterController(FakePrinterService printer,
                                 @org.springframework.beans.factory.annotation.Value("${printle.fake-printer-host:}") String host) {
        this.printer = printer;
        this.host = host.isBlank() ? null : host.trim();
    }

    public record View(boolean enabled, String localUri, String path,
                       java.util.List<FakePrinterService.JobView> jobs, java.util.List<FakePrinterService.Event> events) {}
    public record Enabled(boolean enabled) {}
    public record State(@NotBlank String state) {}

    @GetMapping("/api/admin/fake-printer") @PreAuthorize("hasRole('ADMIN')")
    public View view(HttpServletRequest request) {
        var snapshot = printer.snapshot();
        return new View(snapshot.enabled(), printerUri(request, snapshot.path()), snapshot.path(), snapshot.jobs(), snapshot.events());
    }

    /**
     * An address that Add printer accepts. Printer links may not point at loopback, so advertise the configured
     * host (Compose's service name), else the address this request arrived on, else a LAN address of this machine.
     */
    String printerUri(HttpServletRequest request, String path) {
        var candidates = new java.util.ArrayList<String>();
        if (host != null) candidates.add(host);
        candidates.add(request.getLocalAddr());
        try {
            for (var network : java.util.Collections.list(java.net.NetworkInterface.getNetworkInterfaces())) {
                if (!network.isUp() || network.isLoopback()) continue;
                for (var address : java.util.Collections.list(network.getInetAddresses()))
                    if (address instanceof java.net.Inet4Address) candidates.add(address.getHostAddress());
            }
        } catch (java.net.SocketException ignored) {
            // Fall through to the candidates found so far.
        }
        String fallback = null;
        for (String candidate : candidates) {
            if (candidate == null || candidate.isBlank()) continue;
            String uri = "ipp://" + (candidate.contains(":") && !candidate.startsWith("[") ? "[" + candidate + "]" : candidate) + ":" + request.getLocalPort() + path;
            if (fallback == null) fallback = uri;
            try {
                return io.printle.ipp.DirectIppClient.validateUri(uri);
            } catch (ResponseStatusException rejected) {
                // Loopback or link-local; try the next address.
            }
        }
        return fallback;
    }

    @PutMapping("/api/admin/fake-printer") @PreAuthorize("hasRole('ADMIN')") @ResponseStatus(HttpStatus.NO_CONTENT)
    public void configure(@RequestBody Enabled request) { printer.enable(request.enabled()); }

    @PutMapping("/api/admin/fake-printer/jobs/{id}") @PreAuthorize("hasRole('ADMIN')") @ResponseStatus(HttpStatus.NO_CONTENT)
    public void state(@PathVariable int id, @Valid @RequestBody State request) { printer.setState(id, request.state()); }

    @DeleteMapping("/api/admin/fake-printer/events") @PreAuthorize("hasRole('ADMIN')") @ResponseStatus(HttpStatus.NO_CONTENT)
    public void clear() { printer.clearEvents(); }

    // IPP clients have no browser session. The unguessable URL is available only to administrators.
    @PostMapping(value = "/api/fake-printer/ipp/{token}", consumes = "application/ipp", produces = "application/ipp")
    public byte[] ipp(@PathVariable String token, HttpServletRequest request) throws IOException {
        printer.checkAccess(token);
        if (request.getContentLengthLong() > FakePrinterService.MAX_BODY) throw new ResponseStatusException(HttpStatus.PAYLOAD_TOO_LARGE);
        byte[] body = request.getInputStream().readNBytes(FakePrinterService.MAX_BODY + 1);
        if (body.length > FakePrinterService.MAX_BODY) throw new ResponseStatusException(HttpStatus.PAYLOAD_TOO_LARGE);
        return printer.exchange(token, body);
    }
}
