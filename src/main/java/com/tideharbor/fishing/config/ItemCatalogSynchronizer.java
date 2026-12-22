package com.tideharbor.fishing.config;

import java.util.List;

import com.tideharbor.fishing.domain.Catalog;
import com.tideharbor.fishing.domain.ItemDef;
import com.tideharbor.fishing.repo.GameRepository;
import jakarta.annotation.PostConstruct;
import org.flywaydb.core.Flyway;
import org.springframework.stereotype.Component;

/**
 * Mirrors the code-owned equipment catalog into MySQL. Injecting Flyway here guarantees
 * the items table exists before any row is upserted.
 */
@Component
public class ItemCatalogSynchronizer {

    private final GameRepository repository;
    private final Flyway flyway;

    public ItemCatalogSynchronizer(GameRepository repository, Flyway flyway) {
        this.repository = repository;
        this.flyway = flyway;
    }

    @PostConstruct
    public void sync() {
        // Accessing Flyway metadata ensures this bean is initialized after migration.
        flyway.info();
        List<ItemDef> items = Catalog.items();
        for (int i = 0; i < items.size(); i++) {
            repository.upsertItem(items.get(i), i);
        }
    }
}

