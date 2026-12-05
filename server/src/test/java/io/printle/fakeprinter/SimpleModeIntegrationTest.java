package io.printle.fakeprinter;

import com.jayway.jsonpath.JsonPath;
import io.printle.job.JobStatePoller;
import io.printle.printer.PrinterPoller;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.RequestPostProcessor;

import java.io.ByteArrayOutputStream;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/** PRINTLE_SIMPLE_MODE=true: people print straight away without signing in, like the original printLe. */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = {"printle.fake-printer=true", "printle.simple-mode=true"})
@org.springframework.context.annotation.Import(io.printle.PostgresTestConfiguration.class)
@AutoConfigureMockMvc
class SimpleModeIntegrationTest {
    @LocalServerPort int port;
    @Autowired MockMvc mvc;
    @Autowired FakePrinterService fake;
    @MockitoBean PrinterPoller printerPoller;
    @MockitoBean JobStatePoller jobPoller;
    static final RequestPostProcessor ADMIN = user("admin@test.local").roles("ADMIN");

    @BeforeEach void defaultPrinter() throws Exception {
        fake.enable(true);
        String uri = "ipp://" + io.printle.TestNetworkAddress.host() + ":" + port + fake.snapshot().path();
        var list = mvc.perform(get("/api/printers").with(ADMIN)).andReturn().getResponse().getContentAsString();
        java.util.List<String> ids = JsonPath.read(list, "$[?(@.ippUri == '" + uri + "')].id");
        String printerId = ids.isEmpty()
            ? JsonPath.read(mvc.perform(post("/api/printers/ipp").with(ADMIN).with(csrf()).contentType(MediaType.APPLICATION_JSON)
                .content("{\"name\":\"Simple printer\",\"uri\":\"" + uri + "\"}")).andExpect(status().isCreated())
                .andReturn().getResponse().getContentAsString(), "$.id")
            : ids.get(0);
        // Holding stays on for signed-in people; guests still print straight away.
        mvc.perform(put("/api/admin/system/workflow").with(ADMIN).with(csrf()).contentType(MediaType.APPLICATION_JSON)
            .content("{\"holdJobs\":true,\"quotaEnabled\":true,\"signupMode\":\"NONE\",\"allowedEmails\":[],\"defaultPrinterId\":\"" + printerId + "\"}"))
            .andExpect(status().isOk());
    }

    @Test void visitorsPrintStraightAwayAndOnlySeeTheirOwnDocuments() throws Exception {
        var alice = new MockHttpSession(); var bob = new MockHttpSession();
        mvc.perform(get("/api/auth/me").session(alice)).andExpect(status().isOk())
            .andExpect(jsonPath("$.guest").value(true)).andExpect(jsonPath("$.role").value("USER"));

        String body = mvc.perform(multipart("/api/jobs").file(new MockMultipartFile("file", "alice.pdf", "application/pdf", pdf())).session(alice).with(csrf()))
            .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString();
        assertNotEquals("HELD", JsonPath.read(body, "$.status"));
        String jobId = JsonPath.read(body, "$.id"); int remoteId = JsonPath.read(body, "$.ippJobId");
        assertTrue(fake.snapshot().jobs().stream().anyMatch(job -> job.id() == remoteId));

        mvc.perform(get("/api/jobs").session(alice)).andExpect(jsonPath("$[?(@.id == '" + jobId + "')]").isNotEmpty());
        mvc.perform(get("/api/jobs").session(bob)).andExpect(jsonPath("$[?(@.id == '" + jobId + "')]").isEmpty());
        mvc.perform(delete("/api/jobs/{id}", jobId).session(bob).with(csrf())).andExpect(status().isNotFound());

        // Printing must not leave the browser signed in as Guest for anything else.
        mvc.perform(get("/api/admin/groups").session(alice)).andExpect(status().isUnauthorized());
        mvc.perform(post("/api/auth/password").session(alice).with(csrf()).contentType(MediaType.APPLICATION_JSON)
            .content("{\"currentPassword\":\"x\",\"newPassword\":\"a-long-password-1\"}")).andExpect(status().isUnauthorized());
    }

    @Test void guestUploadsHaveNoRateLimit() throws Exception {
        for (int i = 0; i < 15; i++)
            mvc.perform(multipart("/api/jobs").file(new MockMultipartFile("file", "doc.pdf", "application/pdf", pdf())).with(csrf()))
                .andExpect(status().isCreated());
    }

