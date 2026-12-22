package io.printle.ipp;

import com.hp.jipp.encoding.*;
import com.hp.jipp.model.*;
import io.printle.job.*;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;

import java.io.*;
import java.net.InetAddress;
import java.net.URI;
import java.nio.file.Path;
import java.util.*;
import java.util.concurrent.atomic.AtomicInteger;

/** RFC 8010/8011 IPP client using com.hp.jipp:jipp-core. */
@Component
public class DirectIppClient {
    private final IppTransport transport;
    private final AtomicInteger sequence = new AtomicInteger();

    private final PrinterCredentials credentials;

    public DirectIppClient(IppTransport transport, PrinterCredentials credentials) {
        this.transport = transport;
        this.credentials = credentials;
    }

    public static String validateUri(String value) {
        try {
            URI uri = URI.create(value == null ? "" : value.trim());
            String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase();
            // Printers often show their address as http(s)://; that is IPP (or IPPS) over the same connection.
            if ((scheme.equals("http") || scheme.equals("https")) && uri.getRawAuthority() != null) {
                // Keep the web scheme's implicit port; ipp(s):// alone would mean port 631.
                String authority = uri.getPort() == -1 ? uri.getRawAuthority() + (scheme.equals("https") ? ":443" : ":80") : uri.getRawAuthority();
                scheme = scheme.equals("https") ? "ipps" : "ipp";
                uri = URI.create(scheme + "://" + authority
                    + (uri.getRawPath() == null || uri.getRawPath().isEmpty() ? "/ipp/print" : uri.getRawPath())
                    + (uri.getRawQuery() == null ? "" : "?" + uri.getRawQuery()) + (uri.getRawFragment() == null ? "" : "#" + uri.getRawFragment()));
            }
            String host = uri.getHost() == null ? "" : uri.getHost().toLowerCase();
            if (!(scheme.equals("ipp") || scheme.equals("ipps"))
                || host.isBlank()
                || uri.getRawUserInfo() != null || uri.getRawFragment() != null || uri.getRawQuery() != null
                || uri.getPort() == 0 || uri.getPort() > 65535 || uri.toString().length() > 1024
                || blockedHost(host))
                throw new IllegalArgumentException();
            return uri.toASCIIString();
        } catch (IllegalArgumentException e) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Enter an ipp://, ipps://, http:// or https:// printer link on your network, without a password, ? or #");
        }
    }

    /** Reject obvious unsafe URIs; DNS destinations are also checked by the transport. */
    static boolean blockedHost(String host) {
        String name = host.startsWith("[") && host.endsWith("]") ? host.substring(1, host.length() - 1) : host;
        if (name.endsWith(".")) name = name.substring(0, name.length() - 1);
        if (name.equals("localhost") || name.endsWith(".localhost") || name.equals("metadata.google.internal")
            || name.equals("metadata.google.internal.")) return true;
        if (!name.matches("\\d+\\.\\d+\\.\\d+\\.\\d+") && !name.contains(":")) return false;
        try {
            return PrinterDnsResolver.blocked(InetAddress.getByName(name));
        } catch (Exception e) {
            return true;
        }
    }

    static boolean tlsScheme(String scheme) {
        return "ipps".equals(scheme) || "https".equals(scheme);
    }

    static URI printerUri(URI uri) {
        String scheme = uri.getScheme().toLowerCase();
        if ("ipp".equals(scheme) || "ipps".equals(scheme)) return uri;
        String ippScheme = tlsScheme(scheme) ? "ipps" : "ipp";
        return URI.create(ippScheme + "://" + uri.getRawAuthority()
            + (uri.getRawPath() == null || uri.getRawPath().isEmpty() ? "/" : uri.getRawPath()));
    }

    static URI transportUri(URI uri) {
        String scheme = uri.getScheme().toLowerCase();
        if ("http".equals(scheme) || "https".equals(scheme)) return uri;
        String httpScheme = tlsScheme(scheme) ? "https" : "http";
        String path = uri.getRawPath() == null || uri.getRawPath().isEmpty() ? "/" : uri.getRawPath();
        return URI.create(httpScheme + "://" + uri.getRawAuthority() + (uri.getPort() < 0 ? ":631" : "") + path);
    }

    public Capabilities inspect(String endpoint) { return inspect(endpoint, null); }

    public Capabilities inspect(String endpoint, byte[] supplied) {
        var opAttrs = List.<Attribute<?>>of(
            Types.requestedAttributes.of(
                "printer-name", "printer-location", "printer-state", "printer-state-reasons",
                "printer-is-accepting-jobs", "document-format-supported", "operations-supported",
                "color-supported", "sides-supported", "media-supported", "copies-supported",
                "print-color-mode-supported"
            )
        );
        var request = packet(Operation.getPrinterAttributes, endpoint, null, opAttrs);
        var response = exchange(endpoint, request, null, supplied);

        var formats = response.getStrings(Tag.printerAttributes, Types.documentFormatSupported);
        if (!formats.contains("application/pdf"))
            throw new ResponseStatusException(HttpStatus.UNPROCESSABLE_ENTITY, "This printer does not accept PDF documents directly. Register a printer that supports application/pdf.");

        var opEnums = response.getValues(Tag.printerAttributes, Types.operationsSupported);
        var operations = opEnums.stream().map(Operation::getCode).toList();
        if (!(operations.contains(2) || operations.containsAll(List.of(5, 6))) || !operations.containsAll(List.of(8, 9)))
            throw new ResponseStatusException(HttpStatus.UNPROCESSABLE_ENTITY, "This printer must support Print-Job (or Create-Job/Send-Document), Get-Job-Attributes, and Cancel-Job");

        if (supplied != null && operations.contains(Operation.validateJob.getCode())) {
            var validation = packet(Operation.validateJob, endpoint, null, List.of(Types.documentFormat.of("application/pdf")));
            exchange(endpoint, validation, null, supplied);
        }

        String name = response.getString(Tag.printerAttributes, Types.printerName);
        if (name == null || name.isBlank()) name = "IPP printer";
        String location = response.getString(Tag.printerAttributes, Types.printerLocation);
        if (location == null) location = "";

        PrinterState printerState = response.getValue(Tag.printerAttributes, Types.printerState);
        String status = (printerState != null && printerState.getCode() == 5) ? "ERROR" : "ONLINE";

        Boolean accepting = response.getValue(Tag.printerAttributes, Types.printerIsAcceptingJobs);
        Boolean color = response.getValue(Tag.printerAttributes, Types.colorSupported);

        var sides = response.getStrings(Tag.printerAttributes, Types.sidesSupported);
        var media = response.getStrings(Tag.printerAttributes, Types.mediaSupported);
        var reasons = response.getStrings(Tag.printerAttributes, Types.printerStateReasons);
        var colorModes = response.getStrings(Tag.printerAttributes, Types.printColorModeSupported);

        var copiesRange = response.getValue(Tag.printerAttributes, Types.copiesSupported);
        int maxCopies = copiesRange != null ? copiesRange.getLast() : Integer.MAX_VALUE;
        boolean colorCapable = Boolean.TRUE.equals(color) || colorModes.stream().anyMatch(DirectIppClient::isColorMode);

        return new Capabilities(name, location, status, accepting != null ? accepting : true,
            colorCapable, sides, media, reasons, colorModes, maxCopies, operations);
    }

    public PreparedSubmission prepare(String endpoint, UUID key, String user, int copies, ColorMode color, DuplexMode duplex) {
        var caps = inspect(endpoint);
        if (!caps.accepting()) throw new ResponseStatusException(HttpStatus.CONFLICT, "The printer is not accepting jobs");
        if (copies > caps.maxCopies()) throw new ResponseStatusException(HttpStatus.CONFLICT, "The printer supports at most " + caps.maxCopies() + " copies per job");
        String sides = switch (duplex) {
            case TWO_SIDED_LONG_EDGE -> "two-sided-long-edge";
            case TWO_SIDED_SHORT_EDGE -> "two-sided-short-edge";
            default -> "one-sided";
        };
        if (!caps.sides().isEmpty() && !caps.sides().contains(sides)) throw new ResponseStatusException(HttpStatus.CONFLICT, "The printer does not support the selected sides setting");
        boolean wantsColor = color == ColorMode.COLOR;
        if (wantsColor && !caps.color()) throw new ResponseStatusException(HttpStatus.CONFLICT, "The printer does not support color");
        if (!caps.colorModes().isEmpty() && caps.colorModes().stream().noneMatch(wantsColor ? DirectIppClient::isColorMode : DirectIppClient::isMonoMode))
            throw new ResponseStatusException(HttpStatus.CONFLICT, "The printer cannot guarantee the selected color mode");
        String mode = preferredColorMode(caps.colorModes(), wantsColor);
        boolean staged = !caps.operations().contains(2) && caps.operations().containsAll(List.of(5, 6));

        var opAttrs = new ArrayList<Attribute<?>>();
        opAttrs.add(Types.jobName.of("printLe-" + key));
        opAttrs.add(Types.ippAttributeFidelity.of(true));
        if (!staged) opAttrs.add(Types.documentFormat.of("application/pdf"));

        var jobAttrs = new ArrayList<Attribute<?>>();
        if (caps.maxCopies() > 1) jobAttrs.add(Types.copies.of(copies));
        if (!caps.sides().isEmpty()) jobAttrs.add(Types.sides.of(sides));
        // A color-capable printer must receive an explicit mode even when it omits
        // the supported-mode list; attribute fidelity requires it to honor or reject it.
        if (caps.color() || !caps.colorModes().isEmpty()) jobAttrs.add(Types.printColorMode.of(mode));

        AttributeGroup jobGroup = jobAttrs.isEmpty() ? null : AttributeGroup.groupOf(Tag.jobAttributes, jobAttrs);
        var request = packet(staged ? Operation.createJob : Operation.printJob, endpoint, user, opAttrs, jobGroup);
        return new PreparedSubmission(endpoint, request, staged);
    }

    public Submission submit(PreparedSubmission prepared, Path file) {
        var response = exchange(prepared.endpoint(), prepared.packet(), prepared.staged() ? null : file);
        Integer id = response.getValue(Tag.jobAttributes, Types.jobId);
        if (id == null) id = response.getValue(Tag.operationAttributes, Types.jobId);
        if (id == null || id <= 0) throw new IppException("Printer did not return a valid job ID");

        JobState jobState = response.getValue(Tag.jobAttributes, Types.jobState);
        if (jobState == null) jobState = response.getValue(Tag.operationAttributes, Types.jobState);
        String stateStr = jobState != null ? jobState.getName() : (prepared.staged() ? "pending-held" : "pending");

        var reasons = response.getStrings(Tag.jobAttributes, Types.jobStateReasons);
        if (reasons.isEmpty()) reasons = response.getStrings(Tag.operationAttributes, Types.jobStateReasons);
        String reasonsStr = reasons.isEmpty() ? (prepared.staged() ? "job-incoming" : "none") : String.join(",", reasons);
        boolean colorRejected = response.getCode() != 0 && colorModeUnsupported(response);

        return new Submission(id, prepared.endpoint(), stateStr, reasonsStr, colorRejected);
    }

    public void send(String endpoint, int id, String user, Path file) {
        var opAttrs = List.<Attribute<?>>of(
            Types.jobId.of(id),
            Types.documentFormat.of("application/pdf"),
            Types.lastDocument.of(true)
        );
        var request = packet(Operation.sendDocument, endpoint, user, opAttrs);
        exchange(endpoint, request, file);
    }

    public IppStatus status(String endpoint, int id, String user) {
        var opAttrs = List.<Attribute<?>>of(
            Types.jobId.of(id),
            Types.requestedAttributes.of("job-state", "job-state-reasons")
        );
        var request = packet(Operation.getJobAttributes, endpoint, user, opAttrs);
        var response = exchange(endpoint, request, null);

        JobState jobState = response.getValue(Tag.jobAttributes, Types.jobState);
        if (jobState == null) jobState = response.getValue(Tag.operationAttributes, Types.jobState);
        String stateStr = jobState != null ? jobState.getName() : "pending";

        var reasons = response.getStrings(Tag.jobAttributes, Types.jobStateReasons);
        if (reasons.isEmpty()) reasons = response.getStrings(Tag.operationAttributes, Types.jobStateReasons);
        String reasonsStr = reasons.isEmpty() ? "none" : String.join(",", reasons);

        return new IppStatus(id, stateStr, reasonsStr);
    }

    public Submission findJob(String endpoint, UUID key, String user) {
        var opAttrs = List.<Attribute<?>>of(
            Types.whichJobs.of("all"),
            Types.myJobs.of(true),
            Types.requestedAttributes.of("job-name", "job-id", "job-state", "job-state-reasons")
        );
        var request = packet(Operation.getJobs, endpoint, user, opAttrs);
        var response = exchange(endpoint, request, null);

        String targetJobName = "printLe-" + key;
        for (var group : response.getAttributeGroups()) {
            if (group.getTag() == Tag.jobAttributes) {
                String jobName = group.getString(Types.jobName);
                Integer jobId = group.getValue(Types.jobId);
                if (targetJobName.equals(jobName) && jobId != null && jobId > 0) {
                    JobState jobState = group.getValue(Types.jobState);
                    String stateStr = jobState != null ? jobState.getName() : "pending";
                    var reasons = group.getStrings(Types.jobStateReasons);
                    String reasonsStr = reasons.isEmpty() ? "none" : String.join(",", reasons);
                    return new Submission(jobId, endpoint, stateStr, reasonsStr);
                }
            }
        }
        return null;
    }

    public void cancel(String endpoint, int id, String user) {
        var opAttrs = List.<Attribute<?>>of(
            Types.jobId.of(id)
        );
        var request = packet(Operation.cancelJob, endpoint, user, opAttrs);
        exchange(endpoint, request, null);
    }

    private IppPacket packet(Operation operation, String endpoint, String user, List<Attribute<?>> extraOpAttrs, AttributeGroup... extraGroups) {
        int reqId = sequence.incrementAndGet();
        var opAttrs = new ArrayList<Attribute<?>>();
        opAttrs.add(Types.attributesCharset.of("utf-8"));
        opAttrs.add(Types.attributesNaturalLanguage.of("en"));
        opAttrs.add(Types.printerUri.of(printerUri(URI.create(validateUri(endpoint)))));
        if (user != null) {
            opAttrs.add(Types.requestingUserName.of(user));
        }
        if (extraOpAttrs != null) {
            opAttrs.addAll(extraOpAttrs);
        }
        var groups = new ArrayList<AttributeGroup>();
        groups.add(AttributeGroup.groupOf(Tag.operationAttributes, opAttrs));
        if (extraGroups != null) {
            for (var g : extraGroups) {
                if (g != null && !g.isEmpty()) {
                    groups.add(g);
                }
            }
        }
        return new IppPacket(0x0101, operation.getCode(), reqId, groups);
    }

    private IppPacket exchange(String endpoint, IppPacket packet, Path file) {
        return exchange(endpoint, packet, file, null);
    }

    private IppPacket exchange(String endpoint, IppPacket packet, Path file, byte[] supplied) {
        try {
            var target = transportUri(URI.create(validateUri(endpoint)));
            var baos = new ByteArrayOutputStream();
            packet.write(baos);
            String authorization = credentials.authorization(endpoint, supplied);
            byte[] bytes = transport.exchange(target, baos.toByteArray(), file, authorization);
            var resPacket = IppPacket.parse(new ByteArrayInputStream(bytes));
            if (resPacket.getRequestId() != packet.getRequestId()) throw new IppException("Invalid IPP response header");
            int code = resPacket.getCode();
            if (code > 0x00ff) {
                String message = authorization == null ? resPacket.getString(Tag.operationAttributes, Types.statusMessage) : null;
                throw new IppException("Printer rejected the IPP request (0x" + Integer.toHexString(code) + "): " + (message != null ? message : "unsupported operation or settings"));
            }
            return resPacket;
        } catch (ResponseStatusException e) { throw e; }
        catch (Exception e) { throw new IppException("Could not communicate with the IPP printer; check its address, network access, and TLS certificate"); }
    }

    public record Submission(int jobId, String endpoint, String state, String reasons, boolean colorRejected) {
        public Submission(int jobId, String endpoint, String state, String reasons) { this(jobId, endpoint, state, reasons, false); }
    }

    private static boolean isColorMode(String mode) {
        return "color".equals(mode) || "process-color".equals(mode) || "highlight".equals(mode);
    }
    private static boolean isMonoMode(String mode) {
        return "monochrome".equals(mode) || "process-monochrome".equals(mode) || "bi-level".equals(mode);
    }
    private static String preferredColorMode(List<String> modes, boolean color) {
        for (String candidate : color ? List.of("color", "process-color", "highlight") : List.of("monochrome", "process-monochrome", "bi-level"))
            if (modes.contains(candidate)) return candidate;
        return color ? "color" : "monochrome";
    }
    private static boolean colorModeUnsupported(IppPacket response) {
        for (var group : response.getAttributeGroups()) {
            if (group.getTag() != Tag.unsupportedAttributes) continue;
            for (var attribute : group) if ("print-color-mode".equals(attribute.getName())) return true;
        }
        return false;
    }
    public record IppStatus(int jobId, String state, String reasons) {}

    public static final class AuthenticationRejected extends IppException {
        public AuthenticationRejected() { super("Printer authentication failed. Check the credentials and HTTP Basic support."); }
    }

    public static class IppException extends ResponseStatusException {
        public IppException(String message) { super(HttpStatus.BAD_GATEWAY, message); }
    }
    public record Capabilities(String name, String location, String status, boolean accepting, boolean color,
                               List<String> sides, List<String> media, List<String> reasons, List<String> colorModes, int maxCopies, List<Integer> operations) {}
    public record PreparedSubmission(String endpoint, IppPacket packet, boolean staged) {}
}
