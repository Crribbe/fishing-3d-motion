package com.tideharbor.fishing.config;

import com.tideharbor.fishing.web.GameWebSocketHandler;
import org.springframework.context.annotation.Configuration;
import org.springframework.web.socket.config.annotation.EnableWebSocket;
import org.springframework.web.socket.config.annotation.WebSocketConfigurer;
import org.springframework.web.socket.config.annotation.WebSocketHandlerRegistry;

@Configuration
@EnableWebSocket
public class WebSocketConfig implements WebSocketConfigurer {

    private final GameWebSocketHandler handler;

    public WebSocketConfig(GameWebSocketHandler handler) {
        this.handler = handler;
    }

    @Override
    public void registerWebSocketHandlers(WebSocketHandlerRegistry registry) {
        // The browser and API share one origin in production. Patterns also allow the
        // documented Vite dev proxy / LAN play; authentication is a per-message token,
        // never a cross-site cookie.
        registry.addHandler(handler, "/ws").setAllowedOriginPatterns("*");
    }
}
