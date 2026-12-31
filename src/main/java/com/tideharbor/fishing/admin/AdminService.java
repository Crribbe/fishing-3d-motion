package com.tideharbor.fishing.admin;

import java.time.Clock;
import java.util.Optional;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import com.tideharbor.fishing.ApiException;
import com.tideharbor.fishing.repo.GameRepository;
import com.tideharbor.fishing.service.AuthService;

import jakarta.annotation.PostConstruct;

/** Shared authentication/authorization helpers for the admin and ops consoles. */
@Service
public class AdminService {

    private final AdminRepository adminRepository;
    private final GameRepository repository;
    private final AuthService authService;
    private final PasswordEncoder passwordEncoder;
    private final Clock clock;
    private final String bootstrapAdmin;

    public AdminService(AdminRepository adminRepository, GameRepository repository, AuthService authService,
                        PasswordEncoder passwordEncoder, Clock clock,
                        @Value("${fishing.admin-username:}") String bootstrapAdmin) {
        this.adminRepository = adminRepository;
        this.repository = repository;
        this.authService = authService;
        this.passwordEncoder = passwordEncoder;
        this.clock = clock;
        this.bootstrapAdmin = bootstrapAdmin;
    }

    /** Promote the account named by FISHING_ADMIN_USERNAME so the console is reachable. */
    @PostConstruct
    public void promoteBootstrapAdmin() {
        if (bootstrapAdmin == null || bootstrapAdmin.isBlank()) {
            return;
        }
        repository.findAuthByUsername(bootstrapAdmin.trim()).ifPresent(user ->
                adminRepository.updateUser(user.id(), null, null, "ADMIN", null, clock.millis()));
    }

    public long requireUser(String authorization) {
        String token = extractBearer(authorization);
        if (token == null) {
            throw new ApiException(HttpStatus.UNAUTHORIZED, "AUTH_REQUIRED", "请先登录。");
        }
        return authService.authenticate(token)
                .orElseThrow(() -> new ApiException(HttpStatus.UNAUTHORIZED, "AUTH_FAILED", "登录已失效，请重新登录。"));
    }

    public long requireAdmin(String authorization) {
        long userId = requireUser(authorization);
        String role = adminRepository.roleOf(userId).orElse("PLAYER");
        if (!"ADMIN".equals(role)) {
            throw new ApiException(HttpStatus.FORBIDDEN, "ADMIN_REQUIRED", "需要管理员权限。");
        }
        return userId;
    }

    @Transactional
    public void updateProfile(long userId, String nickname) {
        String clean = nickname == null ? "" : nickname.trim();
        if (clean.length() > 20) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "NICKNAME_TOO_LONG", "昵称最多 20 个字符。");
        }
        repository.updateNickname(userId, clean.isEmpty() ? null : clean, clock.millis());
    }

    @Transactional
    public void changePassword(long userId, String oldPassword, String newPassword) {
        if (newPassword == null || newPassword.length() < 6) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "PASSWORD_TOO_SHORT", "新密码至少 6 位。");
        }
        var auth = repository.findAuthById(userId)
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "USER_NOT_FOUND", "账号不存在。"));
        if (!passwordEncoder.matches(oldPassword == null ? "" : oldPassword, auth.passwordHash())) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "PASSWORD_MISMATCH", "原密码不正确。");
        }
        repository.updatePassword(userId, passwordEncoder.encode(newPassword), clock.millis());
        adminRepository.revokeSessions(userId, clock.millis());
    }

    public void ensureNotBanned(Optional<Long> userId) {
        if (userId.isPresent() && adminRepository.isBanned(userId.get())) {
            throw new ApiException(HttpStatus.FORBIDDEN, "ACCOUNT_BANNED", "该账号已被封禁，请联系管理员。");
        }
    }

    private static String extractBearer(String authorization) {
        if (authorization == null || !authorization.regionMatches(true, 0, "Bearer ", 0, 7)) {
            return null;
        }
        String token = authorization.substring(7).trim();
        return token.isEmpty() ? null : token;
    }
}
