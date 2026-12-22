package io.printle;

import com.jayway.jsonpath.JsonPath;
import io.printle.ipp.DirectIppClient;
import io.printle.printer.Printer;
import io.printle.printer.PrinterRepository;
import io.printle.user.AppUserRepository;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.security.test.context.support.WithMockUser;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import java.io.ByteArrayOutputStream;
import java.util.List;

import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.user;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest(properties = "printle.printer-key=1212121212121212121212121212121212121212121212121212121212121212")
@org.springframework.context.annotation.Import(io.printle.PostgresTestConfiguration.class)
@AutoConfigureMockMvc
class PrinterWorkflowIntegrationTest {
    @Autowired MockMvc mvc;
    @MockitoBean DirectIppClient node;
    @Autowired PrinterRepository printers;
    @Autowired AppUserRepository users;

    @Autowired org.springframework.jdbc.core.JdbcTemplate jdbc;

    @Test @WithMockUser(username = "admin@test.local", roles = "ADMIN")
    void requiresBothTlsLinksAndKeepsPrinterCredentialsPrivate() throws Exception {
        String body = """
            {"name":"Secure","uri":"https://secure.example/ipp/print","username":"printer-login","password":"private-value"}
            """;
        mvc.perform(post("/api/printers/ipp").with(csrf()).header("X-Forwarded-Proto", "https")
            .contentType(MediaType.APPLICATION_JSON).content(body)).andExpect(status().isBadRequest());
        for (String scheme : List.of("ipp", "http")) {
            mvc.perform(post("/api/printers/ipp").secure(true).with(csrf())
                .contentType(MediaType.APPLICATION_JSON).content(body.replace("https:", scheme + ":")))
                .andExpect(status().isBadRequest());
        }
        String endpoint = "ipps://secure.example:443/ipp/print";
        var caps = node.inspect("ipp://mock-color/ipp/print");
        when(node.inspect(eq(endpoint), any(byte[].class))).thenReturn(caps);
        mvc.perform(post("/api/printers/ipp").secure(true).with(csrf())
            .contentType(MediaType.APPLICATION_JSON).content(body))
            .andExpect(status().isCreated()).andExpect(jsonPath("$.ippUri").value(endpoint))
            .andExpect(jsonPath("$.username").doesNotExist()).andExpect(jsonPath("$.password").doesNotExist())
            .andExpect(jsonPath("$.encryptedCredentials").doesNotExist());
        byte[] stored = jdbc.queryForObject("select encrypted_credentials from printer where ipp_uri=?", byte[].class, endpoint);
        org.junit.jupiter.api.Assertions.assertNotNull(stored);
        String path = "/api/printers/" + printers.findByIppUri(endpoint).orElseThrow().getId() + "/credentials";
        mvc.perform(put(path).with(csrf()).contentType(MediaType.APPLICATION_JSON).content(body)).andExpect(status().isBadRequest());
        mvc.perform(put(path).secure(true).with(csrf()).contentType(MediaType.APPLICATION_JSON).content(body.replace("private-value", "next-value")))
            .andExpect(status().isNoContent());
        org.junit.jupiter.api.Assertions.assertFalse(java.util.Arrays.equals(stored,
            jdbc.queryForObject("select encrypted_credentials from printer where ipp_uri=?", byte[].class, endpoint)));
        mvc.perform(delete(path).secure(true).with(csrf())).andExpect(status().isNoContent());
        org.junit.jupiter.api.Assertions.assertNull(jdbc.queryForObject(
            "select encrypted_credentials from printer where ipp_uri=?", byte[].class, endpoint));
        org.junit.jupiter.api.Assertions.assertFalse(new String(stored, java.nio.charset.StandardCharsets.ISO_8859_1).contains("private-value"));
    }

    @BeforeEach void profiles() {
        register("mock-color", "Color Lab", true, true, "ONLINE", List.of());
        register("mock-mono", "Mono Desk", false, true, "ONLINE", List.of());
        register("mock-simple", "Simplex", false, false, "ONLINE", List.of());
        register("mock-jam", "Jammed", true, true, "ERROR", List.of("media-jam"));
        when(node.prepare(anyString(), any(), anyString(), anyInt(), any(), any()))
            .thenAnswer(call -> new DirectIppClient.PreparedSubmission(call.getArgument(0), null, false));
    }
    private void register(String host, String name, boolean color, boolean duplex, String status, List<String> reasons) {
        String uri = "ipp://" + host + "/ipp/print";
        var caps = new DirectIppClient.Capabilities(name, "Test", status, true, color,
            duplex ? List.of("one-sided", "two-sided-long-edge", "two-sided-short-edge") : List.of("one-sided"),
            List.of("A4"), reasons, color ? List.of("monochrome", "color") : List.of("monochrome"), 100, List.of(2,8,9));
        when(node.inspect(uri)).thenReturn(caps);
        if (printers.findByIppUri(uri).isEmpty()) {
            var p = new Printer(name, "Test IPP device"); p.connectIpp(uri, caps); printers.save(p);
        }
    }

