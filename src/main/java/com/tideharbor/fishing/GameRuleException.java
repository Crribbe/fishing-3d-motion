package com.tideharbor.fishing;

/**
 * A rule violation that is safe to show to the player. It carries a stable code for
 * the browser and a short Chinese explanation.
 */
public class GameRuleException extends RuntimeException {

    private final String code;

    public GameRuleException(String code, String message) {
        super(message);
        this.code = code;
    }

    public String code() {
        return code;
    }
}

