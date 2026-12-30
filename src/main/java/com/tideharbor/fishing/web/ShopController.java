package com.tideharbor.fishing.web;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import org.springframework.http.HttpHeaders;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RestController;

import com.tideharbor.fishing.admin.AdminService;
import com.tideharbor.fishing.shop.ShopService;

/** Sandbox shop: SKU list, order creation, simulated payment and cancellation. */
@RestController
public class ShopController {

    public record CreateOrderRequest(String skuId, String idempotencyKey) {
    }

    private final ShopService shopService;
    private final AdminService adminService;

    public ShopController(ShopService shopService, AdminService adminService) {
        this.shopService = shopService;
        this.adminService = adminService;
    }

    @GetMapping("/api/shop/skus")
    public List<ShopService.Sku> skus() {
        return shopService.listSkus();
    }

    @GetMapping("/api/orders")
    public List<ShopService.OrderView> myOrders(
            @RequestHeader(value = HttpHeaders.AUTHORIZATION, required = false) String authorization) {
        long userId = adminService.requireUser(authorization);
        return shopService.listOrders(userId);
    }

    @PostMapping("/api/orders")
    public ShopService.OrderView create(
            @RequestHeader(value = HttpHeaders.AUTHORIZATION, required = false) String authorization,
            @RequestBody CreateOrderRequest request) {
        long userId = adminService.requireUser(authorization);
        return shopService.createOrder(userId, request.skuId(), request.idempotencyKey());
    }

    @PostMapping("/api/orders/{id}/pay")
    public Map<String, Object> pay(
            @RequestHeader(value = HttpHeaders.AUTHORIZATION, required = false) String authorization,
            @PathVariable long id) {
        long userId = adminService.requireUser(authorization);
        ShopService.OrderView order = shopService.pay(userId, id);
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("order", order);
        payload.put("events", shopService.events(id));
        return payload;
    }

    @PostMapping("/api/orders/{id}/cancel")
    public ShopService.OrderView cancel(
            @RequestHeader(value = HttpHeaders.AUTHORIZATION, required = false) String authorization,
            @PathVariable long id) {
        long userId = adminService.requireUser(authorization);
        return shopService.cancel(userId, id);
    }
}
