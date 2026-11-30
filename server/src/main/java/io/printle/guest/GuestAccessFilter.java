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
                var auth = UsernamePasswordAuthenticationToken.authenticated(guest.getEmail(), null, List.of(new SimpleGrantedAuthority("ROLE_USER")));
                var fresh = SecurityContextHolder.createEmptyContext(); fresh.setAuthentication(auth);
                SecurityContextHolder.setContext(fresh);
            });
        }
        chain.doFilter(request, response);
    }

    private static boolean guestPath(HttpServletRequest request) {
        String path = request.getRequestURI().substring(request.getContextPath().length());
        String method = request.getMethod();
        if (path.equals("/api/auth/me") || path.equals("/api/printers")) return method.equals("GET");
        return path.equals("/api/jobs") || path.startsWith("/api/jobs/");
    }
}
