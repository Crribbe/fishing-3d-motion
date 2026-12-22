package com.tideharbor.fishing.desktop;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.TimeUnit;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.boot.web.context.WebServerApplicationContext;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.ApplicationListener;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.core.env.Environment;
import org.springframework.stereotype.Component;

/**
 * Desktop window mode.
 *
 * <p>When the launcher starts with {@code -Dfishing.desktop.enabled=true} the game
 * is shown in a chromeless browser window (Edge/Chrome application mode) instead
 * of a tab. The window is the application: closing it stops the embedded server,
 * so no hidden process keeps running after the player quits.</p>
 *
 * <p>If no Chromium browser is available the launcher falls back to the system
 * default browser and keeps serving until the process is closed manually.</p>
 */
@Component
@ConditionalOnProperty(name = "fishing.desktop.enabled", havingValue = "true")
public class DesktopWindowLauncher implements ApplicationListener<ApplicationReadyEvent> {

    private static final Logger log = LoggerFactory.getLogger(DesktopWindowLauncher.class);
    /** A window that dies this fast never really opened, so it is retried once. */
    private static final Duration FAST_FAILURE = Duration.ofSeconds(4);

    private final Environment environment;
    private final ConfigurableApplicationContext context;
    private final PageLoadTracker pageLoads;

    private Process windowProcess;
    private Path profileDirectory;
    private int serverPort = 8080;
    private boolean shuttingDown;
    /** Set when the broken window is replaced by the system browser: keep serving. */
    private volatile boolean replacedByFallback;

    public DesktopWindowLauncher(Environment environment, ConfigurableApplicationContext context,
                                 PageLoadTracker pageLoads) {
        this.environment = environment;
        this.context = context;
        this.pageLoads = pageLoads;
    }

    @Override
    public void onApplicationEvent(ApplicationReadyEvent event) {
        try {
            openWindow(event);
        } catch (RuntimeException exception) {
            log.error("桌面窗口启动失败。", exception);
            fallbackToDefaultBrowser("桌面窗口启动失败：" + exception.getMessage());
        }
    }

    private void openWindow(ApplicationReadyEvent event) {
        serverPort = resolvePort(event);
        String port = String.valueOf(serverPort);
        String url = environment.getProperty("fishing.desktop.url", "http://127.0.0.1:" + port + "/");
        int width = environment.getProperty("fishing.desktop.width", Integer.class, 1280);
        int height = environment.getProperty("fishing.desktop.height", Integer.class, 860);
        String configuredBrowser = environment.getProperty("fishing.desktop.browser", "auto");

        Optional<DesktopBrowser> browser = DesktopBrowser.locate(configuredBrowser);
        if (browser.isEmpty()) {
            log.warn("没有找到 Edge/Chrome，改用系统默认浏览器打开 {}。", url);
            fallbackToDefaultBrowser("没有找到可用的 Edge/Chrome。");
            return;
        }
        DesktopBrowser chromium = browser.get();
        profileDirectory = resolveProfileDirectory();
        List<String> command = chromium.appModeCommand(url, profileDirectory, width, height);
        log.info("以桌面窗口模式启动 {}（{}）", url, chromium.executable());

        Process process;
        try {
            ProcessBuilder builder = new ProcessBuilder(command);
            builder.directory(profileDirectory.toFile());
            Map<String, String> env = new LinkedHashMap<>(builder.environment());
            // Chromium is started by the game, not by an interactive shell.
            env.remove("ELECTRON_RUN_AS_NODE");
            // Give the browser a temp folder the installer can actually write to;
            // locked-down machines sometimes deny the inherited user temp directory,
            // which makes the renderer crash on startup.
            String temp = resolveTempDirectory().toString();
            env.put("TEMP", temp);
            env.put("TMP", temp);
            builder.environment().clear();
            builder.environment().putAll(env);
            builder.redirectErrorStream(true).redirectOutput(ProcessBuilder.Redirect.DISCARD);
            process = builder.start();
        } catch (IOException exception) {
            log.error("无法启动浏览器窗口。", exception);
            fallbackToDefaultBrowser("无法启动游戏窗口：" + exception.getMessage());
            return;
        }

        windowProcess = process;
        registerShutdownHook(process);
        monitor(process, url);
        verifyPageRendered(process);
        log.info("游戏窗口已打开。关闭窗口即退出 Tide Harbor。");
    }

    /**
     * A managed machine can hand the browser a restricted token, which crashes the
     * renderer and leaves a blank window. If the page was never requested, close the
     * broken window and open the game in the default browser instead.
     */
    private void verifyPageRendered(Process process) {
        long before = pageLoads.pageLoads();
        Thread check = new Thread(() -> {
            try {
                Thread.sleep(12_000);
            } catch (InterruptedException exception) {
                Thread.currentThread().interrupt();
                return;
            }
            if (shuttingDown || !process.isAlive()) {
                return;
            }
            if (pageLoads.pageLoads() > before) {
                return;
            }
            log.warn("游戏窗口没有加载任何页面，改用系统默认浏览器打开。");
            replacedByFallback = true;
            destroyQuietly(process);
            fallbackToDefaultBrowser("游戏窗口未能显示页面。");
        }, "tide-harbor-window-check");
        check.setDaemon(true);
        check.start();
    }

    private int resolvePort(ApplicationReadyEvent event) {
        if (event.getApplicationContext() instanceof WebServerApplicationContext webContext) {
            return webContext.getWebServer().getPort();
        }
        return environment.getProperty("server.port", Integer.class, 8080);
    }

