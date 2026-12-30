package com.tideharbor.fishing.netty;

import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Optional;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.tideharbor.fishing.GameRuleException;
import com.tideharbor.fishing.pk.PkMode;
import com.tideharbor.fishing.pk.PkService;
import com.tideharbor.fishing.repo.GameRepository;
import com.tideharbor.fishing.service.AuthService;

import io.netty.channel.ChannelHandlerContext;
import io.netty.handler.codec.http.websocketx.TextWebSocketFrame;
import io.netty.channel.SimpleChannelInboundHandler;
import io.netty.handler.timeout.IdleStateEvent;

/**
 * Text/JSON frame handler for the Netty PK endpoint (one JSON object per line).
 *
 * <p>Frame types accepted from the browser:
 * {@code AUTH}, {@code PK_ROOM_CREATE}, {@code PK_ROOM_JOIN}, {@code PK_ROOM_START},
 * {@code PK_ROOM_LEAVE}, {@code PK_SNAPSHOT}, {@code PING}.</p>
 */
public class PkFrameHandler extends SimpleChannelInboundHandler<TextWebSocketFrame> {

    private static final Logger log = LoggerFactory.getLogger(PkFrameHandler.class);

    private final AuthService authService;
    private final PkService pkService;
    private final NettySessions sessions;
    private final GameRepository repository;
    private final ObjectMapper objectMapper;

    private long playerId;
    private String playerName;
    private boolean authenticated;

    public PkFrameHandler(AuthService authService, PkService pkService, NettySessions sessions,
                          GameRepository repository, ObjectMapper objectMapper) {
        this.authService = authService;
        this.pkService = pkService;
        this.sessions = sessions;
        this.repository = repository;
        this.objectMapper = objectMapper;
    }

    @Override
    protected void channelRead0(ChannelHandlerContext ctx, TextWebSocketFrame message) {
        JsonNode root;
        try {
            root = objectMapper.readTree(message.text());
        } catch (Exception error) {
            sendError(ctx, "BAD_FRAME", "消息格式不正确。");
            return;
        }
        String type = root.path("type").asText("");
        if (!authenticated) {
            if (!"AUTH".equals(type)) {
                sendError(ctx, "AUTH_REQUIRED", "请先完成握手认证。");
                return;
            }
            authenticate(ctx, root.path("token").asText(""));
            return;
        }
        try {
            switch (type) {
                case "PING" -> send(ctx, Map.of("type", "PONG", "ts", System.currentTimeMillis()));
                case "PK_ROOM_CREATE" -> {
                    PkMode mode;
                    try {
                        mode = PkMode.parse(root.path("mode").asText(""));
                    } catch (IllegalArgumentException invalid) {
                        sendError(ctx, "PK_MODE_INVALID", "请选择 1v1 或 2v2。");
                        return;
                    }
                    // PkService broadcasts the room state to every member (incl. the host).
                    pkService.createRoom(playerId, playerName, mode);
                }
                case "PK_ROOM_JOIN" ->
                        pkService.joinRoom(playerId, playerName, root.path("code").asText(""));
                case "PK_ROOM_START" -> pkService.startRoom(playerId);
                case "PK_ROOM_LEAVE" -> {
                    pkService.leaveRoom(playerId);
                    send(ctx, Map.of("type", "PK_ROOM_LEAVE_OK"));
                }
                case "PK_SNAPSHOT" -> {
                    Optional<Map<String, Object>> state = pkService.roomState(playerId);
                    state.ifPresentOrElse(payload -> send(ctx, payload),
                            () -> send(ctx, Map.of("type", "PK_ROOM_NONE")));
                }
                default -> sendError(ctx, "UNKNOWN_TYPE", "未知的指令：" + type);
            }
        } catch (GameRuleException rule) {
            sendError(ctx, rule.code(), rule.getMessage());
        } catch (Exception error) {
            log.warn("Netty PK frame failed: type={} player={}", type, playerId, error);
            sendError(ctx, "PK_FAILED", "PK 服务暂时不可用，请稍后再试。");
        }
    }

    private void authenticate(ChannelHandlerContext ctx, String token) {
        Optional<Long> user = authService.authenticate(token);
        if (user.isEmpty()) {
            sendError(ctx, "AUTH_FAILED", "登录已失效，请重新登录。");
            ctx.close();
            return;
        }
        playerId = user.get();
        playerName = repository.findUsername(playerId).orElse("渔夫" + playerId);
        authenticated = true;
        sessions.bind(playerId, ctx.channel());
        Map<String, Object> ack = new LinkedHashMap<>();
        ack.put("type", "AUTH_OK");
        ack.put("playerId", playerId);
        ack.put("name", playerName);
        send(ctx, ack);
        // A reconnecting client gets the room snapshot immediately.
        pkService.roomState(playerId).ifPresent(state -> send(ctx, state));
    }

    private void send(ChannelHandlerContext ctx, Map<String, Object> payload) {
        try {
            ctx.writeAndFlush(new TextWebSocketFrame(objectMapper.writeValueAsString(payload)));
        } catch (Exception error) {
            log.warn("Netty PK encode failed", error);
        }
    }

    private void sendError(ChannelHandlerContext ctx, String code, String message) {
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("type", "ERROR");
        payload.put("code", code);
        payload.put("message", message);
        send(ctx, payload);
    }

    @Override
    public void channelInactive(ChannelHandlerContext ctx) throws Exception {
        sessions.unbind(ctx.channel());
        // Keep the PK seat: PkService keeps the room for a short grace period and the
        // client re-authenticates on reconnect, receiving the room snapshot again.
        super.channelInactive(ctx);
    }

    @Override
    public void userEventTriggered(ChannelHandlerContext ctx, Object event) throws Exception {
        if (event instanceof IdleStateEvent) {
            log.info("Netty PK idle timeout: player={} remote={}", playerId, ctx.channel().remoteAddress());
            ctx.close();
            return;
        }
        super.userEventTriggered(ctx, event);
    }

    @Override
    public void exceptionCaught(ChannelHandlerContext ctx, Throwable cause) {
        log.warn("Netty PK channel error: player={}", playerId, cause);
        ctx.close();
    }
}
