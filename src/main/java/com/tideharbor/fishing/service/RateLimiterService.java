package com.tideharbor.fishing.service;

import java.time.Clock;
import java.util.ArrayDeque;
import java.util.Deque;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicLong;

import org.springframework.stereotype.Component;

/**
 * Small in-memory sliding-window limiter for auth endpoints. A single instance game
 * server is the target of this release, so an in-memory counter is sufficient.
 */
@Component
public class RateLimiterService {

    private final Clock clock;
    private final ConcurrentHashMap<String, Deque<Long>> windows = new ConcurrentHashMap<>();
    private final AtomicLong operations = new AtomicLong();

    public RateLimiterService(Clock clock) {
        this.clock = clock;
    }

    public boolean allow(String bucket, String key, int maxAttempts, long windowMs) {
        long now = clock.millis();
        cleanupOccasionally(now, windowMs);
        Deque<Long> timestamps = windows.computeIfAbsent(bucket + ":" + key, ignored -> new ArrayDeque<>());
        synchronized (timestamps) {
            while (!timestamps.isEmpty() && now - timestamps.peekFirst() >= windowMs) {
                timestamps.pollFirst();
            }
            if (timestamps.size() >= maxAttempts) {
                return false;
            }
            timestamps.addLast(now);
            return true;
        }
    }

    private void cleanupOccasionally(long now, long windowMs) {
        if ((operations.incrementAndGet() & 255) != 0) {
            return;
        }
        windows.entrySet().removeIf(entry -> {
            Deque<Long> values = entry.getValue();
            synchronized (values) {
                Long last = values.peekLast();
                return last == null || now - last >= windowMs;
            }
        });
    }
}

