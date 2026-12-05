package io.printle.guest;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;
import java.util.List;

/** Lets people who aren't signed in use the printing endpoints as Guest, for this request only. */
public class GuestAccessFilter extends OncePerRequestFilter {
    private final GuestAccess guests;
    public GuestAccessFilter(GuestAccess guests) { this.guests = guests; }

    @Override protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain) throws ServletException, IOException {
        var context = SecurityContextHolder.getContext();
        if (guests.enabled() && (context.getAuthentication() == null || context.getAuthentication() instanceof org.springframework.security.authentication.AnonymousAuthenticationToken) && guestPath(request)) {
            guests.account().ifPresent(guest -> {
                var auth = UsernamePasswordAuthenticationToken.authenticated(guest.getEmail(), null, List.of(new SimpleGrantedAuthority("ROLE_USER"), new SimpleGrantedAuthority(GuestAccess.AUTHORITY)));
                var fresh = SecurityContextHolder.createEmptyContext(); fresh.setAuthentication(auth);
                SecurityContextHolder.setContext(fresh);
            });
        }
        chain.doFilter(request, response);
    }

    private static final String ID = "[0-9a-fA-F-]{36}";
    /**
     * Every request a guest may make. Anything not listed here is closed to guests, so new endpoints
     * stay closed until someone adds them on purpose, along with JobController's per-browser check.
     */
    private static final List<String> ALLOWED = List.of(
        "GET /api/auth/me",
        "GET /api/printers",
        "GET /api/jobs",
        "GET /api/jobs/quota",
        "POST /api/jobs",
        "DELETE /api/jobs/" + ID,
        "POST /api/jobs/" + ID + "/release",
        "POST /api/jobs/" + ID + "/retry",
        "POST /api/jobs/" + ID + "/flip");
    private static final List<java.util.regex.Pattern> PATTERNS = ALLOWED.stream().map(java.util.regex.Pattern::compile).toList();

    private static boolean guestPath(HttpServletRequest request) {
        return allows(request.getMethod(), request.getRequestURI().substring(request.getContextPath().length()));
    }

    public static boolean allows(String method, String path) {
        String call = method + " " + path;
        return PATTERNS.stream().anyMatch(pattern -> pattern.matcher(call).matches());
    }
}
