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
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.security.test.context.support.WithMockUser;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

import java.io.ByteArrayOutputStream;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/** The settings chosen in the setup wizard change how printLe actually behaves. */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = "printle.fake-printer=true")
@org.springframework.context.annotation.Import(io.printle.PostgresTestConfiguration.class)
@AutoConfigureMockMvc
@WithMockUser(username = "admin@test.local", roles = "ADMIN")
class SetupWorkflowIntegrationTest {
    @LocalServerPort int port;
    @Autowired MockMvc mvc;
    @Autowired FakePrinterService fake;
    @MockitoBean PrinterPoller printerPoller;
    @MockitoBean JobStatePoller jobPoller;

    String printerId;

    @BeforeEach void reset() throws Exception {
        fake.enable(true);
        fake.clearEvents();
        String uri = "ipp://" + io.printle.TestNetworkAddress.host() + ":" + port + fake.snapshot().path();
        var list = mvc.perform(get("/api/printers")).andReturn().getResponse().getContentAsString();
        java.util.List<String> ids = JsonPath.read(list, "$[?(@.ippUri == '" + uri + "')].id");
        printerId = ids.isEmpty()
            ? JsonPath.read(mvc.perform(post("/api/printers/ipp").with(csrf()).contentType(MediaType.APPLICATION_JSON)
                .content("{\"name\":\"Wizard printer\",\"uri\":\"" + uri + "\"}")).andExpect(status().isCreated())
                .andReturn().getResponse().getContentAsString(), "$.id")
            : ids.get(0);
        settings(100);
        workflow(true, true, "NONE", "[]", null);
    }

    @Test void adminIsAskedToFinishSetupUntilTheyDo() throws Exception {
        mvc.perform(get("/api/auth/me")).andExpect(jsonPath("$.setupRequired").value(true));
        mvc.perform(post("/api/admin/system/setup/complete").with(csrf())).andExpect(status().isOk()).andExpect(jsonPath("$.setupCompleted").value(true));
        mvc.perform(get("/api/auth/me")).andExpect(jsonPath("$.setupRequired").value(false));
    }

    @Test void signUpFollowsTheChosenMode() throws Exception {
        mvc.perform(get("/api/auth/setup").with(anonymous())).andExpect(jsonPath("$.signup").value("NONE"));
        signup("nobody@example.com").andExpect(status().isForbidden());

        workflow(true, true, "LIST", "[\"Listed@Example.com\"]", null);
        mvc.perform(get("/api/auth/setup").with(anonymous())).andExpect(jsonPath("$.signup").value("LIST"));
        signup("stranger@example.com").andExpect(status().isForbidden());
        signup("listed@example.com").andExpect(status().isNoContent());
        signup("listed@example.com").andExpect(status().isConflict());

        workflow(true, true, "OPEN", "[]", null);
        signup("anyone@example.com").andExpect(status().isNoContent());
        mvc.perform(get("/api/admin/users")).andExpect(jsonPath("$[?(@.email == 'anyone@example.com')].role").value("USER"));
    }

    @Test void rejectsSettingsThatCannotWork() throws Exception {
        mvc.perform(put("/api/admin/system/workflow").with(csrf()).contentType(MediaType.APPLICATION_JSON)
            .content("{\"holdJobs\":false,\"quotaEnabled\":true,\"signupMode\":\"NONE\",\"allowedEmails\":[],\"defaultPrinterId\":null}"))
            .andExpect(status().isBadRequest());
        mvc.perform(put("/api/admin/system/workflow").with(csrf()).contentType(MediaType.APPLICATION_JSON)
            .content("{\"holdJobs\":true,\"quotaEnabled\":true,\"signupMode\":\"LIST\",\"allowedEmails\":[\"not-an-email\"],\"defaultPrinterId\":null}"))
            .andExpect(status().isBadRequest());
    }

    @Test void turningOffPageLimitsLetsPeoplePrintPastTheDefault() throws Exception {
        settings(1);
        upload().andExpect(status().isConflict());
        workflow(true, false, "NONE", "[]", null);
        upload().andExpect(status().isCreated()).andExpect(jsonPath("$.status").value("HELD"));
        mvc.perform(get("/api/jobs/quota")).andExpect(jsonPath("$.exempt").value(true));
    }

    @Test void withHoldingOffDocumentsGoStraightToTheDefaultPrinter() throws Exception {
        workflow(false, false, "NONE", "[]", printerId);
        String body = upload().andExpect(status().isCreated()).andReturn().getResponse().getContentAsString();
        assertNotEquals("HELD", JsonPath.read(body, "$.status"));
        int remoteId = JsonPath.read(body, "$.ippJobId");
        assertTrue(fake.snapshot().jobs().stream().anyMatch(job -> job.id() == remoteId));
    }

    @Test void testPageReachesThePrinter() throws Exception {
        int remoteId = JsonPath.read(mvc.perform(post("/api/printers/{id}/test-page", printerId).with(csrf()))
            .andExpect(status().isOk()).andReturn().getResponse().getContentAsString(), "$.ippJobId");
        var job = fake.snapshot().jobs().stream().filter(j -> j.id() == remoteId).findFirst().orElseThrow();
        assertEquals(1, job.document().pages());
    }

    private org.springframework.test.web.servlet.ResultActions signup(String email) throws Exception {
        return mvc.perform(post("/api/auth/signup").with(anonymous()).with(csrf()).contentType(MediaType.APPLICATION_JSON)
            .content("{\"email\":\"" + email + "\",\"displayName\":\"New Person\",\"password\":\"a-long-password-1\"}"));
    }

    private void workflow(boolean hold, boolean quota, String signup, String emails, String printer) throws Exception {
        mvc.perform(put("/api/admin/system/workflow").with(csrf()).contentType(MediaType.APPLICATION_JSON)
            .content("{\"holdJobs\":" + hold + ",\"quotaEnabled\":" + quota + ",\"signupMode\":\"" + signup + "\",\"allowedEmails\":" + emails
                + ",\"defaultPrinterId\":" + (printer == null ? "null" : "\"" + printer + "\"") + "}"))
            .andExpect(status().isOk());
    }

    private void settings(int defaultQuota) throws Exception {
        mvc.perform(put("/api/admin/system/settings").with(csrf()).contentType(MediaType.APPLICATION_JSON)
            .content("{\"defaultMonthlyPageQuota\":" + defaultQuota + ",\"quotaTimezone\":\"UTC\",\"heldJobTtlHours\":24,\"completedRetentionHours\":720,"
                + "\"failedRetentionHours\":168,\"maxCopies\":100,\"maxPagesPerJob\":1000,\"colorPrintingAllowed\":true}"))
            .andExpect(status().isOk());
    }

    private org.springframework.test.web.servlet.ResultActions upload() throws Exception {
        return mvc.perform(multipart("/api/jobs").file(new MockMultipartFile("file", "two.pdf", "application/pdf", pdf())).with(csrf()));
    }

    private static byte[] pdf() throws Exception {
        try (var document = new PDDocument()) {
            document.addPage(new PDPage()); document.addPage(new PDPage());
            var out = new ByteArrayOutputStream(); document.save(out); return out.toByteArray();
        }
    }
}