    @Test void theGuestAccountCannotBePromotedOrGivenAPassword() throws Exception {
        mvc.perform(get("/api/auth/me")).andExpect(status().isOk());
        String users = mvc.perform(get("/api/admin/users").with(ADMIN)).andReturn().getResponse().getContentAsString();
        String guestId = ((java.util.List<String>) JsonPath.read(users, "$[?(@.email == 'guest@printle.local')].id")).get(0);
        mvc.perform(put("/api/admin/users/{id}", guestId).with(ADMIN).with(csrf()).contentType(MediaType.APPLICATION_JSON)
            .content("{\"displayName\":\"Guest\",\"role\":\"ADMIN\",\"status\":\"ACTIVE\",\"quotaExempt\":true}")).andExpect(status().isBadRequest());
        mvc.perform(post("/api/admin/users/{id}/password-reset", guestId).with(ADMIN).with(csrf()).contentType(MediaType.APPLICATION_JSON)
            .content("{\"temporaryPassword\":\"a-long-password-1\"}")).andExpect(status().isBadRequest());
        // Suspending Guest turns guest printing off.
        mvc.perform(put("/api/admin/users/{id}", guestId).with(ADMIN).with(csrf()).contentType(MediaType.APPLICATION_JSON)
            .content("{\"displayName\":\"Guest\",\"role\":\"USER\",\"status\":\"SUSPENDED\",\"quotaExempt\":true}")).andExpect(status().isOk());
        mvc.perform(get("/api/auth/me")).andExpect(status().isUnauthorized());
        mvc.perform(put("/api/admin/users/{id}", guestId).with(ADMIN).with(csrf()).contentType(MediaType.APPLICATION_JSON)
            .content("{\"displayName\":\"Guest\",\"role\":\"USER\",\"status\":\"ACTIVE\",\"quotaExempt\":true}")).andExpect(status().isOk());
        mvc.perform(get("/api/auth/me")).andExpect(jsonPath("$.guest").value(true));
    }

    /** Endpoints anyone may call, signed in or not. */
    static final java.util.Set<String> PUBLIC = java.util.Set.of(
        "GET /api/auth/csrf", "GET /api/auth/setup", "POST /api/auth/setup", "POST /api/auth/signup", "POST /api/fake-printer/ipp/{token}");

    @Autowired @org.springframework.beans.factory.annotation.Qualifier("requestMappingHandlerMapping")
    org.springframework.web.servlet.mvc.method.annotation.RequestMappingHandlerMapping mappings;

    /** Every endpoint either rejects guests or is on the guest list, so new endpoints start closed. */
    @Test void theGuestAddressIsReservedAndCannotSignIn() throws Exception {
        mvc.perform(get("/api/auth/me")).andExpect(status().isOk());
        mvc.perform(post("/api/admin/users").with(ADMIN).with(csrf()).contentType(MediaType.APPLICATION_JSON)
            .content("{\"email\":\"Guest@Printle.local\",\"displayName\":\"Sneaky\",\"role\":\"USER\",\"password\":\"a-long-password-1\"}"))
            .andExpect(status().isBadRequest());
        mvc.perform(post("/api/auth/signup").with(csrf()).contentType(MediaType.APPLICATION_JSON)
            .content("{\"email\":\"guest@printle.local\",\"displayName\":\"Sneaky\",\"password\":\"a-long-password-1\"}"))
            .andExpect(status().isBadRequest());
        mvc.perform(post("/api/auth/login").with(csrf()).param("email", "guest@printle.local").param("password", "anything-at-all-1"))
            .andExpect(status().isUnauthorized());
    }

    @Autowired org.springframework.jdbc.core.JdbcTemplate jdbc;
    @Autowired org.springframework.security.crypto.password.PasswordEncoder passwords;

