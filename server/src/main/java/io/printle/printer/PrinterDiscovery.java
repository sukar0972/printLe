package io.printle.printer;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;

import javax.jmdns.JmDNS;
import javax.jmdns.ServiceInfo;
import java.io.IOException;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.util.*;
import java.util.concurrent.*;

/**
 * Finds IPP printers that announce themselves on the local network (Bonjour / mDNS).
 * Multicast does not cross Docker's default bridge network, so this finds nothing unless
 * the server shares the host network. People can always type a printer link instead.
 */
@Service
public class PrinterDiscovery {
    private static final Logger log = LoggerFactory.getLogger(PrinterDiscovery.class);
    private static final int TIMEOUT_MS = 2500;

    public record Found(String name, String uri, boolean encrypted, boolean color) {}

    public List<Found> discover() {
        var addresses = localAddresses();
        if (addresses.isEmpty()) return List.of();
        // One task per network interface and service type, all at once, so the search takes
        // about TIMEOUT_MS however many interfaces the machine has.
        var pool = Executors.newCachedThreadPool(daemon());
        try {
            var tasks = new ArrayList<Future<List<Found>>>();
            for (var address : addresses)
                for (var type : List.of("_ipps._tcp.local.", "_ipp._tcp.local."))
                    tasks.add(pool.submit(() -> browse(address, type)));
            long deadline = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(TIMEOUT_MS + 2000);
            Map<String, Found> found = new LinkedHashMap<>();
            for (var task : tasks) {
                try {
                    long left = Math.max(1, deadline - System.nanoTime());
                    for (var printer : task.get(left, TimeUnit.NANOSECONDS)) {
                        // The same printer usually advertises both ipp and ipps; keep the encrypted one.
                        var key = printer.name().toLowerCase(Locale.ROOT);
                        var existing = found.get(key);
                        if (existing == null || (!existing.encrypted() && printer.encrypted())) found.put(key, printer);
                    }
                } catch (ExecutionException | TimeoutException e) {
                    log.debug("Printer search on one network interface failed", e);
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                }
            }
            return new ArrayList<>(found.values());
        } finally {
            pool.shutdownNow();
        }
    }

    private static List<Found> browse(InetAddress address, String type) throws IOException {
        var mdns = JmDNS.create(address);
        try {
            boolean encrypted = type.startsWith("_ipps");
            var result = new ArrayList<Found>();
            for (var info : mdns.list(type, TIMEOUT_MS)) toFound(info, encrypted).ifPresent(result::add);
            return result;
        } finally {
            // Closing announces our departure and can take seconds; nobody needs to wait for it.
            Thread.ofVirtual().start(() -> { try { mdns.close(); } catch (IOException ignored) { } });
        }
    }

    private static ThreadFactory daemon() {
        return runnable -> { var thread = new Thread(runnable, "printer-search"); thread.setDaemon(true); return thread; };
    }

    static Optional<Found> toFound(ServiceInfo info, boolean encrypted) {
        var host = Arrays.stream(info.getInet4Addresses()).findFirst().map(InetAddress::getHostAddress).orElse(null);
        if (host == null || info.getPort() <= 0) return Optional.empty();
        var path = Optional.ofNullable(info.getPropertyString("rp")).filter(v -> !v.isBlank()).orElse("ipp/print");
        var name = Optional.ofNullable(info.getPropertyString("ty")).filter(v -> !v.isBlank()).orElse(info.getName());
        boolean color = "T".equalsIgnoreCase(info.getPropertyString("Color"));
        var uri = (encrypted ? "ipps" : "ipp") + "://" + host + ":" + info.getPort() + "/" + path.replaceFirst("^/", "");
        return Optional.of(new Found(name, uri, encrypted, color));
    }

    private static List<InetAddress> localAddresses() {
        try {
            var result = new ArrayList<InetAddress>();
            for (var nic : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                if (!nic.isUp() || nic.isLoopback() || !nic.supportsMulticast()) continue;
                for (var address : Collections.list(nic.getInetAddresses())) if (address instanceof Inet4Address) result.add(address);
            }
            return result;
        } catch (IOException e) {
            log.warn("Could not list network interfaces for printer search", e);
            return List.of();
        }
    }
}
