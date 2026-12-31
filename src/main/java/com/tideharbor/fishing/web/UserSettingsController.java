package com.tideharbor.fishing.web;

import java.util.LinkedHashMap;
import java.util.Map;

import org.springframework.http.HttpHeaders;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import com.tideharbor.fishing.admin.AdminRepository;
import com.tideharbor.fishing.admin.AdminService;
import com.tideharbor.fishing.repo.GameRepository;

/** Self-service profile: nickname, password and a compact account summary. */
@RestController
@RequestMapping("/api/users/me")
public class UserSettingsController {

    public record NicknameRequest(String nickname) {
    }

    public record PasswordRequest(String oldPassword, String newPassword) {
    }

    private final AdminService adminService;
    private final GameRepository repository;
    private final AdminRepository adminRepository;

    public UserSettingsController(AdminService adminService, GameRepository repository,
                                  AdminRepository adminRepository) {
        this.adminService = adminService;
        this.repository = repository;
        this.adminRepository = adminRepository;
    }

    @GetMapping
    public Map<String, Object> me(
            @RequestHeader(value = HttpHeaders.AUTHORIZATION, required = false) String authorization) {
        long userId = adminService.requireUser(authorization);
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("userId", userId);
        payload.put("username", repository.findUsername(userId).orElse(""));
        payload.put("nickname", repository.findNickname(userId).orElse(null));
        String role = adminRepository.roleOf(userId).orElse("PLAYER");
        payload.put("role", role);
        payload.put("admin", "ADMIN".equals(role));
        return payload;
    }

    @PatchMapping
    public Map<String, Object> updateNickname(
            @RequestHeader(value = HttpHeaders.AUTHORIZATION, required = false) String authorization,
            @RequestBody NicknameRequest request) {
        long userId = adminService.requireUser(authorization);
        adminService.updateProfile(userId, request.nickname());
        return Map.of("ok", true, "nickname", repository.findNickname(userId).orElse(null));
    }

    @PostMapping("/password")
    public Map<String, Object> changePassword(
            @RequestHeader(value = HttpHeaders.AUTHORIZATION, required = false) String authorization,
            @RequestBody PasswordRequest request) {
        long userId = adminService.requireUser(authorization);
        adminService.changePassword(userId, request.oldPassword(), request.newPassword());
        return Map.of("ok", true);
    }
}
