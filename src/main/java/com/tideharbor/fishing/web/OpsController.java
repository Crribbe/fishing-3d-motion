package com.tideharbor.fishing.web;

import java.lang.management.ManagementFactory;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import org.springframework.http.HttpHeaders;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import com.tideharbor.fishing.admin.AdminRepository;
import com.tideharbor.fishing.admin.AdminService;
import com.tideharbor.fishing.netty.NettySessions;
import com.tideharbor.fishing.ops.OpsRepository;
import com.tideharbor.fishing.ops.RingBufferAppender;
import com.tideharbor.fishing.pk.PkService;
import com.tideharbor.fishing.service.GameService;

/** Read-only operations console API: service health, traffic and order metrics. */
@RestController
@RequestMapping("/api/ops")
public class OpsController {

    private final AdminService adminService;
    private final AdminRepository adminRepository;
    private final OpsRepository opsRepository;
    private final GameService gameService;
    private final PkService pkService;
    private final NettySessions nettySessions;
    private final JdbcTemplate jdbc;

    public OpsController(AdminService adminService, AdminRepository adminRepository, OpsRepository opsRepository,
                         GameService gameService, PkService pkService, NettySessions nettySessions,
                         JdbcTemplate jdbc) {
        this.adminService = adminService;
        this.adminRepository = adminRepository;
        this.opsRepository = opsRepository;
        this.gameService = gameService;
        this.pkService = pkService;
        this.nettySessions = nettySessions;
        this.jdbc = jdbc;
    }

    @GetMapping("/overview")
    public Map<String, Object> overview(
            @RequestHeader(value = HttpHeaders.AUTHORIZATION, required = false) String authorization) {
        adminService.requireAdmin(authorization);
        long since = opsRepository.todayStartMs();
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("onlineGameSockets", gameService.onlineCount());
        payload.put("nettyOnline", nettySessions.onlineCount());
        payload.put("nettyConnects", nettySessions.totalConnects());
        payload.put("nettyFrames", nettySessions.sentFrames());
        payload.put("pk", pkService.stats());
        payload.put("users", Map.of(
                "total", adminRepository.countUsers(),
                "banned", adminRepository.countBanned(),
                "registeredToday", adminRepository.countRegisteredSince(since),
                "coins", adminRepository.totalCoins()));
        payload.put("catchesToday", opsRepository.catchesToday(since));
        payload.put("ordersToday", opsRepository.ordersToday(since));
        payload.put("orderStatus", opsRepository.orderStatusCounts());
        payload.put("service", Map.of(
                "db", databaseUp(),
                "uptimeSeconds", ManagementFactory.getRuntimeMXBean().getUptime() / 1000,
                "memoryMb", usedMemoryMb(),
                "logLines", RingBufferAppender.tail(500).size()));
        return payload;
    }

    @GetMapping("/orders")
    public List<Map<String, Object>> orders(
            @RequestHeader(value = HttpHeaders.AUTHORIZATION, required = false) String authorization,
            @RequestParam(defaultValue = "20") int limit) {
        adminService.requireAdmin(authorization);
        return opsRepository.recentOrders(Math.min(Math.max(limit, 1), 100));
    }

    @GetMapping("/logs")
    public Map<String, Object> logs(
            @RequestHeader(value = HttpHeaders.AUTHORIZATION, required = false) String authorization,
            @RequestParam(defaultValue = "100") int lines) {
        adminService.requireAdmin(authorization);
        return Map.of("lines", RingBufferAppender.tail(Math.min(Math.max(lines, 1), 500)));
    }

    private String databaseUp() {
        try {
            jdbc.queryForObject("SELECT 1", Integer.class);
            return "up";
        } catch (Exception error) {
            return "down";
        }
    }

    private long usedMemoryMb() {
        Runtime runtime = Runtime.getRuntime();
        return (runtime.totalMemory() - runtime.freeMemory()) / (1024 * 1024);
    }
}
