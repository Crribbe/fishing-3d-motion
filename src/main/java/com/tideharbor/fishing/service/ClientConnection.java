package com.tideharbor.fishing.service;

import java.io.IOException;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.web.socket.CloseStatus;
import org.springframework.web.socket.TextMessage;
import org.springframework.web.socket.WebSocketSession;

/**
 * Serializes writes for one WebSocket session. Sends never throw into game logic:
 * a disappeared browser must not interrupt another player's catch settlement.
 */
final class ClientConnection {

    private static final Logger log = LoggerFactory.getLogger(ClientConnection.class);

    private final WebSocketSession session;
    private final ObjectMapper mapper;
    private final Object sendMonitor = new Object();
    private volatile boolean open = true;

    ClientConnection(WebSocketSession session, ObjectMapper mapper) {
        this.session = session;
        this.mapper = mapper;
    }

    String id() {
        return session.getId();
    }

    void send(Object payload) {
        final String json;
        try {
            json = mapper.writeValueAsString(payload);
        } catch (JsonProcessingException exception) {
            log.error("Could not serialize outbound message type={}",
                    payload instanceof java.util.Map<?, ?> map ? map.get("type") : "?", exception);
            return;
        }
        synchronized (sendMonitor) {
            if (!open || !session.isOpen()) {
                return;
            }
            try {
                session.sendMessage(new TextMessage(json));
            } catch (IOException | IllegalStateException exception) {
                open = false;
                log.debug("Could not send to WebSocket session {}: {}", id(), exception.getMessage());
            }
        }
    }

    void close(CloseStatus status) {
        open = false;
        synchronized (sendMonitor) {
            try {
                if (session.isOpen()) {
                    session.close(status);
                }
            } catch (IOException | IllegalStateException exception) {
                log.debug("Could not close WebSocket session {}: {}", id(), exception.getMessage());
            }
        }
    }
}

