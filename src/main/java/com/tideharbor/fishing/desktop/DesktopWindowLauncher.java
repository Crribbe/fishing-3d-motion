package com.tideharbor.fishing.desktop;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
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
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.boot.web.context.WebServerApplicationContext;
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
 * <p>Managed Windows machines can hand anything an unsigned launcher starts a
 * restricted token; Chromium's own sandbox then fails and the renderer crashes,
 * leaving a blank window. The launcher detects that (the page never requests its
 * script bundle), remembers it, and reopens the same window with
 * {@code --no-sandbox} — acceptable here because the window only ever loads the
 * local {@code 127.0.0.1} page in its own throw-away profile. Only if that also
 * fails does the game fall back to the system browser.</p>
 */
@Component
@ConditionalOnProperty(name = "fishing.desktop.enabled", havingValue = "true")
public class DesktopWindowLauncher implements ApplicationListener<ApplicationReadyEvent> {

    private static final Logger log = LoggerFactory.getLogger(DesktopWindowLauncher.class);
    /** A window that dies this fast never really opened, so it is retried once. */
    private static final Duration FAST_FAILURE = Duration.ofSeconds(4);
    /** How long a freshly opened window gets to request the game bundle. */
    private static final Duration RENDER_GRACE = Duration.ofSeconds(8);

    private final Environment environment;
    private final ConfigurableApplicationContext context;
    private final PageLoadTracker pageLoads;

    private Process windowProcess;
    private Path profileDirectory;
    private int serverPort = 8080;
    private boolean shuttingDown;
    /** Set when the broken window is replaced by the system browser: keep serving. */
    private volatile boolean replacedByFallback;
    /** Set while the crashed window is being replaced: the old process exit is expected. */
    private volatile boolean relaunching;
    /** Opt-out for the relaxed-sandbox retry (players who prefer a browser tab). */
    private final boolean strictSandbox;

    public DesktopWindowLauncher(Environment environment, ConfigurableApplicationContext context,
                                 PageLoadTracker pageLoads) {
        this.environment = environment;
        this.context = context;
        this.pageLoads = pageLoads;
        String strict = System.getenv("FISHING_WINDOW_STRICT_SANDBOX");
        this.strictSandbox = strict != null && !strict.isBlank() && Boolean.parseBoolean(strict);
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
        String url = environment.getProperty("fishing.desktop.url", "http://127.0.0.1:" + serverPort + "/");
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

        // A previous start may already know that this machine needs the relaxed
        // sandbox before Chromium can render inside the window.
        boolean relaxed = prefersRelaxedSandbox();
        if (relaxed) {
            log.info("该机器上次需要关闭 Chromium 沙箱才能显示窗口，直接使用该方式。");
        }
        log.info("以桌面窗口模式启动 {}（{}{}）", url, chromium.executable(), relaxed ? "，no-sandbox" : "");
        Process process = launch(chromium, url, width, height, relaxed);
        if (process == null) {
            fallbackToDefaultBrowser("无法启动游戏窗口。");
            return;
        }
        windowProcess = process;
        registerShutdownHook(process);
        monitor(process, url);
        log.info("游戏窗口已打开。关闭窗口即退出 Tide Harbor。");
        verifyRendered(process, chromium, url, width, height, relaxed);
    }

    private Process launch(DesktopBrowser browser, String url, int width, int height, boolean relaxed) {
        List<String> command = browser.appModeCommand(url, profileDirectory, width, height, relaxed);
        try {
            ProcessBuilder builder = new ProcessBuilder(command);
            builder.directory(profileDirectory.toFile());
            Map<String, String> env = new LinkedHashMap<>(builder.environment());
            // Chromium is started by the game, not by an interactive shell.
            env.remove("ELECTRON_RUN_AS_NODE");
            // Give the browser a temp folder the installer can write to; locked-down
            // machines sometimes deny the inherited user temp directory.
            String temp = resolveTempDirectory().toString();
            env.put("TEMP", temp);
            env.put("TMP", temp);
            builder.environment().clear();
            builder.environment().putAll(env);
            builder.redirectErrorStream(true).redirectOutput(ProcessBuilder.Redirect.DISCARD);
            return builder.start();
        } catch (IOException exception) {
            log.error("无法启动浏览器窗口。", exception);
            return null;
        }
    }