    @Test @WithMockUser(username = "admin@test.local", roles = "ADMIN")
    void refreshesProfilesPreservesAdminConfigAndRejectsCapabilities() throws Exception {
        var sync = mvc.perform(post("/api/printers/sync").with(csrf())).andExpect(status().isOk())
            .andExpect(jsonPath("$[?(@.ippUri == 'ipp://mock-color/ipp/print')].colorCapable").value(true)).andReturn();
        List<String> colorIds = JsonPath.read(sync.getResponse().getContentAsString(), "$[?(@.ippUri == 'ipp://mock-color/ipp/print')].id");
        List<String> monoIds = JsonPath.read(sync.getResponse().getContentAsString(), "$[?(@.ippUri == 'ipp://mock-mono/ipp/print')].id");
        var colorId = colorIds.getFirst(); var monoId = monoIds.getFirst();
        mvc.perform(put("/api/printers/{id}", colorId).with(csrf()).contentType(MediaType.APPLICATION_JSON).content("""
            {"name":"Edited Color","description":"admin choice","location":"Floor 2","enabled":true,"maintenance":false,"errorPolicy":"WARN","monoPageRate":0.03,"colorPageRate":0.25}
            """)).andExpect(status().isOk()).andExpect(jsonPath("$.rateVersion").value(2));
        mvc.perform(post("/api/printers/sync").with(csrf())).andExpect(status().isOk())
            .andExpect(jsonPath("$[?(@.id == '%s')].name".formatted(colorId)).value("Edited Color"));

        var job = upload("color-capability.pdf", 2, "COLOR", "ONE_SIDED");
        mvc.perform(post("/api/jobs/{id}/release", job).queryParam("printerId", monoId).with(csrf()))
            .andExpect(status().isConflict());
        when(node.submit(any(), any())).thenThrow(new DirectIppClient.AuthenticationRejected())
            .thenReturn(new DirectIppClient.Submission(91, "ipp://mock-color/ipp/print", "completed", "none"));
        mvc.perform(post("/api/jobs/{id}/release", job).queryParam("printerId", colorId).with(csrf()))
            .andExpect(status().isBadGateway());
        mvc.perform(post("/api/jobs/{id}/release", job).queryParam("printerId", colorId).with(csrf()))
            .andExpect(status().isOk()).andExpect(jsonPath("$.status").value("COMPLETED"))
            .andExpect(jsonPath("$.estimatedCost").value(0.50)).andExpect(jsonPath("$.costRateVersion").value(2));
    }

    @Test @WithMockUser(username = "admin@test.local", roles = "ADMIN")
    void manualDuplexWaitsForFlipAndSubmitsEvenPagesExactlyOnce() throws Exception {
        var sync = mvc.perform(post("/api/printers/sync").with(csrf())).andReturn();
        List<String> ids = JsonPath.read(sync.getResponse().getContentAsString(), "$[?(@.ippUri == 'ipp://mock-simple/ipp/print')].id");
        var printerId = ids.getFirst(); var job = upload("manual.pdf", 3, "MONOCHROME", "MANUAL");
        when(node.submit(any(), any())).thenReturn(
            new DirectIppClient.Submission(101, "ipp://mock-simple/ipp/print", "completed", "none"),
            new DirectIppClient.Submission(102, "ipp://mock-simple/ipp/print", "completed", "none"));
        mvc.perform(post("/api/jobs/{id}/release", job).queryParam("printerId", printerId).with(csrf()))
            .andExpect(status().isOk()).andExpect(jsonPath("$.status").value("AWAITING_FLIP"))
            .andExpect(jsonPath("$.oddIppJobId").value(101));
        mvc.perform(post("/api/jobs/{id}/flip", job).with(csrf())).andExpect(status().isOk())
            .andExpect(jsonPath("$.status").value("COMPLETED")).andExpect(jsonPath("$.evenIppJobId").value(102));
        mvc.perform(post("/api/jobs/{id}/flip", job).with(csrf())).andExpect(status().isConflict());
        verify(node, org.mockito.Mockito.times(2)).submit(any(), any());
    }

    @Test @WithMockUser(username = "admin@test.local", roles = "ADMIN")
    void abortedJobCanBeRetriedAsANewQuotaAttempt() throws Exception {
        var sync = mvc.perform(post("/api/printers/sync").with(csrf())).andReturn();
        List<String> ids = JsonPath.read(sync.getResponse().getContentAsString(), "$[?(@.ippUri == 'ipp://mock-color/ipp/print')].id");
        var printerId = ids.getFirst(); var job = upload("retry.pdf", 1, "MONOCHROME", "ONE_SIDED");
        when(node.submit(any(), any())).thenReturn(new DirectIppClient.Submission(111, "ipp://mock-color/ipp/print", "aborted", "document-format-error"));
        mvc.perform(post("/api/jobs/{id}/release", job).queryParam("printerId", printerId).with(csrf()))
            .andExpect(status().isOk()).andExpect(jsonPath("$.status").value("ABORTED"));
        mvc.perform(post("/api/jobs/{id}/retry", job).with(csrf())).andExpect(status().isOk())
            .andExpect(jsonPath("$.status").value("HELD")).andExpect(jsonPath("$.attempt").value(1));
        mvc.perform(get("/api/jobs/quota")).andExpect(status().isOk()).andExpect(jsonPath("$.pending").value(1));
    }

