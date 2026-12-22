package com.tideharbor.fishing.repo;

public record AuthUser(long id, String username, String passwordHash) {
}

