package com.tideharbor.fishing.pk;

import java.util.Map;

/**
 * Delivers a PK frame to one online player. Implemented by the game service with a
 * lock-free lookup so PK code can broadcast without taking the game-service monitor.
 */
public interface PkOutbound {

    void sendToPlayer(long playerId, Map<String, Object> payload);
}
