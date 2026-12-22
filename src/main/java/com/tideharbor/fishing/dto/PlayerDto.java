package com.tideharbor.fishing.dto;

import java.util.List;

import com.tideharbor.fishing.domain.LoadoutStats;

public record PlayerDto(
        long id,
        String username,
        int coins,
        long playTimeSeconds,
        int totalCatches,
        int biggestWeightG,
        EquipmentDto equipment,
        List<String> inventory,
        LoadoutStats loadout
) {
}

