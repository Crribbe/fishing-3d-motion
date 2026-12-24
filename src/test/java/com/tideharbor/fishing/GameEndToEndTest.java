package com.tideharbor.fishing;

import static org.assertj.core.api.Assertions.assertThat;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.net.http.WebSocket;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.CompletionStage;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.function.BooleanSupplier;
import java.util.function.Predicate;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.test.context.ActiveProfiles;

/**
 * V0.2 single-player end-to-end test. A real Spring Boot server on a random port is
 * driven through HTTP and a real WebSocket client against the real MySQL 8 test DB.
 * A second and third account prove that other anglers' persisted progress is visible
 * through GET /api/anglers, while no live room / chat / catch broadcasts are sent.
 */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@ActiveProfiles("test")
@DirtiesContext(classMode = DirtiesContext.ClassMode.AFTER_CLASS)
class GameEndToEndTest {

    private static final Duration SHORT = Duration.ofSeconds(3);
    private static final Duration MEDIUM = Duration.ofSeconds(5);
    private static final String ALICE = "海风_42";
    private static final String BOB = "灯塔_42";
    private static final String CAROL = "珊瑚_42";
    private static final String PASSWORD = "OceanWaves!2026";
    private static final Set<String> LIVE_MULTIPLAYER_TYPES =
            Set.of("ROOM_STATE", "LOBBY", "CHAT", "CAUGHT", "FIGHT_START", "FIGHT_TICK", "STATE", "ESCAPED");

    @LocalServerPort
    private int port;

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private ObjectMapper mapper;

    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build();

    @BeforeEach
    void cleanGameData() {
        jdbc.update("DELETE FROM pk_participant");
        jdbc.update("DELETE FROM pk_match");
        jdbc.update("DELETE FROM catches");
        jdbc.update("DELETE FROM play_sessions");
        jdbc.update("DELETE FROM auth_sessions");
        jdbc.update("DELETE FROM user_equipment");
        jdbc.update("DELETE FROM user_items");
        jdbc.update("DELETE FROM users");
    }

