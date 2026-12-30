package com.tideharbor.fishing.service;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.time.Clock;
import java.util.Base64;
import java.util.HexFormat;
import java.util.Optional;
import java.util.regex.Pattern;

import com.tideharbor.fishing.ApiException;
import com.tideharbor.fishing.GameRuleException;
import com.tideharbor.fishing.config.FishingProperties;
import com.tideharbor.fishing.dto.PlayerDto;
import com.tideharbor.fishing.repo.AuthUser;
import com.tideharbor.fishing.repo.GameRepository;
import com.tideharbor.fishing.repo.PlayerProfile;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;

@Service
public class AuthService {

    private static final Pattern USERNAME_PATTERN = Pattern.compile("^[\\p{L}\\p{N}_]+$");
    private static final int MAX_BCRYPT_PASSWORD_BYTES = 72;

    private final GameRepository repository;
    private final PasswordEncoder passwordEncoder;
    private final FishingProperties properties;
    private final Clock clock;
    private final SecureRandom secureRandom = new SecureRandom();

    public AuthService(GameRepository repository, PasswordEncoder passwordEncoder,
                       FishingProperties properties, Clock clock) {
        this.repository = repository;
        this.passwordEncoder = passwordEncoder;
        this.properties = properties;
        this.clock = clock;
    }

    public AuthResult register(String rawUsername, String rawPassword) {
        String username = normalizeUsername(rawUsername);
        validatePassword(rawPassword);
        if (repository.usernameExists(username)) {
            throw new ApiException(HttpStatus.CONFLICT, "USERNAME_TAKEN", "这个渔夫名已经被使用了，换一个试试。");
        }
        String passwordHash = passwordEncoder.encode(rawPassword);
        long now = clock.millis();
        long userId;
        try {
            userId = repository.createUser(username, passwordHash, properties.getStarterCoins(), now);
        } catch (GameRuleException ex) {
            throw new ApiException(HttpStatus.CONFLICT, ex.code(), ex.getMessage());
        } catch (DuplicateKeyException ex) {
            throw new ApiException(HttpStatus.CONFLICT, "USERNAME_TAKEN", "这个渔夫名已经被使用了，换一个试试。");
        }
        String token = issueToken(userId, now);
        PlayerProfile profile = repository.loadProfile(userId);
        return new AuthResult(token, profile.toDto());
    }

    public AuthResult login(String rawUsername, String password) {
        String username = rawUsername == null ? "" : rawUsername.trim();
        Optional<AuthUser> candidate = username.isEmpty() ? Optional.empty() : repository.findAuthByUsername(username);
        if (candidate.isEmpty() || password == null || !passwordEncoder.matches(password, candidate.get().passwordHash())) {
            throw new ApiException(HttpStatus.UNAUTHORIZED, "INVALID_CREDENTIALS", "渔夫名或密码不正确。");
        }
        AuthUser user = candidate.get();
        long now = clock.millis();
        String token = issueToken(user.id(), now);
        repository.touchLastLogin(user.id(), now);
        return new AuthResult(token, repository.loadProfile(user.id()).toDto());
    }

    public Optional<Long> authenticate(String rawToken) {
        if (rawToken == null || rawToken.isBlank() || rawToken.length() > 256) {
            return Optional.empty();
        }
        return repository.findUserIdByActiveToken(hashToken(rawToken), clock.millis());
    }

    public void logout(String rawToken) {
        if (rawToken == null || rawToken.isBlank() || rawToken.length() > 256) {
            return;
        }
        repository.revokeToken(hashToken(rawToken), clock.millis());
    }

    /**
     * Only a SHA-256 digest of the random bearer token is persisted. The raw token is
     * returned once to the browser and can never be recovered from the database.
     */
    private String issueToken(long userId, long nowMs) {
        byte[] bytes = new byte[32];
        secureRandom.nextBytes(bytes);
        String rawToken = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
        long expiresAt = nowMs + properties.getTokenTtlHours() * 3_600_000L;
        repository.createAuthSession(userId, hashToken(rawToken), nowMs, expiresAt);
        return rawToken;
    }

    public static String hashToken(String rawToken) {
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            return HexFormat.of().formatHex(digest.digest(rawToken.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException ex) {
            throw new IllegalStateException("SHA-256 is required by the JDK", ex);
        }
    }

    private static String normalizeUsername(String rawUsername) {
        String username = rawUsername == null ? "" : rawUsername.trim();
        int length = username.codePointCount(0, username.length());
        if (length < 3 || length > 16 || !USERNAME_PATTERN.matcher(username).matches()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "INVALID_USERNAME",
                    "渔夫名需要 3–16 个字符，只能包含中英文、数字和下划线。");
        }
        return username;
    }

    private static void validatePassword(String password) {
        if (password == null || password.length() < 8 || password.length() > 64
                || password.getBytes(StandardCharsets.UTF_8).length > MAX_BCRYPT_PASSWORD_BYTES) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "INVALID_PASSWORD",
                    "密码需要 8–64 个字符，且 UTF-8 编码后不超过 72 字节。");
        }
    }

    public record AuthResult(String token, PlayerDto player) {
    }
}