    /**
     * The window counts as rendered once the page asks for its script/style bundle;
     * a crashed renderer never gets that far. Otherwise the launcher reopens the
     * window with {@code --no-sandbox}, and finally hands over to the system browser.
     */
    private void verifyRendered(Process process, DesktopBrowser browser, String url,
                                int width, int height, boolean alreadyRelaxed) {
        long before = pageLoads.assetLoads();
        Thread check = new Thread(() -> {
            if (!awaitRender(before)) {
                if (shuttingDown || replacedByFallback) {
                    return;
                }
                if (!alreadyRelaxed && !strictSandbox) {
                    log.warn("游戏窗口没有渲染页面，正在关闭 Chromium 沙箱后重试。");
                    relaunching = true;
                    destroyQuietly(process);
                    Process retry = launch(browser, url, width, height, true);
                    if (retry != null) {
                        removeProfileLock();
                        windowProcess = retry;
                        monitor(retry, url);
                        long retryMark = pageLoads.assetLoads();
                        if (awaitRender(retryMark)) {
                            rememberRelaxedSandbox();
                            relaunching = false;
                            log.info("已使用 no-sandbox 窗口显示游戏。");
                            return;
                        }
                        destroyQuietly(retry);
                    }
                    relaunching = false;
                }
                log.warn("游戏窗口未能显示页面，改用系统默认浏览器打开。");
                replacedByFallback = true;
                fallbackToDefaultBrowser("游戏窗口未能显示页面。");
            }
        }, "tide-harbor-window-check");
        check.setDaemon(true);
        check.start();
    }

    /** Waits for the bundle request; returns true as soon as the page rendered. */
    private boolean awaitRender(long baseline) {
        long deadline = System.nanoTime() + RENDER_GRACE.toNanos();
        while (System.nanoTime() < deadline) {
            if (pageLoads.assetLoads() > baseline) {
                return true;
            }
            if (shuttingDown) {
                return false;
            }
            try {
                Thread.sleep(250);
            } catch (InterruptedException exception) {
                Thread.currentThread().interrupt();
                return false;
            }
        }
        return pageLoads.assetLoads() > baseline;
    }

    private void removeProfileLock() {
        // Chromium leaves a lock file behind when its previous instance was killed.
        try {
            Files.deleteIfExists(profileDirectory.resolve("lockfile"));
            Files.deleteIfExists(profileDirectory.resolve("SingletonLock"));
        } catch (IOException exception) {
            log.debug("清理浏览器配置锁失败：{}", exception.getMessage());
        }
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
                if (replacedByFallback || relaunching) {
                    log.info("正在切换游戏窗口，本地服务继续运行。");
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
            Process retry = new ProcessBuilder(
                    browser.appModeCommand(url, temporaryProfile, width, height, prefersRelaxedSandbox()))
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
            base = DesktopPaths.resolve().profileDirectory();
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

    private Path relaxedSandboxMarker() {
        return DesktopPaths.resolve().stateDirectory().resolve("use-no-sandbox");
    }

    private boolean prefersRelaxedSandbox() {
        return Files.exists(relaxedSandboxMarker());
    }

    private void rememberRelaxedSandbox() {
        try {
            Files.writeString(relaxedSandboxMarker(), "1", StandardCharsets.US_ASCII);
        } catch (IOException exception) {
            log.debug("记录窗口启动方式失败：{}", exception.getMessage());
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
        String url = environment.getProperty("fishing.desktop.url",
                "http://127.0.0.1:" + serverPort + "/");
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