    @Test @WithMockUser(username = "admin@test.local", roles = "ADMIN")
    void printerAclHidesPrinterWithoutAnExplicitPermission() throws Exception {
        var sync = mvc.perform(post("/api/printers/sync").with(csrf())).andReturn();
        List<String> ids = JsonPath.read(sync.getResponse().getContentAsString(), "$[?(@.ippUri == 'ipp://mock-mono/ipp/print')].id");
        var printerId = ids.getFirst();
        var created = mvc.perform(post("/api/admin/users").with(csrf()).contentType(MediaType.APPLICATION_JSON).content("""
            {"email":"acl-user@example.com","displayName":"ACL User","password":"a-long-test-password","role":"USER"}
            """)).andExpect(status().isCreated()).andReturn();
        String userId = JsonPath.read(created.getResponse().getContentAsString(), "$.id");
        var users = mvc.perform(get("/api/admin/users")).andReturn();
        List<String> adminIds = JsonPath.read(users.getResponse().getContentAsString(), "$[?(@.email == 'admin@test.local')].id");
        mvc.perform(put("/api/printers/{id}/acl", printerId).with(csrf()).contentType(MediaType.APPLICATION_JSON).content("""
            [{"principalType":"USER","principalId":"%s","permission":"VIEW"}]
            """.formatted(adminIds.getFirst()))).andExpect(status().isOk());
        mvc.perform(get("/api/printers").with(user("acl-user@example.com").roles("USER")))
            .andExpect(status().isOk()).andExpect(jsonPath("$[?(@.id == '%s')]".formatted(printerId)).isEmpty());
        mvc.perform(put("/api/printers/{id}/acl", printerId).with(csrf()).contentType(MediaType.APPLICATION_JSON).content("""
            [{"principalType":"USER","principalId":"%s","permission":"VIEW"}]
            """.formatted(userId)))
            .andExpect(status().isOk());
        mvc.perform(get("/api/printers").with(user("acl-user@example.com").roles("USER")))
            .andExpect(status().isOk()).andExpect(jsonPath("$[?(@.id == '%s')]".formatted(printerId)).isNotEmpty());
    }

    @Test @WithMockUser(username = "admin@test.local", roles = "ADMIN")
    void accessRulesCanBeSavedRepeatedlyWithRetainedAddedAndRemovedPermissions() throws Exception {
        var printer = printers.save(new Printer("ACL editing", "Test printer"));
        var userId = users.findByEmailIgnoreCase("admin@test.local").orElseThrow().getId();
        String initial = """
            [{"principalType":"USER","principalId":"%1$s","permission":"VIEW"},
             {"principalType":"USER","principalId":"%1$s","permission":"RELEASE_OWN"}]
            """.formatted(userId);
        for (int save = 0; save < 2; save++) {
            mvc.perform(put("/api/printers/{id}/acl", printer.getId()).with(csrf()).contentType(MediaType.APPLICATION_JSON).content(initial))
                .andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(2));
        }
        String changed = """
            [{"principalType":"USER","principalId":"%1$s","permission":"RELEASE_OWN"},
             {"principalType":"USER","principalId":"%1$s","permission":"MANAGE"}]
            """.formatted(userId);
        mvc.perform(put("/api/printers/{id}/acl", printer.getId()).with(csrf()).contentType(MediaType.APPLICATION_JSON).content(changed))
            .andExpect(status().isOk());
        mvc.perform(get("/api/printers/{id}/acl", printer.getId()))
            .andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(2))
            .andExpect(jsonPath("$[?(@.permission == 'RELEASE_OWN')]").isNotEmpty())
            .andExpect(jsonPath("$[?(@.permission == 'MANAGE')]").isNotEmpty())
            .andExpect(jsonPath("$[?(@.permission == 'VIEW')]").isEmpty());
        mvc.perform(put("/api/printers/{id}/acl", printer.getId()).with(csrf()).contentType(MediaType.APPLICATION_JSON).content("[]"))
            .andExpect(status().isOk());
        mvc.perform(get("/api/printers/{id}/acl", printer.getId()))
            .andExpect(status().isOk()).andExpect(jsonPath("$").isEmpty());
    }

    private String upload(String name, int pages, String color, String duplex) throws Exception {
        var response = mvc.perform(multipart("/api/jobs").file(new MockMultipartFile("file", name, "application/pdf", pdf(pages)))
            .param("colorMode", color).param("duplexMode", duplex).with(csrf())).andExpect(status().isCreated()).andReturn();
        return JsonPath.read(response.getResponse().getContentAsString(), "$.id");
    }
    private byte[] pdf(int pages) throws Exception {
        try (var document = new PDDocument(); var output = new ByteArrayOutputStream()) {
            for (int i = 0; i < pages; i++) document.addPage(new PDPage()); document.save(output); return output.toByteArray();
        }
    }
}
