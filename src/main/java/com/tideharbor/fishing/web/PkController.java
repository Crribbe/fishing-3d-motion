package com.tideharbor.fishing.web;

import java.util.List;
import java.util.Map;

import com.tideharbor.fishing.ApiException;
import com.tideharbor.fishing.pk.PkService;
import com.tideharbor.fishing.service.AuthService;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * Read-only PK records. Matches are played over the WebSocket; this endpoint only
 * serves the "recent matches" board and the signed-in angler's own record.
 */
@RestController
@RequestMapping("/api/pk")
public class PkController {

    private final AuthService authService;
    private final PkService pkService;

    public PkController(AuthService authService, PkService pkService) {
        this.authService = authService;
        this.pkService = pkService;
    }

    @GetMapping("/history")
    public Map<String, Object> history(
            @RequestHeader(value = HttpHeaders.AUTHORIZATION, required = false) String authorization,
            @RequestParam(defaultValue = "10") int limit) {
        long playerId = requirePlayer(authorization);
        List<Map<String, Object>> matches = pkService.history(limit);
        return Map.of("matches", matches, "stats", pkService.stats(playerId));
    }

    @GetMapping("/stats")
    public Map<String, Object> stats(
            @RequestHeader(value = HttpHeaders.AUTHORIZATION, required = false) String authorization) {
        long playerId = requirePlayer(authorization);
        return pkService.stats(playerId);
    }

    private long requirePlayer(String authorization) {
        String token = extractBearer(authorization);
        if (token == null) {
            throw new ApiException(HttpStatus.UNAUTHORIZED, "AUTH_REQUIRED", "请先登录后再查看 PK 战绩。");
        }
        return authService.authenticate(token)
                .orElseThrow(() -> new ApiException(HttpStatus.UNAUTHORIZED, "AUTH_REQUIRED",
                        "登录已失效，请重新登录。"));
    }

    private static String extractBearer(String authorization) {
        if (authorization == null || !authorization.regionMatches(true, 0, "Bearer ", 0, 7)) {
            return null;
        }
        String token = authorization.substring(7).trim();
        return token.isEmpty() ? null : token;
    }
}
