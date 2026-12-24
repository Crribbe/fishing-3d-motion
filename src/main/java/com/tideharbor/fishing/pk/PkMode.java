package com.tideharbor.fishing.pk;

import java.util.Locale;

/** Team size of a PK mode: 1v1 (two anglers) or 2v2 (four anglers). */
public enum PkMode {

    SOLO_1V1(1),
    DUO_2V2(2);

    private final int teamSize;

    PkMode(int teamSize) {
        this.teamSize = teamSize;
    }

    public int teamSize() {
        return teamSize;
    }

    public int players() {
        return teamSize * 2;
    }

    public static PkMode parse(String raw) {
        if (raw == null || raw.isBlank()) {
            throw new IllegalArgumentException("mode required");
        }
        String normalized = raw.trim().toUpperCase(Locale.ROOT).replace('-', '_');
        return switch (normalized) {
            case "1V1", "SOLO", "SOLO_1V1" -> SOLO_1V1;
            case "2V2", "DUO", "DUO_2V2" -> DUO_2V2;
            default -> throw new IllegalArgumentException("unsupported mode: " + raw);
        };
    }
}
