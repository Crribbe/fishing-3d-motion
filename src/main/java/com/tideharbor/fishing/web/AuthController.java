package com.tideharbor.fishing.web;

import com.tideharbor.fishing.ApiException;
import com.tideharbor.fishing.service.AuthService;
import com.tideharbor.fishing.service.RateLimiterService;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/auth")
public class AuthController {

    private static final int MAX_AUTH_ATTEMPTS_PER_MINUTE = 30;

    private final AuthService authService;
    private final RateLimiterService rateLimiter;

    public AuthController(AuthService authService, RateLimiterService rateLimiter) {
        this.authService = authService;
        this.rateLimiter = rateLimiter;
    }

    @PostMapping("/register")
    public ResponseEntity<AuthService.AuthResult> register(@RequestBody AuthRequest request,
                                                           HttpServletRequest servletRequest) {
        limit("register", servletRequest);
        return ResponseEntity.status(HttpStatus.CREATED)
                .body(authService.register(request.username(), request.password()));
    }

    @PostMapping("/login")
    public AuthService.AuthResult login(@RequestBody AuthRequest request, HttpServletRequest servletRequest) {
        limit("login", servletRequest);
        return authService.login(request.username(), request.password());
    }

    @PostMapping("/logout")
    public ResponseEntity<Void> logout(HttpServletRequest request) {
        String header = request.getHeader(HttpHeaders.AUTHORIZATION);
        if (header != null && header.regionMatches(true, 0, "Bearer ", 0, 7)) {
            authService.logout(header.substring(7).trim());
        }
        return ResponseEntity.noContent().build();
    }

    private void limit(String bucket, HttpServletRequest request) {
        String key = request.getRemoteAddr() == null ? "unknown" : request.getRemoteAddr();
        if (!rateLimiter.allow(bucket, key, MAX_AUTH_ATTEMPTS_PER_MINUTE, 60_000L)) {
            throw new ApiException(HttpStatus.TOO_MANY_REQUESTS, "RATE_LIMITED", "操作太频繁了，请稍等片刻再试。");
        }
    }

    public record AuthRequest(String username, String password) {
    }
}

