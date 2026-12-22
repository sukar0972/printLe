package io.printle.printer;

import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;
import java.util.List;

@Service
public class PrinterService {
    private final PrinterRepository printers;
    private final io.printle.ipp.DirectIppClient ipp;
    private final TransactionTemplate transactions;
    private final io.printle.ipp.PrinterCredentials credentials;
    public PrinterService(PrinterRepository printers, io.printle.ipp.DirectIppClient ipp, org.springframework.transaction.PlatformTransactionManager transactionManager,
                          io.printle.ipp.PrinterCredentials credentials) {
        this.credentials = credentials;
        this.printers = printers; this.ipp = ipp;
        this.transactions = new TransactionTemplate(transactionManager);
    }

    public Printer addIpp(String name, String uri, String username, String password) {
        String endpoint = io.printle.ipp.DirectIppClient.validateUri(uri);
        if (printers.findByIppUri(endpoint).isPresent()) throw new org.springframework.web.server.ResponseStatusException(org.springframework.http.HttpStatus.CONFLICT, "This IPP printer is already registered");
        byte[] sealed = username == null && password == null ? null : credentials.seal(endpoint, username, password);
        var caps = sealed == null ? ipp.inspect(endpoint) : ipp.inspect(endpoint, sealed);
        return transactions.execute(tx -> {
            if (printers.findByIppUri(endpoint).isPresent()) throw new org.springframework.web.server.ResponseStatusException(org.springframework.http.HttpStatus.CONFLICT, "This IPP printer is already registered");
            var printer = new Printer(name, "Direct IPP printer");
            printer.connectIpp(endpoint, caps);
            var saved = printers.saveAndFlush(printer);
            if (sealed != null) credentials.store(endpoint, sealed);
            return saved;
        });
    }

    public void changeCredentials(java.util.UUID id, String username, String password) {
        var printer = printers.findById(id).orElseThrow(() -> new org.springframework.web.server.ResponseStatusException(org.springframework.http.HttpStatus.NOT_FOUND));
        String endpoint = io.printle.ipp.DirectIppClient.validateUri(printer.getIppUri());
        byte[] sealed = username == null && password == null ? null : credentials.seal(endpoint, username, password);
        // Probe replacements before saving. Some printers allow anonymous probes. Removal must work offline.
        if (sealed != null) ipp.inspect(endpoint, sealed);
        credentials.store(endpoint, sealed);
    }

    /** Sends a one-page PDF so an admin can see the printer really works. Returns the printer's job ID. */
    public int printTestPage(java.util.UUID id, String user) {
        var printer = printers.findById(id).orElseThrow(() -> new org.springframework.web.server.ResponseStatusException(org.springframework.http.HttpStatus.NOT_FOUND));
        if (printer.getIppUri() == null) throw new org.springframework.web.server.ResponseStatusException(org.springframework.http.HttpStatus.CONFLICT, "This printer has no IPP address");
        java.nio.file.Path file = null;
        try {
            file = java.nio.file.Files.createTempFile("printle-test-", ".pdf");
            java.nio.file.Files.write(file, testPage(printer.getName()));
            var prepared = ipp.prepare(printer.getIppUri(), java.util.UUID.randomUUID(), user, 1, io.printle.job.ColorMode.MONOCHROME, io.printle.job.DuplexMode.ONE_SIDED);
            if (prepared.staged()) {
                var submission = ipp.submit(prepared, null);
                ipp.send(printer.getIppUri(), submission.jobId(), user, file);
                return submission.jobId();
            }
            return ipp.submit(prepared, file).jobId();
        } catch (java.io.IOException e) {
            throw new org.springframework.web.server.ResponseStatusException(org.springframework.http.HttpStatus.INTERNAL_SERVER_ERROR, "Could not create the test page", e);
        } finally {
            if (file != null) try { java.nio.file.Files.deleteIfExists(file); } catch (java.io.IOException ignored) {}
        }
    }

    static byte[] testPage(String printerName) throws java.io.IOException {
        try (var document = new org.apache.pdfbox.pdmodel.PDDocument()) {
            var page = new org.apache.pdfbox.pdmodel.PDPage(org.apache.pdfbox.pdmodel.common.PDRectangle.A4);
            document.addPage(page);
            var bold = new org.apache.pdfbox.pdmodel.font.PDType1Font(org.apache.pdfbox.pdmodel.font.Standard14Fonts.FontName.HELVETICA_BOLD);
            var regular = new org.apache.pdfbox.pdmodel.font.PDType1Font(org.apache.pdfbox.pdmodel.font.Standard14Fonts.FontName.HELVETICA);
            try (var text = new org.apache.pdfbox.pdmodel.PDPageContentStream(document, page)) {
                text.beginText();
                text.setFont(bold, 28); text.newLineAtOffset(72, 740); text.showText("printLe test page");
                text.setFont(regular, 13); text.newLineAtOffset(0, -36);
                text.showText("If you can read this, " + printerName.replaceAll("[^\\x20-\\x7E]", "?") + " is working with printLe.");
                text.newLineAtOffset(0, -20);
                text.showText("Printed " + java.time.ZonedDateTime.now().format(java.time.format.DateTimeFormatter.RFC_1123_DATE_TIME));
                text.endText();
            }
            var out = new java.io.ByteArrayOutputStream();
            document.save(out);
            return out.toByteArray();
        }
    }

    public void refreshDirect() {
        List<Target> targets = transactions.execute(tx -> printers.findAll().stream()
            .filter(Printer::isDirectIpp)
            .map(printer -> new Target(printer.getId(), printer.getIppUri()))
            .toList());
        for (var target : targets == null ? List.<Target>of() : targets) {
            try {
                var caps = ipp.inspect(target.uri());
                transactions.execute(tx -> {
                    printers.findById(target.id()).filter(printer -> target.uri().equals(printer.getIppUri())).ifPresent(printer -> printer.refreshIpp(caps));
                    return null;
                });
            } catch (Exception e) {
                transactions.execute(tx -> {
                    printers.findById(target.id()).filter(printer -> target.uri().equals(printer.getIppUri())).ifPresent(Printer::markIppUnavailable);
                    return null;
                });
            }
        }
    }

    public List<Printer> refresh() {
        refreshDirect();
        return printers.findAll();
    }

    private record Target(java.util.UUID id, String uri) {}
}
