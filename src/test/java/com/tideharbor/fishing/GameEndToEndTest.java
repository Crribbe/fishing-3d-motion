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
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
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
 * Starts the real Spring Boot server on a random port, registers two accounts over HTTP
 * and drives two real WebSocket clients through the complete multiplayer loop against
 * the real MySQL 8 test database (no mocks in the path).
 */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@ActiveProfiles("test")
@DirtiesContext(classMode = DirtiesContext.ClassMode.AFTER_CLASS)
class GameEndToEndTest {

    private static final Duration SHORT = Duration.ofSeconds(3);
    private static final Duration MEDIUM = Duration.ofSeconds(5);
    private static final String ALICE = "Alice_42";
    private static final String BOB = "Bob_42";
    private static final String PASSWORD = "OceanWaves!2026";

    @LocalServerPort
    private int port;

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private ObjectMapper mapper;

    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build();

    @BeforeEach
    void cleanGameData() {
        jdbc.update("DELETE FROM catches");
        jdbc.update("DELETE FROM play_sessions");
        jdbc.update("DELETE FROM auth_sessions");
        jdbc.update("DELETE FROM user_equipment");
        jdbc.update("DELETE FROM user_items");
        jdbc.update("DELETE FROM users");
    }

    @Test
    void twoPlayersCanRegisterChatFishBuyEquipAndPersistEverything() throws Exception {
        // --- REST auth and its meaningful failure responses -----------------------
        HttpResponse<String> health = get("/api/health");
        assertThat(health.statusCode()).isEqualTo(200);
        assertThat(mapper.readTree(health.body()).path("database").asText()).isEqualTo("up");

        HttpResponse<String> shortPassword = post("/api/auth/register",
                "{\"username\":\"TooShort\",\"password\":\"tiny\"}");
        assertThat(shortPassword.statusCode()).isEqualTo(400);
        assertThat(mapper.readTree(shortPassword.body()).path("error").asText()).isEqualTo("INVALID_PASSWORD");

        String aliceToken = register(ALICE);
        String bobToken = register(BOB);
        assertThat(aliceToken).isNotEqualTo(bobToken).hasSizeGreaterThanOrEqualTo(40);

        HttpResponse<String> duplicate = post("/api/auth/register",
                "{\"username\":\"" + ALICE + "\",\"password\":\"" + PASSWORD + "\"}");
        assertThat(duplicate.statusCode()).isEqualTo(409);
        assertThat(mapper.readTree(duplicate.body()).path("error").asText()).isEqualTo("USERNAME_TAKEN");

        HttpResponse<String> wrongPassword = post("/api/auth/login",
                "{\"username\":\"" + ALICE + "\",\"password\":\"NotThePassword!1\"}");
        assertThat(wrongPassword.statusCode()).isEqualTo(401);
        assertThat(mapper.readTree(wrongPassword.body()).path("error").asText()).isEqualTo("INVALID_CREDENTIALS");

        // --- Two browsers connect and authenticate over WebSocket ------------------
        WsClient alice = new WsClient(mapper);
        WsClient bob = new WsClient(mapper);
        try {
            alice.connect("ws://127.0.0.1:" + port + "/ws");
            alice.awaitType("HELLO", SHORT);
            alice.send(Map.of("type", "AUTH", "token", aliceToken));
            JsonNode aliceAuth = alice.awaitType("AUTH_OK", SHORT);
            assertThat(aliceAuth.path("player").path("username").asText()).isEqualTo(ALICE);
            assertThat(aliceAuth.path("player").path("coins").asInt()).isEqualTo(500);
            assertThat(aliceAuth.path("catalog").path("spots")).hasSize(3);
            assertThat(aliceAuth.path("catalog").path("items")).hasSize(9);
            assertThat(aliceAuth.path("catalog").path("rarities")).hasSize(5);
            assertThat(aliceAuth.path("rooms")).hasSize(3);
            assertThat(aliceAuth.path("onlineCount").asInt()).isEqualTo(1);

            bob.connect("ws://127.0.0.1:" + port + "/ws");
            bob.awaitType("HELLO", SHORT);
            bob.send(Map.of("type", "AUTH", "token", bobToken));
            JsonNode bobAuth = bob.awaitType("AUTH_OK", SHORT);
            assertThat(bobAuth.path("player").path("username").asText()).isEqualTo(BOB);
            assertThat(bobAuth.path("onlineCount").asInt()).isEqualTo(2);
            alice.await("lobby showing two online players", message ->
                    isType(message, "LOBBY") && message.path("onlineCount").asInt() == 2, SHORT);

            // --- A locked spot is rejected by the server, not just hidden in the UI --
            bob.send(Map.of("type", "JOIN_ROOM", "roomId", "coral_bay"));
            JsonNode lockedError = bob.awaitType("ERROR", SHORT);
            assertThat(lockedError.path("code").asText()).isEqualTo("SPOT_LOCKED");
            assertThat(lockedError.path("message").asText()).contains("5");

            // --- Enter the same room and observe each other -----------------------
            alice.send(Map.of("type", "JOIN_ROOM", "roomId", "dawn_pier"));
            alice.await("Alice alone in Dawn Pier", message ->
                    isType(message, "ROOM_STATE") && message.path("players").size() == 1
                            && ALICE.equals(message.path("players").get(0).path("username").asText()), SHORT);
            bob.send(Map.of("type", "JOIN_ROOM", "roomId", "dawn_pier"));
            JsonNode roomForBob = bob.await("Bob sees both players", message ->
                    isType(message, "ROOM_STATE") && message.path("players").size() == 2, SHORT);
            JsonNode roomForAlice = alice.await("Alice sees Bob enter", message ->
                    isType(message, "ROOM_STATE") && message.path("players").size() == 2, SHORT);
            assertThat(roomForBob.path("roomId").asText()).isEqualTo("dawn_pier");
            assertThat(roomForBob.path("capacity").asInt()).isEqualTo(12);
            assertThat(playerNames(roomForBob)).containsExactlyInAnyOrder(ALICE, BOB);
            assertThat(playerNames(roomForAlice)).containsExactlyInAnyOrder(ALICE, BOB);

            // --- Chat is delivered live to the other player and filtered ----------
            String greeting = "大家好，一起把鱼潮拉满！";
            alice.send(Map.of("type", "CHAT", "text", greeting));
            JsonNode receivedChat = bob.await("Bob receives Alice's chat", message ->
                    isType(message, "CHAT") && greeting.equals(message.path("text").asText()), SHORT);
            assertThat(receivedChat.path("username").asText()).isEqualTo(ALICE);
            assertThat(receivedChat.path("userId").asLong()).isPositive();

            alice.send(Map.of("type", "CHAT", "text", "fuck 这竿有大家伙！"));
            JsonNode filtered = bob.await("filtered chat message", message ->
                    isType(message, "CHAT") && message.path("text").asText().contains("这竿有大家伙"), SHORT);
            assertThat(filtered.path("text").asText()).contains("***").doesNotContainIgnoringCase("fuck");

            // --- Casting is visible to the room; bite and strike are server-timed --
            alice.send(Map.of("type", "CAST"));
            JsonNode castState = alice.await("Alice is casting", message ->
                    isType(message, "STATE") && "CASTING".equals(message.path("phase").asText()), SHORT);
            assertThat(castState.path("castEndsAtMs").asLong()).isPositive();
            bob.await("Bob sees Alice casting", message ->
                    isType(message, "ROOM_STATE") && phaseOf(message, ALICE).equals("casting"), SHORT);

            JsonNode bite = alice.await("Alice's bobber is bitten", message ->
                    isType(message, "STATE") && "BITE".equals(message.path("phase").asText()), MEDIUM);
            assertThat(bite.path("biteDeadlineAtMs").asLong()).isGreaterThan(System.currentTimeMillis());

            alice.send(Map.of("type", "STRIKE"));
            JsonNode fightStart = alice.awaitType("FIGHT_START", SHORT);
            JsonNode fish = fightStart.path("fish");
            assertThat(fish.path("name").asText()).isNotBlank();
            assertThat(fish.path("fishId").asText()).isNotBlank();
            assertThat(fish.path("weightGrams").asInt()).isPositive();
            assertThat(fish.path("valueCoins").asInt()).isPositive();
            assertThat(fightStart.path("progress").asDouble()).isZero();
            bob.await("Bob sees Alice fighting", message ->
                    isType(message, "ROOM_STATE") && phaseOf(message, ALICE).equals("fighting"), SHORT);

            alice.send(Map.of("type", "REEL_START"));
            alice.await("fight progress updates", message ->
                    isType(message, "FIGHT_TICK") && message.path("progress").asDouble() > 0.0, SHORT);
            JsonNode caught = alice.awaitType("CAUGHT", MEDIUM);
            assertThat(caught.path("personalBest").asBoolean()).isTrue();
            assertThat(caught.path("tideTriggered").asBoolean()).isTrue();
            assertThat(caught.path("fish").path("fishId").asText()).isEqualTo(fish.path("fishId").asText());
            int valueCoins = caught.path("fish").path("valueCoins").asInt();
            assertThat(valueCoins).isEqualTo(fish.path("valueCoins").asInt());
            assertThat(caught.path("coins").asInt()).isEqualTo(500 + valueCoins);
            assertThat(caught.path("player").path("totalCatches").asInt()).isEqualTo(1);
            assertThat(caught.path("player").path("biggestWeightG").asInt())
                    .isEqualTo(fish.path("weightGrams").asInt());
            assertThat(caught.path("readyAtMs").asLong()).isPositive();

            JsonNode bobSeesCatch = bob.await("Bob sees the catch in the shared feed and tide", message ->
                    isType(message, "ROOM_STATE") && message.path("feed").size() == 1
                            && message.path("feed").get(0).path("username").asText().equals(ALICE), SHORT);
            JsonNode feedEntry = bobSeesCatch.path("feed").get(0);
            assertThat(feedEntry.path("fishId").asText()).isEqualTo(fish.path("fishId").asText());
            assertThat(feedEntry.path("weightGrams").asInt()).isEqualTo(fish.path("weightGrams").asInt());
            assertThat(feedEntry.path("valueCoins").asInt()).isEqualTo(valueCoins);
            assertThat(bobSeesCatch.path("tide").path("active").asBoolean()).isTrue();
            assertThat(bobSeesCatch.path("tide").path("energy").asInt()).isZero();
            assertThat(bobSeesCatch.path("tide").path("endsAtMs").asLong()).isGreaterThan(System.currentTimeMillis());
            assertThat(bobSeesCatch.path("messages")).hasSize(2);
            assertThat(phaseOf(bobSeesCatch, ALICE)).isEqualTo("idle");

            alice.await("leaderboard includes Alice's catch", message ->
                    isType(message, "LOBBY") && message.path("leaderboard").path("catches").size() == 1
                            && message.path("leaderboard").path("catches").get(0).path("username").asText().equals(ALICE),
                    SHORT);

            // --- Persisted catch and player totals ---------------------------------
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
            assertThat(((Number) catchRow.get("value_coins")).intValue()).isEqualTo(valueCoins);

            // --- Shop purchase and equip through the same live connection ----------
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
            assertThat(jdbc.queryForObject(
                    "SELECT rod_item_id FROM user_equipment WHERE user_id = ?", String.class,
                    ((Number) aliceRow.get("id")).longValue())).isEqualTo("rod_carbon");
            assertThat(jdbc.queryForObject(
                    "SELECT coins FROM users WHERE username = ?", Integer.class, ALICE)).isEqualTo(coinsBeforeBuy - 180);

            // --- Play time checkpoints arrive, then disconnect finalizes the session
            JsonNode timeUpdate = alice.await("live play-time checkpoint", message ->
                    isType(message, "PLAY_TIME") && message.path("playTimeSeconds").asLong() >= 1, MEDIUM);
            long reportedPlayTime = timeUpdate.path("playTimeSeconds").asLong();
            assertThat(reportedPlayTime).isGreaterThanOrEqualTo(1);

            bob.close();
            alice.await("Alice sees Bob leave the room", message ->
                    isType(message, "ROOM_STATE") && message.path("players").size() == 1
                            && ALICE.equals(message.path("players").get(0).path("username").asText()), SHORT);
            alice.await("online count drops after Bob leaves", message ->
                    isType(message, "LOBBY") && message.path("onlineCount").asInt() == 1, SHORT);
            awaitCondition("Bob's play session finalized", Duration.ofSeconds(3), () ->
                    jdbc.queryForObject("""
                            SELECT COUNT(*) FROM play_sessions ps JOIN users u ON u.id = ps.user_id
                            WHERE u.username = ? AND ps.ended_at_ms IS NOT NULL
                            """, Integer.class, BOB) == 1);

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

            // --- Logging in again returns the persisted wallet, gear, record and time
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

    private HttpResponse<String> post(String path, String json) throws Exception {
        HttpRequest request = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + path))
                .timeout(Duration.ofSeconds(5))
                .header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(json))
                .build();
        return http.send(request, HttpResponse.BodyHandlers.ofString());
    }

    private HttpResponse<String> get(String path) throws Exception {
        HttpRequest request = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + path))
                .timeout(Duration.ofSeconds(5))
                .GET()
                .build();
        return http.send(request, HttpResponse.BodyHandlers.ofString());
    }

    private static boolean isType(JsonNode message, String type) {
        return type.equals(message.path("type").asText());
    }

    private static List<String> playerNames(JsonNode room) {
        List<String> names = new ArrayList<>();
        for (JsonNode player : room.path("players")) {
            names.add(player.path("username").asText());
        }
        return names;
    }

    private static String phaseOf(JsonNode room, String username) {
        for (JsonNode player : room.path("players")) {
            if (username.equals(player.path("username").asText())) {
                return player.path("phase").asText();
            }
        }
        return "";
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
            while (recentlySeen.size() > 12) {
                recentlySeen.remove(0);
            }
        }

        void close() throws Exception {
            closingIntentionally = true;
            if (socket != null && !socket.isOutputClosed()) {
                try {
                    socket.sendClose(WebSocket.NORMAL_CLOSURE, "bye").get(2, TimeUnit.SECONDS);
                } catch (Exception ignored) {
                    // The assertion below waits for the server-side close callback.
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