    /**
     * When the window process exits the server stops too. Chromium may exit
     * immediately (crash, missing flag support, profile locked), so a very fast
     * exit with a non-zero code is retried once with a throwaway profile.
     */
    private void monitor(Process process, String url) {
        long startedAt = System.nanoTime();
        Thread watcher = new Thread(() -> {
            try {
                process.waitFor();
                int code = process.exitValue();
                long livedMillis = Duration.ofNanos(System.nanoTime() - startedAt).toMillis();
                log.info("游戏窗口进程退出，退出码 {}，存活 {} ms", code, livedMillis);
                if (replacedByFallback) {
                    log.info("已切换到系统浏览器，本地服务继续运行。");
                    return;
                }
                // Closing the window can report a non-zero code on Windows, so a
                // normal close is recognised by how long the window was alive.
                if (code != 0 && livedMillis < FAST_FAILURE.toMillis()) {
                    if (retryWithCleanProfile(url)) {
                        return;
                    }
                    fallbackToDefaultBrowser("游戏窗口意外关闭（退出码 " + code + "）。");
                    return;
                }
                requestShutdown("游戏窗口已关闭");
            } catch (InterruptedException exception) {
                Thread.currentThread().interrupt();
            }
        }, "tide-harbor-window-watch");
        watcher.setDaemon(true);
        watcher.start();
    }

    private boolean retryWithCleanProfile(String url) {
        try {
            DesktopBrowser browser = DesktopBrowser.locate(
                    environment.getProperty("fishing.desktop.browser", "auto")).orElse(null);
            if (browser == null) {
                return false;
            }
            Path temporaryProfile = Files.createTempDirectory("tide-harbor-window-");
            int width = environment.getProperty("fishing.desktop.width", Integer.class, 1280);
            int height = environment.getProperty("fishing.desktop.height", Integer.class, 860);
            Process retry = new ProcessBuilder(browser.appModeCommand(url, temporaryProfile, width, height))
                    .redirectErrorStream(true)
                    .redirectOutput(ProcessBuilder.Redirect.DISCARD)
                    .start();
            windowProcess = retry;
            log.info("已使用临时配置目录重新打开游戏窗口：{}", temporaryProfile);
            monitor(retry, url);
            return true;
        } catch (IOException exception) {
            log.error("重试打开游戏窗口失败。", exception);
            return false;
        }
    }

    private Path resolveProfileDirectory() {
        String configured = environment.getProperty("fishing.desktop.profile-dir", "");
        Path base;
        if (configured != null && !configured.isBlank()) {
            base = Path.of(configured);
        } else {
            String localAppData = System.getenv("LOCALAPPDATA");
            String home = System.getProperty("user.home", ".");
            base = Path.of(localAppData == null || localAppData.isBlank() ? home : localAppData, "TideHarbor", "window");
        }
        try {
            Files.createDirectories(base);
        } catch (IOException exception) {
            log.warn("无法创建浏览器配置目录 {}：{}", base, exception.getMessage());
        }
        return base;
    }

    private Path resolveTempDirectory() {
        try {
            Path temp = DesktopPaths.resolve().tempDirectory();
            Files.createDirectories(temp);
            return temp;
        } catch (IOException exception) {
            log.warn("无法准备浏览器临时目录：{}", exception.getMessage());
            return Path.of(System.getProperty("java.io.tmpdir", "."));
        }
    }

    private void registerShutdownHook(Process process) {
        Runtime.getRuntime().addShutdownHook(new Thread(() -> {
            shuttingDown = true;
            destroyQuietly(process);
        }, "tide-harbor-window-shutdown"));
    }

    private void requestShutdown(String reason) {
        if (shuttingDown) {
            return;
        }
        shuttingDown = true;
        log.info("{}，正在停止本地服务。", reason);
        new Thread(() -> {
            int code = org.springframework.boot.SpringApplication.exit(context, () -> 0);
            System.exit(code);
        }, "tide-harbor-shutdown").start();
    }

    private void destroyQuietly(Process process) {
        if (process == null || !process.isAlive()) {
            return;
        }
        process.descendants().forEach(ProcessHandle::destroy);
        process.destroy();
        try {
            if (!process.waitFor(5, TimeUnit.SECONDS)) {
                process.destroyForcibly();
            }
        } catch (InterruptedException exception) {
            Thread.currentThread().interrupt();
            process.destroyForcibly();
        }
    }

    private void fallbackToDefaultBrowser(String reason) {
        String url = environment.getProperty("fishing.desktop.url", "http://127.0.0.1:" + serverPort + "/");
        log.warn("{} 将使用系统默认浏览器打开 {}", reason, url);
        try {
            String os = System.getProperty("os.name", "").toLowerCase(Locale.ROOT);
            List<String> command;
            if (os.contains("win")) {
                command = List.of("rundll32", "url.dll,FileProtocolHandler", url);
            } else if (os.contains("mac")) {
                command = List.of("open", url);
            } else {
                command = List.of("xdg-open", url);
            }
            new ProcessBuilder(command)
                    .redirectErrorStream(true)
                    .redirectOutput(ProcessBuilder.Redirect.DISCARD)
                    .start();
        } catch (IOException exception) {
            log.error("无法打开默认浏览器，请手动访问 {}", url, exception);
        }
    }
}
