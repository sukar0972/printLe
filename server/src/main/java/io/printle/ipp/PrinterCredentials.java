package io.printle.ipp;

import java.net.URI;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.SecureRandom;
import java.util.HexFormat;
import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;

/** Seal the Basic authorization value with a key held outside the database.
 * Bind each value to the exact endpoint so it cannot be moved to another printer. */
@Component
public class PrinterCredentials {
    private final JdbcTemplate jdbc;
    private final SecureRandom random = new SecureRandom();
    private final SecretKeySpec key;

    public PrinterCredentials(JdbcTemplate jdbc, @Value("${printle.printer-key:}") String hex) {
        this.jdbc = jdbc;
        if (!hex.isEmpty() && !hex.matches("[a-fA-F0-9]{64}"))
            throw new IllegalArgumentException("Printer credential key must be 32 hex-encoded bytes");
        key = hex.isEmpty() ? null : new SecretKeySpec(HexFormat.of().parseHex(hex), "AES");
    }

    public byte[] seal(String endpoint, String username, String password) {
        if (!"ipps".equalsIgnoreCase(URI.create(endpoint).getScheme()))
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Printer authentication requires ipps:// or https://");
        if (username == null || username.isBlank() || username.contains(":") || password == null || password.isBlank()
                || username.chars().anyMatch(Character::isISOControl) || password.chars().anyMatch(Character::isISOControl))
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Enter a printer username without a colon and a password");
        String basic = HttpHeaders.encodeBasicAuth(username, password, StandardCharsets.UTF_8);
        byte[] nonce = new byte[12];
        random.nextBytes(nonce);
        byte[] encrypted = crypt(Cipher.ENCRYPT_MODE, endpoint, nonce, basic.getBytes(StandardCharsets.US_ASCII));
        return ByteBuffer.allocate(nonce.length + encrypted.length).put(nonce).put(encrypted).array();
    }

    public void store(String endpoint, byte[] sealed) {
        if (jdbc.update("update printer set encrypted_credentials = ? where ipp_uri = ?", sealed, endpoint) != 1)
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Printer not found");
    }

    String authorization(String endpoint, byte[] supplied) {
        if (supplied == null && !"ipps".equalsIgnoreCase(URI.create(endpoint).getScheme())) return null;
        byte[] sealed = supplied != null ? supplied : jdbc.query(
            "select encrypted_credentials from printer where ipp_uri = ?",
            rs -> { return rs.next() ? rs.getBytes(1) : null; }, endpoint);
        if (sealed == null) return null;
        var buffer = ByteBuffer.wrap(sealed);
        byte[] nonce = new byte[12];
        buffer.get(nonce);
        byte[] encrypted = new byte[buffer.remaining()];
        buffer.get(encrypted);
        return "Basic " + new String(crypt(Cipher.DECRYPT_MODE, endpoint, nonce, encrypted), StandardCharsets.US_ASCII);
    }

    private byte[] crypt(int mode, String endpoint, byte[] nonce, byte[] input) {
        if (key == null) throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Printer credential key is not configured");
        try {
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(mode, key, new GCMParameterSpec(128, nonce));
            cipher.updateAAD(endpoint.getBytes(StandardCharsets.UTF_8));
            return cipher.doFinal(input);
        } catch (GeneralSecurityException e) {
            throw new DirectIppClient.IppException("Unable to access printer credentials. Check the server credential key.");
        }
    }
}