    /** An ordinary account at the reserved address (from before it was reserved) is never used as Guest. */
    @Test void anOrdinaryAccountAtTheGuestAddressIsNotAdopted() throws Exception {
        mvc.perform(get("/api/auth/me")).andExpect(jsonPath("$.guest").value(true));
        jdbc.update("update app_user set system_guest = false where email = 'guest@printle.local'");
        String hash = passwords.encode("legacy-password-1");
        String oldHash = jdbc.queryForObject("select password_hash from app_user where email = 'guest@printle.local'", String.class);
        jdbc.update("update app_user set password_hash = ? where email = 'guest@printle.local'", hash);
        try {
            mvc.perform(get("/api/auth/me")).andExpect(status().isUnauthorized());
            // An ordinary account there (say, an admin from before the address was reserved) still signs in normally, not as Guest.
            var login = mvc.perform(post("/api/auth/login").with(csrf()).param("email", "guest@printle.local").param("password", "legacy-password-1"))
                .andExpect(status().isOk()).andReturn();
            var session = (org.springframework.mock.web.MockHttpSession) login.getRequest().getSession(false);
            mvc.perform(get("/api/auth/me").session(session)).andExpect(jsonPath("$.guest").value(false));
        } finally {
            jdbc.update("update app_user set password_hash = ? where email = 'guest@printle.local'", oldHash);
            jdbc.update("update app_user set system_guest = true where email = 'guest@printle.local'");
        }
        mvc.perform(get("/api/auth/me")).andExpect(jsonPath("$.guest").value(true));
    }

    @Test void everyEndpointIsClosedToGuestsUnlessListed() throws Exception {
        var checked = new java.util.ArrayList<String>();
        for (var info : mappings.getHandlerMethods().keySet()) {
            var methods = info.getMethodsCondition().getMethods();
            for (String pattern : info.getPathPatternsCondition().getPatternValues()) {
                if (!pattern.startsWith("/api/")) continue;
                for (var method : methods.isEmpty() ? java.util.Set.of(org.springframework.web.bind.annotation.RequestMethod.GET) : methods) {
                    String call = method.name() + " " + pattern;
                    if (PUBLIC.contains(call)) continue;
                    String path = pattern.replaceAll("\\{[^}]+}", "00000000-0000-0000-0000-000000000000");
                    int code;
                    try {
                        code = mvc.perform(request(org.springframework.http.HttpMethod.valueOf(method.name()), path).with(csrf())
                            .contentType(MediaType.APPLICATION_JSON).content("{}")).andReturn().getResponse().getStatus();
                    } catch (jakarta.servlet.ServletException reachedTheEndpoint) {
                        code = 500; // Got past security and failed on the empty body, so it was not rejected.
                    }
                    boolean listed = io.printle.guest.GuestAccessFilter.allows(method.name(), path);
                    if (listed) assertNotEquals(401, code, call + " is on the guest list but rejected guests");
                    else assertEquals(401, code, call + " is open to guests but not on the guest list");
                    checked.add(call);
                }
            }
        }
        assertTrue(checked.size() >= 30, "only checked " + checked);
    }

    @Test void guestsCannotDoAnythingElse() throws Exception {
        mvc.perform(get("/api/admin/users")).andExpect(status().isUnauthorized());
        mvc.perform(get("/api/admin/system/settings")).andExpect(status().isUnauthorized());
        mvc.perform(post("/api/printers/ipp").with(csrf()).contentType(MediaType.APPLICATION_JSON).content("{\"name\":\"x\",\"uri\":\"ipp://10.0.0.9/ipp/print\"}"))
            .andExpect(status().isUnauthorized());
        mvc.perform(post("/api/auth/password").with(csrf()).contentType(MediaType.APPLICATION_JSON)
            .content("{\"currentPassword\":\"x\",\"newPassword\":\"a-long-password-1\"}")).andExpect(status().isUnauthorized());
        mvc.perform(post("/api/auth/login").with(csrf()).param("email", "guest@printle.local").param("password", "")).andExpect(status().isUnauthorized());
    }

    @Test void signedInPeopleKeepTheNormalWorkflow() throws Exception {
        mvc.perform(get("/api/auth/me").with(ADMIN)).andExpect(jsonPath("$.guest").value(false));
        mvc.perform(multipart("/api/jobs").file(new MockMultipartFile("file", "admin.pdf", "application/pdf", pdf())).with(ADMIN).with(csrf()))
            .andExpect(status().isCreated()).andExpect(jsonPath("$.status").value("HELD"));
    }

    private static byte[] pdf() throws Exception {
        try (var document = new PDDocument()) {
            document.addPage(new PDPage());
            var out = new ByteArrayOutputStream(); document.save(out); return out.toByteArray();
        }
    }
}
