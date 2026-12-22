package com.tideharbor.fishing.repo;

import java.util.List;

import com.tideharbor.fishing.domain.Catalog;
import com.tideharbor.fishing.dto.EquipmentDto;
import com.tideharbor.fishing.dto.PlayerDto;

public record PlayerProfile(
        long id,
        String username,
        int coins,
        long playTimeSeconds,
        int totalCatches,
        int biggestWeightG,
        String rodId,
        String lineId,
        String baitId,
        List<String> inventory
) {
    public PlayerProfile {
        inventory = List.copyOf(inventory);
    }

    public PlayerDto toDto() {
        return new PlayerDto(
                id,
                username,
                coins,
                playTimeSeconds,
                totalCatches,
                biggestWeightG,
                new EquipmentDto(rodId, lineId, baitId),
                inventory,
                Catalog.loadout(rodId, lineId, baitId)
        );
    }

    public PlayerProfile withPlayTimeSeconds(long newTotal) {
        return new PlayerProfile(id, username, coins, newTotal, totalCatches, biggestWeightG,
                rodId, lineId, baitId, inventory);
    }
}

