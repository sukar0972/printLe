package io.printle.ipp;

import java.nio.charset.StandardCharsets;
import java.util.Base64;
import org.junit.jupiter.api.Test;
import org.springframework.web.server.ResponseStatusException;
import static org.junit.jupiter.api.Assertions.*;

class PrinterCredentialsTest {
    @Test void bindsRandomizedCredentialsToTheirSecureEndpoint() {
        String uri = "ipps://printer.example/ipp/print";
        var store = new PrinterCredentials(null, "12".repeat(32));
        byte[] sealed = store.seal(uri, "operator", "secret");
        assertFalse(java.util.Arrays.equals(sealed, store.seal(uri, "operator", "secret")));
        assertEquals("Basic " + Base64.getEncoder().encodeToString("operator:secret".getBytes(StandardCharsets.UTF_8)),
            store.authorization(uri, sealed));
        assertThrows(DirectIppClient.IppException.class, () -> store.authorization(uri + "2", sealed));
        assertThrows(ResponseStatusException.class, () -> store.seal(uri, "operator", null));
        assertThrows(ResponseStatusException.class, () -> store.seal(uri, "bad:name", "secret"));
        assertThrows(ResponseStatusException.class, () -> store.seal("ipp://printer.example", "operator", "secret"));
        assertThrows(ResponseStatusException.class, () -> new PrinterCredentials(null, "").seal(uri, "operator", "secret"));
    }
}
