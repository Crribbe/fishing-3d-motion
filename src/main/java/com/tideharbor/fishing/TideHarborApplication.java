package com.tideharbor.fishing;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.boot.context.properties.ConfigurationPropertiesScan;

import com.tideharbor.fishing.desktop.DesktopPaths;
import com.tideharbor.fishing.desktop.SingleInstanceGuard;

@SpringBootApplication
@ConfigurationPropertiesScan
public class TideHarborApplication {

    public static void main(String[] args) {
        boolean desktopMode = isDesktopMode();
        SingleInstanceGuard instanceGuard = null;
        if (desktopMode) {
            prepareDesktopMode();
            Path lockFile = DesktopPaths.resolve().lockFile();
            Optional<SingleInstanceGuard> acquired = SingleInstanceGuard.acquire(lockFile);
            if (acquired.isEmpty()) {
                showMessage("潮汐渔港已经在运行", "游戏窗口已经打开，请切换到已有的窗口。");
                return;
            }
            instanceGuard = acquired.get();
        }
        try {
            SpringApplication.run(TideHarborApplication.class, args);
        } catch (Throwable failure) {
            if (desktopMode) {
                showDesktopStartupError(failure);
            } else {
                System.err.println("Tide Harbor failed to start: " + failure.getMessage());
            }
            if (instanceGuard != null) {
                instanceGuard.close();
            }
            throw failure;
        }
        if (!desktopMode && shouldOpenBrowser()) {
            openBrowser();
        }
    }

    /**
     * The Windows launcher starts with -Dfishing.desktop.enabled=true: the game is
     * shown in its own window, so the server must stay on loopback and the logs must
     * go to a file (a windowed launcher has no console to print to).
     */
    private static boolean isDesktopMode() {
        String override = System.getenv("FISHING_DESKTOP");
        if (override != null && !override.isBlank()) {
            return Boolean.parseBoolean(override);
        }
        return Boolean.parseBoolean(System.getProperty("fishing.desktop.enabled", "false"));
    }

    private static void prepareDesktopMode() {
        System.setProperty("server.address", "127.0.0.1");
        System.setProperty("fishing.desktop.enabled", "true");
        System.setProperty("fishing.open-browser", "false");
        DesktopPaths paths = DesktopPaths.resolve();
        // Tomcat normally creates its work directory under java.io.tmpdir, which may
        // be read-only on managed machines; an explicit basedir keeps startup working.
        System.setProperty("java.io.tmpdir", paths.tempDirectory().toString());
        System.setProperty("server.tomcat.basedir", paths.stateDirectory().resolve("tomcat").toString());
        // Pick a free loopback port unless the player pinned one, so a busy 8080
        // never stops the game from opening.
        String pinnedPort = System.getenv("FISHING_PORT");
        if (pinnedPort == null || pinnedPort.isBlank()) {
            System.setProperty("server.port", "0");
        }
        if (System.getProperty("logging.file.name") == null) {
            Path logFile = paths.logFile();
            try {
                Files.createDirectories(logFile.getParent());
                System.setProperty("logging.file.name", logFile.toString());
            } catch (IOException exception) {
                System.err.println("Cannot prepare log directory: " + exception.getMessage());
            }
        }
        System.setProperty("fishing.desktop.profile-dir", paths.profileDirectory().toString());
    }

    static Path desktopLogFile() {
        return DesktopPaths.resolve().logFile();
    }

    static Path desktopStateDirectory() {
        return DesktopPaths.resolve().stateDirectory();
    }

    /**
     * A windowed launcher shows nothing when Spring fails before the game window
     * exists (for example when MySQL is not running), so surface the reason in a
     * small native dialog together with the log path.
     */
    private static void showDesktopStartupError(Throwable failure) {
        if (!System.getProperty("os.name", "").toLowerCase(Locale.ROOT).contains("win")) {
            return;
        }
        String detail = describeFailure(failure);
        String logHint = System.getProperty("logging.file.name", desktopLogFile().toString());
        String message = "潮汐渔港没能启动。\n\n"
                + "常见原因：MySQL 8 服务没有运行，或 fishing_game 数据库不可用。\n\n"
                + "技术信息：" + detail + "\n日志文件：" + logHint;
        showMessage("潮汐渔港 - 启动失败", message);
        System.err.println(message);
    }

    /** Flattens the exception chain; Spring's top-level message alone rarely names the cause. */
    private static String describeFailure(Throwable failure) {
        StringBuilder text = new StringBuilder();
        Throwable current = failure;
        int depth = 0;
        while (current != null && depth < 6) {
            if (depth > 0) {
                text.append("\n  ← ");
            }
            text.append(current.getClass().getSimpleName()).append(": ")
                    .append(current.getMessage() == null ? "(无消息)" : current.getMessage());
            current = current.getCause() == current ? null : current.getCause();
            depth++;
        }
        return text.toString();
    }

    private static void showMessage(String title, String message) {
        if (!System.getProperty("os.name", "").toLowerCase(Locale.ROOT).contains("win")) {
            System.err.println(title + ": " + message);
            return;
        }
        String script = "Add-Type -AssemblyName System.Windows.Forms;"
                + "[System.Windows.Forms.MessageBox]::Show($env:TIDE_HARBOR_MESSAGE_TEXT,"
                + "$env:TIDE_HARBOR_MESSAGE_TITLE,'OK','Information')";
        try {
            ProcessBuilder builder = new ProcessBuilder(
                    "powershell", "-NoProfile", "-NonInteractive", "-Command", script);
            Map<String, String> environment = builder.environment();
            environment.put("TIDE_HARBOR_MESSAGE_TEXT", message);
            environment.put("TIDE_HARBOR_MESSAGE_TITLE", title);
            builder.redirectErrorStream(true)
                    .redirectOutput(ProcessBuilder.Redirect.DISCARD)
                    .start();
        } catch (IOException exception) {
            System.err.println(title + ": " + message);
        }
    }

    /**
     * The Windows app-image launcher sets -Dfishing.open-browser=true for browser
     * mode. The environment variable can override it (FISHING_OPEN_BROWSER=false)
     * for automated checks.
     */
    private static boolean shouldOpenBrowser() {
        String override = System.getenv("FISHING_OPEN_BROWSER");
        if (override != null) {
            return Boolean.parseBoolean(override);
        }
        return Boolean.parseBoolean(System.getProperty("fishing.open-browser", "false"));
    }

    private static void openBrowser() {
        String url = System.getProperty("fishing.browser-url", "http://localhost:8080");
        System.out.println("Tide Harbor is ready: " + url);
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
        } catch (Exception exception) {
            System.err.println("Could not open the browser automatically: " + exception.getMessage());
            System.err.println("Open " + url + " manually.");
        }
    }
}
