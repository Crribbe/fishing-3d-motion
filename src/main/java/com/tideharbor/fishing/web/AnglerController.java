package com.tideharbor.fishing.web;

import com.tideharbor.fishing.ApiException;
import com.tideharbor.fishing.dto.AnglerDirectoryDto;
import com.tideharbor.fishing.repo.GameRepository;
import com.tideharbor.fishing.service.AuthService;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * Asynchronous "other anglers" directory. No presence, rooms or live updates: each
 * request simply reads the latest persisted progress snapshots from MySQL.
 */
@RestController
@RequestMapping("/api/anglers")
public class AnglerController {

    private final AuthService authService;
    private final GameRepository repository;

    public AnglerController(AuthService authService, GameRepository repository) {
        this.authService = authService;
        this.repository = repository;
    }

    @GetMapping
    public AnglerDirectoryDto directory(
            @RequestHeader(value = HttpHeaders.AUTHORIZATION, required = false) String authorization,
            @RequestParam(defaultValue = "100") int limit) {
        String token = extractBearer(authorization);
        if (token == null || authService.authenticate(token).isEmpty()) {
            throw new ApiException(HttpStatus.UNAUTHORIZED, "AUTH_REQUIRED", "请先登录后再查看渔夫名录。");
        }
        return repository.anglerDirectory(limit);
    }

    private static String extractBearer(String authorization) {
        if (authorization == null || !authorization.regionMatches(true, 0, "Bearer ", 0, 7)) {
            return null;
        }
        String token = authorization.substring(7).trim();
        return token.isEmpty() ? null : token;
    }
}
