package com.tideharbor.fishing.desktop;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Locale;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * Resolves writable folders for logs, scratch files and the instance lock.
 *
 * <p>The install folder may live in Program Files (read-only), while some
 * managed Windows machines deny writes to the user temp directory. Both are
 * therefore probed: {@code %LOCALAPPDATA%\TideHarbor} first, then a {@code state}
 * folder next to the executable, then the system temp directory.</p>
 */
public final class DesktopPaths {

    private static final Logger log = LoggerFactory.getLogger(DesktopPaths.class);

    private final Path stateDirectory;
    private final Path tempDirectory;

    private DesktopPaths(Path stateDirectory, Path tempDirectory) {
        this.stateDirectory = stateDirectory;
        this.tempDirectory = tempDirectory;
    }

    public static DesktopPaths resolve() {
        for (Path candidate : stateCandidates()) {
            if (isWritableDirectory(candidate)) {
                Path temp = candidate.resolve("temp");
                if (isWritableDirectory(temp)) {
                    return new DesktopPaths(candidate, temp);
                }
            }
        }
        Path fallbackTemp = Path.of(System.getProperty("java.io.tmpdir", "."));
        Path fallbackState = applicationDirectory();
        log.warn("没有找到可写的数据目录，日志与临时文件将使用 {}", fallbackTemp);
        return new DesktopPaths(fallbackState, fallbackTemp);
    }

    private static java.util.List<Path> stateCandidates() {
        java.util.List<Path> candidates = new java.util.ArrayList<>();
        String localAppData = System.getenv("LOCALAPPDATA");
        if (localAppData != null && !localAppData.isBlank()) {
            candidates.add(Path.of(localAppData, "TideHarbor"));
        }
        String home = System.getProperty("user.home");
        if (home != null && !home.isBlank()) {
            candidates.add(Path.of(home, ".tide-harbor"));
        }
        candidates.add(applicationDirectory().resolve("state"));
        return candidates;
    }

    /** Folder that contains TideHarbor.exe (jpackage) or the working directory in dev runs. */
    public static Path applicationDirectory() {
        String appPath = System.getProperty("jpackage.app-path");
        if (appPath != null && !appPath.isBlank()) {
            Path parent = Path.of(appPath).toAbsolutePath().getParent();
            if (parent != null) {
                return parent;
            }
        }
        return Path.of(System.getProperty("user.dir", ".")).toAbsolutePath();
    }

    private static boolean isWritableDirectory(Path directory) {
        try {
            Files.createDirectories(directory);
            Path probe = Files.createTempFile(directory, "write-check", ".tmp");
            Files.deleteIfExists(probe);
            return true;
        } catch (IOException | RuntimeException exception) {
            log.debug("目录不可写 {}：{}", directory, exception.getMessage());
            return false;
        }
    }

    public Path stateDirectory() {
        return stateDirectory;
    }

    public Path tempDirectory() {
        return tempDirectory;
    }

    public Path logFile() {
        return stateDirectory.resolve("logs").resolve("tide-harbor.log");
    }

    public Path lockFile() {
        return stateDirectory.resolve("instance.lock");
    }

    public Path profileDirectory() {
        return stateDirectory.resolve("window");
    }

    public static boolean isWindows() {
        return System.getProperty("os.name", "").toLowerCase(Locale.ROOT).contains("win");
    }
}
