package com.tideharbor.fishing.dto;

public record ChatEntry(long id, long userId, String username, String text, long sentAtMs) {
}

