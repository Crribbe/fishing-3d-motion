package com.tideharbor.fishing.desktop;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.Set;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * Finds a Chromium-based browser that can host the game in application mode.
 *
 * <p>Application mode ({@code --app=<url>}) opens a plain game window without
 * tabs, address bar or toolbars, which is what the Windows launcher needs. Edge
 * ships with Windows 10/11, so it is tried first; Chrome and the packaged
 * Playwright-style Chromium builds come next. The lookup only reads well-known
 * install locations and the registry, never the network.</p>
 */
final class DesktopBrowser {

    private static final Logger log = LoggerFactory.getLogger(DesktopBrowser.class);

    private static final String APP_PATH_KEY =
            "HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\";

    private final Path executable;

    private DesktopBrowser(Path executable) {
        this.executable = executable;
    }

    Path executable() {
        return executable;
    }

    String fileName() {
        return executable.getFileName().toString().toLowerCase(Locale.ROOT);
    }

    /**
     * Resolves the browser to use. {@code FISHING_BROWSER_PATH} wins, then the
     * configured {@code fishing.desktop.browser} value, then the auto lookup.
     */
    static Optional<DesktopBrowser> locate(String configuredName) {
        String override = System.getenv("FISHING_BROWSER_PATH");
        if (override != null && !override.isBlank()) {
            Path candidate = Path.of(override);
            if (Files.isRegularFile(candidate)) {
                return Optional.of(new DesktopBrowser(candidate));
            }
            log.warn("FISHING_BROWSER_PATH 指向的文件不存在：{}", override);
        }
        String wanted = configuredName == null ? "auto" : configuredName.trim().toLowerCase(Locale.ROOT);
        List<String> names = switch (wanted) {
            case "edge" -> List.of("msedge.exe");
            case "chrome" -> List.of("chrome.exe");
            case "auto", "", "default" -> List.of("msedge.exe", "chrome.exe");
            default -> List.of(wanted);
        };
        for (String name : names) {
            Optional<Path> found = findExecutable(name);
            if (found.isPresent()) {
                return Optional.of(new DesktopBrowser(found.get()));
            }
        }
        return Optional.empty();
    }

    private static Optional<Path> findExecutable(String fileName) {
        for (Path candidate : candidatePaths(fileName)) {
            if (Files.isRegularFile(candidate)) {
                return Optional.of(candidate);
            }
        }
        Optional<Path> registered = readAppPath(fileName);
        if (registered.isPresent()) {
            return registered;
        }
        return searchPathVariable(fileName);
    }

    private static Set<Path> candidatePaths(String fileName) {
        Set<Path> candidates = new LinkedHashSet<>();
        for (String envName : List.of("ProgramFiles(x86)", "ProgramFiles", "LOCALAPPDATA")) {
            String base = System.getenv(envName);
            if (base == null || base.isBlank()) {
                continue;
            }
            if (fileName.startsWith("msedge")) {
                candidates.add(Path.of(base, "Microsoft", "Edge", "Application", fileName));
            } else if (fileName.startsWith("chrome")) {
                candidates.add(Path.of(base, "Google", "Chrome", "Application", fileName));
            }
        }
        return candidates;
    }

    private static Optional<Path> readAppPath(String fileName) {
        if (!isWindows()) {
            return Optional.empty();
        }
        try {
            Process process = new ProcessBuilder("reg", "query", APP_PATH_KEY + fileName, "/ve")
                    .redirectErrorStream(true)
                    .start();
            String output = new String(process.getInputStream().readAllBytes());
            process.waitFor();
            for (String line : output.split("\\R")) {
                int marker = line.indexOf("REG_SZ");
                if (marker < 0) {
                    continue;
                }
                String value = line.substring(marker + "REG_SZ".length()).trim();
                // The default value is often quoted because the path contains spaces.
                value = value.replace("\"", "");
                if (!value.isBlank()) {
                    Path path = Path.of(value);
                    if (Files.isRegularFile(path)) {
                        return Optional.of(path);
                    }
                }
            }
        } catch (IOException exception) {
            log.debug("读取注册表 App Paths 失败：{}", exception.getMessage());
        } catch (InterruptedException exception) {
            Thread.currentThread().interrupt();
        }
        return Optional.empty();
    }

    private static Optional<Path> searchPathVariable(String fileName) {
        if (!isWindows()) {
            return Optional.empty();
        }
        try {
            Process process = new ProcessBuilder("where", fileName)
                    .redirectErrorStream(true)
                    .start();
            String output = new String(process.getInputStream().readAllBytes());
            process.waitFor();
            for (String line : output.split("\\R")) {
                String value = line.trim();
                if (value.isEmpty()) {
                    continue;
                }
                Path path = Path.of(value);
                if (Files.isRegularFile(path)) {
                    return Optional.of(path);
                }
            }
        } catch (IOException exception) {
            log.debug("where {} 失败：{}", fileName, exception.getMessage());
        } catch (InterruptedException exception) {
            Thread.currentThread().interrupt();
        }
        return Optional.empty();
    }

    /**
     * Builds the browser command line. {@code profileDir} isolates the game window
     * from the player's everyday browsing profile, so closing it never touches
     * their normal tabs, and two runs never fight over the same profile lock.
     */
    List<String> appModeCommand(String url, Path profileDir, int width, int height, boolean relaxedSandbox) {
        List<String> command = new ArrayList<>();
        command.add(executable.toString());
        if (relaxedSandbox) {
            // Managed machines hand processes started by an unsigned launcher a
            // restricted token; Chromium's sandbox then aborts the renderer. The page
            // is always the local game, served from 127.0.0.1 into its own profile.
            command.add("--no-sandbox");
            // Without --test-type Edge shows the "unsupported command-line flag"
            // infobar across the top of the game window.
            command.add("--test-type");
        }
        command.add("--app=" + url);
        command.add("--window-size=" + width + "," + height);
        command.add("--user-data-dir=" + profileDir.toAbsolutePath());
        command.add("--no-first-run");
        command.add("--no-default-browser-check");
        // Compatibility switch for machines whose graphics driver crashes the
        // renderer inside the game window (blank page): FISHING_BROWSER_SAFE_MODE=1.
        String safeMode = System.getenv("FISHING_BROWSER_SAFE_MODE");
        if (safeMode != null && !safeMode.isBlank() && Boolean.parseBoolean(safeMode)) {
            command.add("--disable-gpu");
            command.add("--disable-gpu-compositing");
        }
        // Extra switches for local diagnostics; empty in normal play.
        String extra = System.getenv("FISHING_BROWSER_ARGS");
        if (extra != null && !extra.isBlank()) {
            for (String argument : extra.trim().split("\\s+")) {
                command.add(argument);
            }
        }
        return command;
    }

    static boolean isWindows() {
        return System.getProperty("os.name", "").toLowerCase(Locale.ROOT).contains("win");
    }
}
