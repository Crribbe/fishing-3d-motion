package com.tideharbor.fishing.domain;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import com.tideharbor.fishing.config.FishingProperties;

/**
 * Static, server-owned game content. Clients receive a read-only copy for rendering;
 * they never submit any of these values as part of a reward decision.
 */
public final class Catalog {

    private static final List<ItemDef> ITEMS = List.of(
            new ItemDef("rod_bamboo", "青竹钓竿", EquipmentSlot.ROD, Rarity.COMMON, 0,
                    1.00, 0.00, 0.00, 0, 1.00, true,
                    "轻巧耐用的青竹竿。握紧它，第一尾鱼就在下一次咬钩。"),
            new ItemDef("rod_carbon", "碳纹路亚竿", EquipmentSlot.ROD, Rarity.RARE, 180,
                    1.22, 0.08, 0.00, 0, 1.00, false,
                    "收线更利落，竿身还带着一点招来好运的光泽。"),
            new ItemDef("rod_tide", "潮汐宗师竿", EquipmentSlot.ROD, Rarity.EPIC, 520,
                    1.45, 0.18, 0.00, 0, 1.00, false,
                    "据说听得到潮汐呼吸的钓手，才配得上它。收线力大幅提升。"),

            new ItemDef("line_hemp", "麻丝鱼线", EquipmentSlot.LINE, Rarity.COMMON, 0,
                    1.00, 0.00, 0.00, 0, 1.00, true,
                    "朴素却可靠的基础鱼线，陪你熟悉每一次提竿的节奏。"),
            new ItemDef("line_nylon", "荧光尼龙线", EquipmentSlot.LINE, Rarity.RARE, 140,
                    1.00, 0.00, 0.18, 250, 1.00, false,
                    "柔韧的荧光尼龙线，卸力更顺滑，也给你多一点提竿反应时间。"),
            new ItemDef("line_braid", "深海编织线", EquipmentSlot.LINE, Rarity.EPIC, 420,
                    1.00, 0.00, 0.34, 500, 1.00, false,
                    "多层编织，专为和大鱼拉锯而生。张力增长更慢，提竿窗口更宽。"),

            new ItemDef("bait_dough", "谷香面饵", EquipmentSlot.BAIT, Rarity.COMMON, 0,
                    1.00, 0.00, 0.00, 0, 1.00, true,
                    "渔港老配方，谷香自然。永久装备，不消耗。"),
            new ItemDef("bait_shrimp", "鲜虾秘饵", EquipmentSlot.BAIT, Rarity.RARE, 90,
                    1.00, 0.08, 0.00, 0, 1.18, false,
                    "鲜虾发酵的浓郁气味，让鱼群来得更快，也更容易遇见好鱼。"),
            new ItemDef("bait_starlight", "星辉诱饵", EquipmentSlot.BAIT, Rarity.EPIC, 280,
                    1.00, 0.20, 0.00, 0, 1.32, false,
                    "在夜色里泛起微光的秘饵，传说级的鱼也难以拒绝。")
    );

