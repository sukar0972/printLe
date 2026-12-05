package io.printle.job;

import org.apache.pdfbox.Loader;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.util.*;

/** Page ranges use original document numbers. `odd` and `even` filter optional ranges such as `odd 1-3, 5`. Manual passes use the selected document. */
public final class PdfSelection {
    private enum Side { ODD, EVEN }
    private PdfSelection() {}
    public static byte[] select(byte[] pdf, String range) throws IOException {
        if (range == null || range.isBlank()) return pdf;
        if (range.length() > 1000) throw invalid("Page selection is too long");
        try (var source = Loader.loadPDF(pdf); var selected = new PDDocument()) {
            for (int index : indices(range, source.getNumberOfPages())) copyPage(selected, source.getPage(index));
            return save(selected);
        }
    }
    /** Writing the selected document failed, which is a storage problem rather than a bad PDF. */
    public static final class WriteFailure extends IOException {
        WriteFailure(IOException cause) { super(cause); }
    }

    /** Checks the `%PDF-` header without reading the whole file. */
    public static boolean looksLikePdf(java.nio.file.Path file) throws IOException {
        try (var in = java.nio.file.Files.newInputStream(file)) {
            return java.util.Arrays.equals(in.readNBytes(5), "%PDF-".getBytes(java.nio.charset.StandardCharsets.US_ASCII));
        }
    }

    /** Writes the selected pages of {@code source} to {@code target} (the file itself is moved there when no range is given) and returns the page count. */
    public static int select(java.nio.file.Path source, String range, java.nio.file.Path target) throws IOException {
        if (range != null && range.length() > 1000) throw invalid("Page selection is too long");
        if (range == null || range.isBlank()) {
            // Move rather than copy once PDFBox has closed the file, so the upload never needs two copies on disk.
            int pages;
            try (var document = Loader.loadPDF(source.toFile())) { pages = document.getNumberOfPages(); }
            try { java.nio.file.Files.move(source, target); } catch (IOException e) { throw new WriteFailure(e); }
            return pages;
        }
        try (var document = Loader.loadPDF(source.toFile())) {
            try (var selected = new PDDocument()) {
                for (int index : indices(range, document.getNumberOfPages())) copyPage(selected, document.getPage(index));
                try { selected.save(target.toFile()); } catch (IOException e) { throw new WriteFailure(e); }
                return selected.getNumberOfPages();
            }
        }
    }

    static List<Integer> indices(String range, int count) {
        String trimmed = range.trim();
        Side side = side(trimmed);
        if (side != null) return parityIndices(trimmed, side, count);
        return rangeIndices(trimmed, count);
    }
    private static List<Integer> rangeIndices(String range, int count) {
        var pages = new LinkedHashSet<Integer>();
        for (String piece : range.split(",", -1)) {
            String part = piece.trim();
            if (!part.matches("[0-9]+(?:\\s*-\\s*[0-9]+)?")) throw invalid("Use page ranges such as 1-3, 5");
            String[] bounds = part.split("\\s*-\\s*");
            try {
                int first = Integer.parseInt(bounds[0]), last = bounds.length == 1 ? first : Integer.parseInt(bounds[1]);
                if (first < 1 || last < first || last > count) throw invalid("Page ranges must be within 1–" + count);
                for (int page = first; page <= last; page++) pages.add(page - 1);
            } catch (NumberFormatException e) { throw invalid("Invalid page number"); }
        }
        if (pages.isEmpty()) throw invalid("Choose at least one page");
        return List.copyOf(pages);
    }
    private static Side side(String trimmed) {
        String lower = trimmed.toLowerCase(Locale.ROOT);
        if (lower.equals("even") || lower.startsWith("even ")) return Side.EVEN;
        if (lower.equals("odd") || lower.startsWith("odd ")) return Side.ODD;
        return null;
    }
    private static List<Integer> parityIndices(String trimmed, Side side, int count) {
        String rest = trimmed.replaceFirst("(?i)^(odd|even)\\s*", "");
        var candidates = rest.isEmpty()
            ? java.util.stream.IntStream.range(0, count).boxed().toList()
            : rangeIndices(rest, count);
        var pages = candidates.stream().filter(index -> (index % 2 == 1) == (side == Side.EVEN)).toList();
        if (pages.isEmpty()) throw invalid("Choose at least one page");
        return pages;
    }
    public static byte[] manualPass(byte[] pdf, boolean even, int copies, boolean reverse) throws IOException {
        try (var source = Loader.loadPDF(pdf); var output = new PDDocument()) {
            int sheets = (source.getNumberOfPages() + 1) / 2;
            // Expand copies in the PDF so the printer cannot collate the two passes differently.
            for (int n = 0; n < sheets * copies; n++) {
                int position = reverse ? sheets * copies - 1 - n : n;
                int index = (position % sheets) * 2 + (even ? 1 : 0);
                if (index < source.getNumberOfPages()) copyPage(output, source.getPage(index));
                else {
                    var last = source.getPage(source.getNumberOfPages() - 1);
                    var blank = new PDPage(last.getMediaBox());
                    blank.setCropBox(last.getCropBox()); blank.setRotation(last.getRotation());
                    output.addPage(blank);
                }
            }
            return save(output);
        }
    }
    private static void copyPage(PDDocument target, PDPage page) throws IOException {
        var copied = target.importPage(page);
        // importPage does not copy resources inherited from the source page tree.
        copied.setResources(page.getResources());
    }
    private static byte[] save(PDDocument document) throws IOException {
        var out = new ByteArrayOutputStream(); document.save(out); return out.toByteArray();
    }
    private static ResponseStatusException invalid(String reason) { return new ResponseStatusException(HttpStatus.BAD_REQUEST, reason); }
}
