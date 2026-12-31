package com.tideharbor.fishing.web;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import org.springframework.http.HttpHeaders;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import com.tideharbor.fishing.admin.AdminRepository;
import com.tideharbor.fishing.admin.AdminService;

/** Operator console API: player moderation, catalog edits and force logout. */
@RestController
@RequestMapping("/api/admin")
public class AdminController {

    public record UpdateUserRequest(String nickname, Integer coins, String role, Boolean banned) {
    }

    public record UpdateItemRequest(String name, Integer price, Double power, Double luck, Double stability) {
    }

    public record ResetPasswordRequest(String password) {
    }

    private final AdminService adminService;
    private final AdminRepository adminRepository;
    private final org.springframework.security.crypto.password.PasswordEncoder passwordEncoder;

    public AdminController(AdminService adminService, AdminRepository adminRepository,
                           org.springframework.security.crypto.password.PasswordEncoder passwordEncoder) {
        this.adminService = adminService;
        this.adminRepository = adminRepository;
        this.passwordEncoder = passwordEncoder;
    }

    @GetMapping("/users")
    public Map<String, Object> users(
            @RequestHeader(value = HttpHeaders.AUTHORIZATION, required = false) String authorization,
            @RequestParam(defaultValue = "") String q,
            @RequestParam(defaultValue = "100") int limit) {
        adminService.requireAdmin(authorization);
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("users", adminRepository.listUsers(q, Math.min(Math.max(limit, 1), 200)));
        payload.put("total", adminRepository.countUsers());
        payload.put("banned", adminRepository.countBanned());
        payload.put("coins", adminRepository.totalCoins());
        return payload;
    }

    @PatchMapping("/users/{id}")
    public Map<String, Object> updateUser(
            @RequestHeader(value = HttpHeaders.AUTHORIZATION, required = false) String authorization,
            @PathVariable long id,
            @RequestBody UpdateUserRequest request) {
        adminService.requireAdmin(authorization);
        adminRepository.updateUser(id, request.nickname(), request.coins(), request.role(), request.banned(),
                System.currentTimeMillis());
        if (Boolean.TRUE.equals(request.banned())) {
            adminRepository.revokeSessions(id, System.currentTimeMillis());
        }
        return Map.of("ok", true, "user", adminRepository.findUser(id).orElse(null));
    }

    @PostMapping("/users/{id}/reset-password")
    public Map<String, Object> resetPassword(
            @RequestHeader(value = HttpHeaders.AUTHORIZATION, required = false) String authorization,
            @PathVariable long id,
            @RequestBody ResetPasswordRequest request) {
        adminService.requireAdmin(authorization);
        String password = request.password() == null || request.password().isBlank()
                ? "tide" + (100000 + (int) (Math.random() * 899999))
                : request.password();
        String hash = passwordEncoder.encode(password);
        adminRepository.resetPassword(id, hash, System.currentTimeMillis());
        adminRepository.revokeSessions(id, System.currentTimeMillis());
        return Map.of("ok", true, "password", password);
    }

    @GetMapping("/items")
    public List<AdminRepository.AdminItem> items(
            @RequestHeader(value = HttpHeaders.AUTHORIZATION, required = false) String authorization) {
        adminService.requireAdmin(authorization);
        return adminRepository.listItems();
    }

    @PutMapping("/items/{id}")
    public Map<String, Object> updateItem(
            @RequestHeader(value = HttpHeaders.AUTHORIZATION, required = false) String authorization,
            @PathVariable String id,
            @RequestBody UpdateItemRequest request) {
        adminService.requireAdmin(authorization);
        adminRepository.updateItem(id, request.name(), request.price(), request.power(), request.luck(),
                request.stability());
        return Map.of("ok", true);
    }

    @GetMapping("/sessions")
    public List<AdminRepository.AdminSession> sessions(
            @RequestHeader(value = HttpHeaders.AUTHORIZATION, required = false) String authorization) {
        adminService.requireAdmin(authorization);
        return adminRepository.listSessions(50);
    }

    @DeleteMapping("/sessions/{id}")
    public Map<String, Object> revokeSession(
            @RequestHeader(value = HttpHeaders.AUTHORIZATION, required = false) String authorization,
            @PathVariable long id) {
        adminService.requireAdmin(authorization);
        adminRepository.revokeSessionById(id, System.currentTimeMillis());
        return Map.of("ok", true);
    }
}
