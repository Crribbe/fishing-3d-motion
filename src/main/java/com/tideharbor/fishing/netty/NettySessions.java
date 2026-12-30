package com.tideharbor.fishing.netty;

import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

import com.fasterxml.jackson.databind.ObjectMapper;

import io.netty.channel.Channel;
import io.netty.handler.codec.http.websocketx.TextWebSocketFrame;
import io.netty.util.AttributeKey;

/**
 * Registry of the live Netty channels used by the PK arena.
 *
 * <p>Delivery is intentionally best-effort: a player may be connected through the
 * legacy Spring WebSocket instead, in which case {@link #send(long, Map)} returns
 * {@code false} and the caller falls back to the old transport.</p>
 */
@Component
public class NettySessions {

    private static final Logger log = LoggerFactory.getLogger(NettySessions.class);

    /** Attribute key holding the authenticated player id on a channel. */
    public static final AttributeKey<Long> PLAYER_ID = AttributeKey.valueOf("tideharbor.playerId");

    private final Map<Long, Channel> channels = new ConcurrentHashMap<>();
    private final AtomicInteger connects = new AtomicInteger();
    private final AtomicInteger sentFrames = new AtomicInteger();
    private final ObjectMapper objectMapper;

    public NettySessions(ObjectMapper objectMapper) {
        this.objectMapper = objectMapper;
    }

    public void bind(long playerId, Channel channel) {
        Channel previous = channels.put(playerId, channel);
        if (previous != null && previous != channel) {
            previous.close();
        }
        channel.attr(PLAYER_ID).set(playerId);
        connects.incrementAndGet();
        log.info("Netty PK channel bound: player={} remote={}", playerId, channel.remoteAddress());
    }

    public void unbind(Channel channel) {
        Long playerId = channel.attr(PLAYER_ID).get();
        if (playerId != null) {
            channels.remove(playerId, channel);
            log.info("Netty PK channel closed: player={} remote={}", playerId, channel.remoteAddress());
        }
    }

    /** Returns true when the frame reached a live Netty channel. */
    public boolean send(long playerId, Map<String, Object> payload) {
        Channel channel = channels.get(playerId);
        if (channel == null || !channel.isActive()) {
            return false;
        }
        try {
            channel.writeAndFlush(new TextWebSocketFrame(objectMapper.writeValueAsString(payload)));
            sentFrames.incrementAndGet();
            return true;
        } catch (Exception error) {
            log.warn("Netty PK frame failed for player {}", playerId, error);
            return false;
        }
    }

    public int onlineCount() {
        int active = 0;
        for (Channel channel : channels.values()) {
            if (channel.isActive()) {
                active++;
            }
        }
        return active;
    }

    public int totalConnects() {
        return connects.get();
    }

    public int sentFrames() {
        return sentFrames.get();
    }
}