    @Test
    void firstPersonSinglePlayerFlowPersistsProgressAndShowsOtherAnglers() throws Exception {
        // --- REST auth and the asynchronous angler directory ----------------------
        HttpResponse<String> health = get("/api/health", null);
        assertThat(health.statusCode()).isEqualTo(200);
        assertThat(mapper.readTree(health.body()).path("database").asText()).isEqualTo("up");

        HttpResponse<String> missingToken = get("/api/anglers", null);
        assertThat(missingToken.statusCode()).isEqualTo(401);
        assertThat(mapper.readTree(missingToken.body()).path("error").asText()).isEqualTo("AUTH_REQUIRED");

        HttpResponse<String> invalidToken = get("/api/anglers", "not-a-real-token");
        assertThat(invalidToken.statusCode()).isEqualTo(401);

        HttpResponse<String> shortPassword = post("/api/auth/register",
                "{\"username\":\"TooShort\",\"password\":\"tiny\"}");
        assertThat(shortPassword.statusCode()).isEqualTo(400);
        assertThat(mapper.readTree(shortPassword.body()).path("error").asText()).isEqualTo("INVALID_PASSWORD");

        String aliceToken = register(ALICE);
        String bobToken = register(BOB);
        String carolToken = register(CAROL);

        HttpResponse<String> duplicate = post("/api/auth/register",
                "{\"username\":\"" + ALICE + "\",\"password\":\"" + PASSWORD + "\"}");
        assertThat(duplicate.statusCode()).isEqualTo(409);
        assertThat(mapper.readTree(duplicate.body()).path("error").asText()).isEqualTo("USERNAME_TAKEN");

        HttpResponse<String> wrongPassword = post("/api/auth/login",
                "{\"username\":\"" + ALICE + "\",\"password\":\"NotThePassword!1\"}");
        assertThat(wrongPassword.statusCode()).isEqualTo(401);
        assertThat(mapper.readTree(wrongPassword.body()).path("error").asText()).isEqualTo("INVALID_CREDENTIALS");

        // Three persisted profiles are visible before anyone has caught a fish.
        JsonNode directoryBefore = getJson("/api/anglers", aliceToken);
        assertThat(directoryBefore.path("totalAnglers").asInt()).isEqualTo(3);
        assertThat(directoryBefore.path("anglers")).hasSize(3);
        List<String> namesBefore = new ArrayList<>();
        directoryBefore.path("anglers").forEach(node -> namesBefore.add(node.path("username").asText()));
        assertThat(namesBefore).containsExactlyInAnyOrder(ALICE, BOB, CAROL);
        JsonNode carolSnapshot = null;
        for (JsonNode angler : directoryBefore.path("anglers")) {
            if (CAROL.equals(angler.path("username").asText())) {
                carolSnapshot = angler;
            }
        }
        assertThat(carolSnapshot).isNotNull();
        assertThat(carolSnapshot.path("level").asInt()).isEqualTo(1);
        assertThat(carolSnapshot.path("totalCatches").asInt()).isZero();
        assertThat(carolSnapshot.path("discoveredFish").asInt()).isZero();
        assertThat(carolSnapshot.path("unlockedSpots").asInt()).isEqualTo(1);
        assertThat(carolSnapshot.path("playTimeSeconds").asLong()).isZero();

        JsonNode limitedDirectory = getJson("/api/anglers?limit=1", bobToken);
        assertThat(limitedDirectory.path("totalAnglers").asInt()).isEqualTo(3);
        assertThat(limitedDirectory.path("anglers")).hasSize(1);

        // --- Login, first-person catalog rules and absence of room state -----------
        WsClient alice = new WsClient(mapper);
        WsClient bob = new WsClient(mapper);
        try {
            alice.connect("ws://127.0.0.1:" + port + "/ws");
            alice.awaitType("HELLO", SHORT);
            alice.send(Map.of("type", "AUTH", "token", aliceToken));
            JsonNode aliceAuth = alice.awaitType("AUTH_OK", SHORT);
            assertThat(aliceAuth.path("player").path("username").asText()).isEqualTo(ALICE);
            assertThat(aliceAuth.path("player").path("coins").asInt()).isEqualTo(500);
            JsonNode catalog = aliceAuth.path("catalog");
            assertThat(catalog.path("spots")).hasSize(3);
            assertThat(catalog.path("items")).hasSize(9);
            assertThat(catalog.path("castMinPowerPermille").asInt()).isEqualTo(120);
            assertThat(catalog.path("castRareBonusMax").asDouble()).isEqualTo(0.80);
            assertThat(catalog.path("castMinDistanceMeters").asDouble()).isEqualTo(5.0);
            assertThat(catalog.path("castMaxDistanceMeters").asDouble()).isEqualTo(18.0);
            assertThat(catalog.path("strikeWindowBaseMs").asLong()).isEqualTo(1700);
            assertThat(aliceAuth.has("rooms")).isFalse();
            assertThat(aliceAuth.has("onlineCount")).isFalse();
            assertThat(aliceAuth.has("leaderboard")).isFalse();

            bob.connect("ws://127.0.0.1:" + port + "/ws");
            bob.awaitType("HELLO", SHORT);
            bob.send(Map.of("type", "AUTH", "token", bobToken));
            JsonNode bobAuth = bob.awaitType("AUTH_OK", SHORT);
            assertThat(bobAuth.path("player").path("username").asText()).isEqualTo(BOB);
            assertThat(bobAuth.has("rooms")).isFalse();

            // The old room/lobby protocol is gone: these commands are no longer accepted.
            alice.send(Map.of("type", "JOIN_ROOM", "roomId", "dawn_pier"));
            JsonNode legacyRoom = alice.awaitType("ERROR", SHORT);
            assertThat(legacyRoom.path("code").asText()).isEqualTo("UNKNOWN_MESSAGE");
            bob.send(Map.of("type", "CHAT", "text", "还有人联机吗？"));
            JsonNode legacyChat = bob.awaitType("ERROR", SHORT);
            assertThat(legacyChat.path("code").asText()).isEqualTo("UNKNOWN_MESSAGE");

            // --- Cast validation: spot, lock, too-soft swing and invalid values -----
            alice.send(Map.of("type", "CAST", "spotId", "unknown_spot", "powerPermille", 500));
            assertThat(alice.awaitType("ERROR", SHORT).path("code").asText()).isEqualTo("SPOT_NOT_FOUND");
            alice.send(Map.of("type", "CAST", "spotId", "coral_bay", "powerPermille", 500));
            JsonNode locked = alice.awaitType("ERROR", SHORT);
            assertThat(locked.path("code").asText()).isEqualTo("SPOT_LOCKED");
            assertThat(locked.path("message").asText()).contains("5");
            alice.send(Map.of("type", "CAST", "spotId", "dawn_pier", "powerPermille", 50));
            JsonNode tooSoft = alice.awaitType("ERROR", SHORT);
            assertThat(tooSoft.path("code").asText()).isEqualTo("CAST_TOO_SOFT");
            alice.send(Map.of("type", "CAST", "spotId", "dawn_pier", "powerPermille", 1500));
            assertThat(alice.awaitType("ERROR", SHORT).path("code").asText()).isEqualTo("INVALID_CAST_POWER");
            alice.send(Map.of("type", "CAST", "spotId", "dawn_pier", "powerPermille", -1));
            assertThat(alice.awaitType("ERROR", SHORT).path("code").asText()).isEqualTo("INVALID_CAST_POWER");

            // --- A full-amplitude swing adds the maximum +0.80 rarity bias -----------
            alice.send(Map.of("type", "CAST", "spotId", "dawn_pier", "powerPermille", 1000));
            JsonNode castState = alice.await("CASTING state", message ->
                    isType(message, "STATE") && "CASTING".equals(message.path("phase").asText()), SHORT);
            assertThat(castState.path("powerPermille").asInt()).isEqualTo(1000);
            assertThat(castState.path("castDistanceMeters").asDouble()).isEqualTo(18.0);
            assertThat(castState.path("castRarityBonus").asDouble()).isEqualTo(0.80);
            assertThat(castState.path("castEndsAtMs").asLong()).isPositive();
            JsonNode bite = alice.await("BITE state", message ->
                    isType(message, "STATE") && "BITE".equals(message.path("phase").asText()), MEDIUM);
            assertThat(bite.path("biteDeadlineAtMs").asLong()).isGreaterThan(System.currentTimeMillis());

            alice.send(Map.of("type", "STRIKE"));
            JsonNode fightStart = alice.awaitType("FIGHT_START", SHORT);
            JsonNode fish = fightStart.path("fish");
            assertThat(fish.path("fishId").asText()).isNotBlank();
            assertThat(fish.path("name").asText()).isNotBlank();
            assertThat(fish.path("weightGrams").asInt()).isPositive();
            assertThat(fish.path("valueCoins").asInt()).isPositive();
            assertThat(fightStart.path("progress").asDouble()).isZero();
            assertThat(fightStart.path("powerPermille").asInt()).isEqualTo(1000);
            assertThat(fightStart.path("castDistanceMeters").asDouble()).isEqualTo(18.0);
            assertThat(fightStart.path("castRarityBonus").asDouble()).isEqualTo(0.80);

            alice.send(Map.of("type", "REEL_START"));
            alice.await("fight progress updates", message ->
                    isType(message, "FIGHT_TICK") && message.path("progress").asDouble() > 0.0, SHORT);
            JsonNode caught = alice.awaitType("CAUGHT", MEDIUM);
            assertThat(caught.path("personalBest").asBoolean()).isTrue();
            assertThat(caught.path("fish").path("fishId").asText()).isEqualTo(fish.path("fishId").asText());
            int valueCoins = caught.path("fish").path("valueCoins").asInt();
            assertThat(caught.path("valueCoins").asInt()).isEqualTo(valueCoins);
            assertThat(caught.path("coins").asInt()).isEqualTo(500 + valueCoins);
            assertThat(caught.path("player").path("totalCatches").asInt()).isEqualTo(1);
            assertThat(caught.path("player").path("biggestWeightG").asInt())
                    .isEqualTo(fish.path("weightGrams").asInt());
            assertThat(caught.path("spotId").asText()).isEqualTo("dawn_pier");
            assertThat(caught.path("castPowerPermille").asInt()).isEqualTo(1000);
            assertThat(caught.path("castDistanceMeters").asDouble()).isEqualTo(18.0);
            assertThat(caught.path("castRarityBonus").asDouble()).isEqualTo(0.80);
            assertThat(caught.path("readyAtMs").asLong()).isPositive();
            assertThat(caught.has("tideTriggered")).isFalse();

            // Bob must not receive Alice's catch, a room broadcast, a chat or a lobby update.
            List<JsonNode> bobInbox = bob.drain(Duration.ofMillis(220));
            assertThat(bobInbox).noneMatch(message -> LIVE_MULTIPLAYER_TYPES.contains(message.path("type").asText()));

            // --- Persisted catch and public progress of "other players" --------------
            Map<String, Object> aliceRow = jdbc.queryForMap(
                    "SELECT id, coins, total_catches, biggest_weight_g FROM users WHERE username = ?", ALICE);
            assertThat(((Number) aliceRow.get("coins")).intValue()).isEqualTo(500 + valueCoins);
            assertThat(((Number) aliceRow.get("total_catches")).intValue()).isEqualTo(1);
            assertThat(((Number) aliceRow.get("biggest_weight_g")).intValue())
                    .isEqualTo(fish.path("weightGrams").asInt());
            Map<String, Object> catchRow = jdbc.queryForMap(
                    "SELECT spot_id, fish_id, rarity, weight_g, value_coins FROM catches WHERE user_id = ?",
                    ((Number) aliceRow.get("id")).longValue());
            assertThat(catchRow.get("spot_id")).isEqualTo("dawn_pier");
            assertThat(catchRow.get("fish_id")).isEqualTo(fish.path("fishId").asText());
            assertThat(catchRow.get("rarity")).isEqualTo(fish.path("rarity").asText());
            assertThat(((Number) catchRow.get("weight_g")).intValue()).isEqualTo(fish.path("weightGrams").asInt());

            JsonNode directoryAfterCatch = getJson("/api/anglers", carolToken);
            assertThat(directoryAfterCatch.path("totalAnglers").asInt()).isEqualTo(3);
            JsonNode topAngler = directoryAfterCatch.path("anglers").get(0);
            assertThat(topAngler.path("username").asText()).isEqualTo(ALICE);
            assertThat(topAngler.path("userId").asLong()).isEqualTo(((Number) aliceRow.get("id")).longValue());
            assertThat(topAngler.path("totalCatches").asInt()).isEqualTo(1);
            assertThat(topAngler.path("biggestWeightG").asInt()).isEqualTo(fish.path("weightGrams").asInt());
            assertThat(topAngler.path("discoveredFish").asInt()).isEqualTo(1);
            assertThat(topAngler.path("unlockedSpots").asInt()).isEqualTo(1);
            assertThat(topAngler.path("level").asInt()).isEqualTo(1);
            assertThat(topAngler.path("rodId").asText()).isEqualTo("rod_bamboo");
            assertThat(directoryAfterCatch.path("anglers")).hasSize(3);

            // --- Buy and equip through the live session (still single-player) --------
            int coinsBeforeBuy = caught.path("coins").asInt();
            alice.send(Map.of("type", "BUY", "itemId", "rod_carbon"));
            JsonNode bought = alice.await("purchase confirmation", message ->
                    isType(message, "PLAYER_UPDATE") && inventoryContains(message, "rod_carbon"), SHORT);
            assertThat(bought.path("player").path("coins").asInt()).isEqualTo(coinsBeforeBuy - 180);
            assertThat(bought.path("player").path("equipment").path("rodId").asText()).isEqualTo("rod_bamboo");
            assertThat(bought.path("notice").asText()).contains("碳纹路亚竿");

            alice.send(Map.of("type", "EQUIP", "itemId", "rod_carbon"));
            JsonNode equipped = alice.await("equip confirmation", message ->
                    isType(message, "PLAYER_UPDATE")
                            && "rod_carbon".equals(message.path("player").path("equipment").path("rodId").asText()), SHORT);
            assertThat(equipped.path("player").path("loadout").path("power").asDouble()).isEqualTo(1.22);
            assertThat(equipped.path("notice").asText()).contains("已装备");

            JsonNode directoryAfterEquip = getJson("/api/anglers", bobToken);
            JsonNode equippedInDirectory = directoryAfterEquip.path("anglers").get(0);
            assertThat(equippedInDirectory.path("username").asText()).isEqualTo(ALICE);
            assertThat(equippedInDirectory.path("rodId").asText()).isEqualTo("rod_carbon");
            assertThat(equippedInDirectory.path("lineId").asText()).isEqualTo("line_hemp");
            assertThat(equippedInDirectory.path("baitId").asText()).isEqualTo("bait_dough");

            // --- Play time is checkpointed, finalized on disconnect and persisted -----
            JsonNode timeUpdate = alice.await("live play-time checkpoint", message ->
                    isType(message, "PLAY_TIME") && message.path("playTimeSeconds").asLong() >= 1, MEDIUM);
            long reportedPlayTime = timeUpdate.path("playTimeSeconds").asLong();
            assertThat(reportedPlayTime).isGreaterThanOrEqualTo(1);

            bob.close();
            awaitCondition("Bob's play session finalized", Duration.ofSeconds(3), () ->
                    jdbc.queryForObject("""
                            SELECT COUNT(*) FROM play_sessions ps JOIN users u ON u.id = ps.user_id
                            WHERE u.username = ? AND ps.ended_at_ms IS NOT NULL
                            """, Integer.class, BOB) == 1);
            // Bob leaving produces no live presence/lobby frame in Alice's inbox.
            List<JsonNode> aliceAfterBobLeft = alice.drain(Duration.ofMillis(220));
            assertThat(aliceAfterBobLeft).noneMatch(message -> LIVE_MULTIPLAYER_TYPES.contains(message.path("type").asText()));

            // Bob is offline now, but his persisted profile is still in the directory.
            JsonNode directoryAfterBobLeft = getJson("/api/anglers", aliceToken);
            assertThat(directoryAfterBobLeft.path("totalAnglers").asInt()).isEqualTo(3);
            List<String> namesAfterBobLeft = new ArrayList<>();
            directoryAfterBobLeft.path("anglers").forEach(node -> namesAfterBobLeft.add(node.path("username").asText()));
            assertThat(namesAfterBobLeft).containsExactlyInAnyOrder(ALICE, BOB, CAROL);

            alice.close();
            awaitCondition("Alice's play session finalized", Duration.ofSeconds(3), () ->
                    jdbc.queryForObject("""
                            SELECT COUNT(*) FROM play_sessions ps JOIN users u ON u.id = ps.user_id
                            WHERE u.username = ? AND ps.ended_at_ms IS NOT NULL
                            """, Integer.class, ALICE) == 1);

            long aliceId = ((Number) aliceRow.get("id")).longValue();
            long finalPlayTime = jdbc.queryForObject(
                    "SELECT play_time_seconds FROM users WHERE id = ?", Long.class, aliceId);
            assertThat(finalPlayTime).isGreaterThanOrEqualTo(reportedPlayTime);
            Map<String, Object> sessionRow = jdbc.queryForMap(
                    "SELECT duration_seconds, ended_at_ms, started_at_ms FROM play_sessions WHERE user_id = ?", aliceId);
            assertThat(((Number) sessionRow.get("duration_seconds")).intValue()).isEqualTo((int) finalPlayTime);
            assertThat(((Number) sessionRow.get("ended_at_ms")).longValue())
                    .isGreaterThan(((Number) sessionRow.get("started_at_ms")).longValue());

            Map<String, Object> bobSession = jdbc.queryForMap("""
                    SELECT ps.ended_at_ms, ps.duration_seconds FROM play_sessions ps
                    JOIN users u ON u.id = ps.user_id WHERE u.username = ?
                    """, BOB);
            assertThat(((Number) bobSession.get("ended_at_ms")).longValue()).isPositive();
            assertThat(((Number) bobSession.get("duration_seconds")).intValue()).isGreaterThanOrEqualTo(0);

            // --- Logging in again returns persisted wallet, gear, record and time -----
            HttpResponse<String> login = post("/api/auth/login",
                    "{\"username\":\"" + ALICE + "\",\"password\":\"" + PASSWORD + "\"}");
            assertThat(login.statusCode()).isEqualTo(200);
            JsonNode loggedInPlayer = mapper.readTree(login.body()).path("player");
            assertThat(loggedInPlayer.path("coins").asInt()).isEqualTo(coinsBeforeBuy - 180);
            assertThat(loggedInPlayer.path("totalCatches").asInt()).isEqualTo(1);
            assertThat(loggedInPlayer.path("biggestWeightG").asInt()).isEqualTo(fish.path("weightGrams").asInt());
            assertThat(loggedInPlayer.path("playTimeSeconds").asLong()).isEqualTo(finalPlayTime);
            assertThat(loggedInPlayer.path("equipment").path("rodId").asText()).isEqualTo("rod_carbon");
            assertThat(loggedInPlayer.path("loadout").path("power").asDouble()).isEqualTo(1.22);
            assertThat(loggedInPlayer.path("inventory")).anyMatch(node -> "rod_carbon".equals(node.asText()));

            JsonNode directoryAfterRelogin = getJson("/api/anglers", mapper.readTree(login.body()).path("token").asText());
            JsonNode aliceAfterRelogin = directoryAfterRelogin.path("anglers").get(0);
            assertThat(aliceAfterRelogin.path("username").asText()).isEqualTo(ALICE);
            assertThat(aliceAfterRelogin.path("playTimeSeconds").asLong()).isEqualTo(finalPlayTime);
            assertThat(aliceAfterRelogin.path("rodId").asText()).isEqualTo("rod_carbon");
        } finally {
            alice.closeQuietly();
            bob.closeQuietly();
        }
    }

