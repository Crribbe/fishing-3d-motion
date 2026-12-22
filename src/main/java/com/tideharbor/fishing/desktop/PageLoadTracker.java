package com.tideharbor.fishing.desktop;

import java.io.IOException;
import java.util.concurrent.atomic.AtomicLong;

import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Component;

import jakarta.servlet.Filter;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.ServletRequest;
import jakarta.servlet.ServletResponse;
import jakarta.servlet.http.HttpServletRequest;

/**
 * Counts game page loads.
 *
 * <p>The desktop launcher uses this to tell a real window from one whose renderer
 * crashed on startup: if the browser process is alive but never asks for the
 * game page, the launcher falls back to the system browser instead of leaving the
 * player in front of a blank window.</p>
 */
@Component
@ConditionalOnProperty(name = "fishing.desktop.enabled", havingValue = "true")
public class PageLoadTracker implements Filter {

    private final AtomicLong pageLoads = new AtomicLong();

    @Override
    public void doFilter(ServletRequest request, ServletResponse response, FilterChain chain)
            throws IOException, ServletException {
        if (request instanceof HttpServletRequest http) {
            String uri = http.getRequestURI();
            if ("/".equals(uri) || "/index.html".equals(uri)) {
                pageLoads.incrementAndGet();
            }
        }
        chain.doFilter(request, response);
    }

    public long pageLoads() {
        return pageLoads.get();
    }
}
