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
 * crashed on startup. A crashed renderer may still have fetched the HTML, but it
 * never parses it far enough to request the script and stylesheet bundles, so the
 * asset counter is the reliable "the page really rendered" signal.</p>
 */
@Component
@ConditionalOnProperty(name = "fishing.desktop.enabled", havingValue = "true")
public class PageLoadTracker implements Filter {

    private final AtomicLong pageLoads = new AtomicLong();
    private final AtomicLong assetLoads = new AtomicLong();

    @Override
    public void doFilter(ServletRequest request, ServletResponse response, FilterChain chain)
            throws IOException, ServletException {
        if (request instanceof HttpServletRequest http) {
            String uri = http.getRequestURI();
            if ("/".equals(uri) || "/index.html".equals(uri)) {
                pageLoads.incrementAndGet();
            } else if (uri != null && uri.startsWith("/assets/")) {
                assetLoads.incrementAndGet();
            }
        }
        chain.doFilter(request, response);
    }

    public long pageLoads() {
        return pageLoads.get();
    }

    /** Number of script/style bundle requests: proof the page was actually parsed. */
    public long assetLoads() {
        return assetLoads.get();
    }
}