    private String register(String username) throws Exception {
        HttpResponse<String> response = post("/api/auth/register",
                mapper.writeValueAsString(Map.of("username", username, "password", PASSWORD)));
        assertThat(response.statusCode())
                .as("register %s -> %s", username, response.body())
                .isEqualTo(201);
        return mapper.readTree(response.body()).path("token").asText();
    }

    private JsonNode getJson(String path, String bearerToken) throws Exception {
        HttpResponse<String> response = get(path, bearerToken);
        assertThat(response.statusCode()).as("GET %s -> %s", path, response.body()).isEqualTo(200);
        return mapper.readTree(response.body());
    }

    private HttpResponse<String> post(String path, String json) throws Exception {
        HttpRequest request = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + path))
                .timeout(Duration.ofSeconds(5))
                .header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(json))
                .build();
        return http.send(request, HttpResponse.BodyHandlers.ofString());
    }

    private HttpResponse<String> get(String path, String bearerToken) throws Exception {
        HttpRequest.Builder builder = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + path))
                .timeout(Duration.ofSeconds(5))
                .GET();
        if (bearerToken != null) {
            builder.header("Authorization", "Bearer " + bearerToken);
        }
        return http.send(builder.build(), HttpResponse.BodyHandlers.ofString());
    }

    private static boolean isType(JsonNode message, String type) {
        return type.equals(message.path("type").asText());
    }

    private static boolean inventoryContains(JsonNode message, String itemId) {
        for (JsonNode item : message.path("player").path("inventory")) {
            if (itemId.equals(item.asText())) {
                return true;
            }
        }
        return false;
    }

    private static void awaitCondition(String description, Duration timeout, BooleanSupplier condition)
            throws InterruptedException {
        long deadline = System.nanoTime() + timeout.toNanos();
        while (System.nanoTime() < deadline) {
            if (condition.getAsBoolean()) {
                return;
            }
            Thread.sleep(25L);
        }
        throw new AssertionError("Timed out waiting for: " + description);
    }

    /**
     * Minimal real WebSocket client. Every inbound JSON frame is put on a queue so tests
     * can skip unrelated broadcasts and wait for the exact event under assertion.
     */
    private static final class WsClient implements WebSocket.Listener {

        private final ObjectMapper mapper;
        private final BlockingQueue<JsonNode> inbox = new LinkedBlockingQueue<>();
        private final List<String> recentlySeen = Collections.synchronizedList(new ArrayList<>());
        private final StringBuilder textBuffer = new StringBuilder();
        private final CountDownLatch closed = new CountDownLatch(1);
        private volatile WebSocket socket;
        private volatile Throwable transportError;
        private volatile boolean closingIntentionally;

        private WsClient(ObjectMapper mapper) {
            this.mapper = mapper;
        }

        void connect(String url) {
            socket = httpClient().newWebSocketBuilder()
                    .connectTimeout(Duration.ofSeconds(5))
                    .buildAsync(URI.create(url), this)
                    .join();
        }

        void send(Map<String, ?> payload) throws Exception {
            socket.sendText(mapper.writeValueAsString(payload), true).get(3, TimeUnit.SECONDS);
        }

        JsonNode awaitType(String type, Duration timeout) {
            return await("type=" + type, message -> isType(message, type), timeout);
        }

        List<JsonNode> drain(Duration window) throws InterruptedException {
            List<JsonNode> drained = new ArrayList<>();
            long deadline = System.nanoTime() + window.toNanos();
            while (System.nanoTime() < deadline) {
                JsonNode message = inbox.poll(20, TimeUnit.MILLISECONDS);
                if (message != null) {
                    drained.add(message);
                }
            }
            return drained;
        }

        JsonNode await(String description, Predicate<JsonNode> predicate, Duration timeout) {
            long deadline = System.nanoTime() + timeout.toNanos();
            while (System.nanoTime() < deadline) {
                if (transportError != null) {
                    throw new AssertionError("WebSocket transport failed while waiting for " + description, transportError);
                }
                long remainingNanos = deadline - System.nanoTime();
                if (remainingNanos <= 0) {
                    break;
                }
                try {
                    JsonNode message = inbox.poll(Math.min(100, TimeUnit.NANOSECONDS.toMillis(remainingNanos)),
                            TimeUnit.MILLISECONDS);
                    if (message == null) {
                        continue;
                    }
                    remember(message);
                    if (predicate.test(message)) {
                        return message;
                    }
                } catch (InterruptedException exception) {
                    Thread.currentThread().interrupt();
                    throw new AssertionError("Interrupted while waiting for " + description, exception);
                }
            }
            throw new AssertionError("Timed out waiting for " + description + ". Recently seen: " + recentlySeen);
        }

        private void remember(JsonNode message) {
            recentlySeen.add(message.path("type").asText());
            while (recentlySeen.size() > 16) {
                recentlySeen.remove(0);
            }
        }

        void close() throws Exception {
            closingIntentionally = true;
            if (socket != null && !socket.isOutputClosed()) {
                try {
                    socket.sendClose(WebSocket.NORMAL_CLOSURE, "bye").get(2, TimeUnit.SECONDS);
                } catch (Exception ignored) {
                    // The assertion after close waits for the server-side close callback.
                }
            }
            closed.await(3, TimeUnit.SECONDS);
        }

        void closeQuietly() {
            closingIntentionally = true;
            try {
                if (socket != null && !socket.isOutputClosed()) {
                    socket.sendClose(WebSocket.NORMAL_CLOSURE, "test cleanup").get(1, TimeUnit.SECONDS);
                }
            } catch (Exception ignored) {
                if (socket != null) {
                    socket.abort();
                }
            }
        }

        @Override
        public void onOpen(WebSocket webSocket) {
            webSocket.request(1);
        }

        @Override
        public CompletionStage<?> onText(WebSocket webSocket, CharSequence data, boolean last) {
            textBuffer.append(data);
            if (last) {
                String text = textBuffer.toString();
                textBuffer.setLength(0);
                try {
                    inbox.add(mapper.readTree(text));
                } catch (Exception exception) {
                    transportError = exception;
                }
            }
            webSocket.request(1);
            return null;
        }

        @Override
        public CompletionStage<?> onClose(WebSocket webSocket, int statusCode, String reason) {
            closed.countDown();
            return null;
        }

        @Override
        public void onError(WebSocket webSocket, Throwable error) {
            if (!closingIntentionally) {
                transportError = error;
            }
            closed.countDown();
        }

        private static HttpClient httpClient() {
            return HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build();
        }
    }
}
