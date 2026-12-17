package com.tideharbor.fishing.web;

import java.util.Map;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class HealthController {

    private final JdbcTemplate jdbc;

    public HealthController(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    @GetMapping("/api/health")
    public Map<String, Object> health() {
        Integer probe = jdbc.queryForObject("SELECT 1", Integer.class);
        return Map.of("status", "ok", "database", probe != null && probe == 1 ? "up" : "unknown");
    }
}