    private static final List<SpotDef> SPOTS = List.of(
            new SpotDef(
                    "dawn_pier",
                    "晨雾码头",
                    "DAWN PIER",
                    "晨光里的第一竿",
                    "木栈桥伸进平静的晨雾海面，适合熟悉抛竿与收线的节奏。",
                    "#ffc77d",
                    0,
                    0.00,
                    List.of(
                            new FishDef("crucian", "银鳞小鲫", Rarity.COMMON, 180, 900, 9, 0.55),
                            new FishDef("green_bass", "青尾鲈", Rarity.COMMON, 450, 1800, 15, 0.70),
                            new FishDef("orange_carp", "橙鳍鲤", Rarity.UNCOMMON, 900, 3200, 32, 0.82),
                            new FishDef("moon_eel", "月光鳗", Rarity.RARE, 1600, 5200, 82, 1.02),
                            new FishDef("amber_koi", "琥珀锦鲤", Rarity.EPIC, 4200, 9800, 185, 1.20),
                            new FishDef("star_koi", "星辉锦鲤", Rarity.LEGENDARY, 6800, 15800, 520, 1.38)
                    )
            ),
            new SpotDef(
                    "coral_bay",
                    "珊瑚浅湾",
                    "CORAL BAY",
                    "暖流里的彩色奇遇",
                    "浅海珊瑚在阳光下发亮，成群的礁鱼绕着钓位打转，稀有鱼更常现身。",
                    "#ff9e8c",
                    5,
                    0.16,
                    List.of(
                            new FishDef("clown_damsel", "小丑雀鲷", Rarity.COMMON, 150, 650, 13, 0.65),
                            new FishDef("blue_grouper", "蓝点石斑", Rarity.UNCOMMON, 700, 3400, 42, 0.88),
                            new FishDef("emerald_parrot", "翡翠鹦嘴鱼", Rarity.UNCOMMON, 900, 4500, 52, 0.92),
                            new FishDef("sunset_angel", "霞光神仙鱼", Rarity.RARE, 1600, 5600, 108, 1.07),
                            new FishDef("coral_giant", "珊瑚龙趸", Rarity.EPIC, 8500, 32000, 320, 1.28),
                            new FishDef("glass_seahorse", "琉璃海马", Rarity.LEGENDARY, 3000, 9000, 680, 1.40)
                    )
            ),
            new SpotDef(
                    "abyss_bay",
                    "深海鲸湾",
                    "ABYSS BAY",
                    "向更深处的微光下竿",
                    "远海的夜色与荧光洋流藏着真正的大家伙。鱼更重、更难收，也更值钱。",
                    "#83a7ff",
                    15,
                    0.34,
                    List.of(
                            new FishDef("lanternfish", "灯笼鱼", Rarity.COMMON, 220, 980, 16, 0.72),
                            new FishDef("silver_king", "银带皇鱼", Rarity.UNCOMMON, 1500, 5800, 64, 0.96),
                            new FishDef("ghost_cod", "幽灵鳕鱼", Rarity.RARE, 4500, 14000, 150, 1.12),
                            new FishDef("bluefin_tuna", "蓝鳍金枪鱼", Rarity.EPIC, 18000, 68000, 450, 1.29),
                            new FishDef("star_whale", "深海星鲸", Rarity.LEGENDARY, 82000, 168000, 1500, 1.48)
                    )
            )
    );

    private static final Map<String, ItemDef> ITEMS_BY_ID = new LinkedHashMap<>();
    private static final Map<String, SpotDef> SPOTS_BY_ID = new LinkedHashMap<>();
    private static final Map<String, FishDef> FISH_BY_ID = new LinkedHashMap<>();

    static {
        for (ItemDef item : ITEMS) {
            ITEMS_BY_ID.put(item.id(), item);
        }
        for (SpotDef spot : SPOTS) {
            SPOTS_BY_ID.put(spot.id(), spot);
            for (FishDef fish : spot.fish()) {
                FISH_BY_ID.put(fish.id(), fish);
            }
        }
    }

    private Catalog() {
    }

    public static List<ItemDef> items() {
        return ITEMS;
    }

    public static List<SpotDef> spots() {
        return SPOTS;
    }

    public static Optional<ItemDef> item(String id) {
        return Optional.ofNullable(ITEMS_BY_ID.get(id));
    }

    public static ItemDef requireItem(String id) {
        ItemDef item = ITEMS_BY_ID.get(id);
        if (item == null) {
            throw new IllegalArgumentException("Unknown item: " + id);
        }
        return item;
    }

    public static Optional<SpotDef> spot(String id) {
        return Optional.ofNullable(SPOTS_BY_ID.get(id));
    }

    public static SpotDef requireSpot(String id) {
        SpotDef spot = SPOTS_BY_ID.get(id);
        if (spot == null) {
            throw new IllegalArgumentException("Unknown spot: " + id);
        }
        return spot;
    }

    public static List<ItemDef> itemsFor(EquipmentSlot slot) {
        List<ItemDef> result = new ArrayList<>();
        for (ItemDef item : ITEMS) {
            if (item.slot() == slot) {
                result.add(item);
            }
        }
        return result;
    }

    public static LoadoutStats loadout(String rodId, String lineId, String baitId) {
        ItemDef rod = requireItem(rodId);
        ItemDef line = requireItem(lineId);
        ItemDef bait = requireItem(baitId);
        if (rod.slot() != EquipmentSlot.ROD || line.slot() != EquipmentSlot.LINE || bait.slot() != EquipmentSlot.BAIT) {
            throw new IllegalStateException("Equipment is stored in the wrong slot");
        }
        return LoadoutStats.of(rod, line, bait);
    }

    public static CatalogData data(FishingProperties properties) {
        List<RarityInfo> rarities = new ArrayList<>();
        for (Rarity rarity : Rarity.values()) {
            rarities.add(RarityInfo.from(rarity));
        }
        return new CatalogData(
                SPOTS,
                ITEMS,
                List.copyOf(rarities),
                properties.getStrikeWindowBaseMs(),
                properties.getCastMinPowerPermille(),
                properties.getCastRareBonusMax(),
                properties.getCastMinDistanceMeters(),
                properties.getCastMaxDistanceMeters()
        );
    }
}
