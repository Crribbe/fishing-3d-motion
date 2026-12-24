package com.tideharbor.fishing.service;

import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;

import com.tideharbor.fishing.config.FishingProperties;
import com.tideharbor.fishing.pk.PkService;
import jakarta.annotation.PostConstruct;
import jakarta.annotation.PreDestroy;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

/**
 * One scheduled loop advances every cast, bite deadline and reel fight on the server.
 * Game logic itself is single-threaded inside GameService's monitor.
 */
@Component
public class GameLoop {

    private static final Logger log = LoggerFactory.getLogger(GameLoop.class);

    private final GameService gameService;
    private final PkService pkService;
    private final FishingProperties properties;
    private ScheduledExecutorService scheduler;

    public GameLoop(GameService gameService, PkService pkService, FishingProperties properties) {
        this.gameService = gameService;
        this.pkService = pkService;
        this.properties = properties;
    }

    @PostConstruct
    public void start() {
        long tickMs = Math.max(5L, properties.getTickMs());
        scheduler = Executors.newSingleThreadScheduledExecutor(runnable -> {
            Thread thread = new Thread(runnable, "tide-harbor-game-loop");
            thread.setDaemon(true);
            return thread;
        });
        scheduler.scheduleAtFixedRate(this::safeTick, tickMs, tickMs, TimeUnit.MILLISECONDS);
        log.info("Game loop started, tick={}ms", tickMs);
    }

    private void safeTick() {
        try {
            gameService.tick();
        } catch (RuntimeException exception) {
            log.error("Unhandled failure in game loop", exception);
        }
        try {
            pkService.tick(System.currentTimeMillis());
        } catch (RuntimeException exception) {
            log.error("Unhandled failure in PK loop", exception);
        }
    }

    @PreDestroy
    public void stop() {
        if (scheduler != null) {
            scheduler.shutdownNow();
        }
    }
}
