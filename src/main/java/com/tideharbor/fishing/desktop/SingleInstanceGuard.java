package com.tideharbor.fishing.desktop;

import java.io.IOException;
import java.nio.channels.FileChannel;
import java.nio.channels.FileLock;
import java.nio.channels.OverlappingFileLockException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * Keeps a single game instance per user.
 *
 * <p>Two windows would fight over the same browser profile and the second server
 * would be left without a visible window, so the launcher holds an exclusive
 * lock for its whole lifetime. The lock is released automatically when the JVM
 * exits, including crashes.</p>
 */
public final class SingleInstanceGuard implements AutoCloseable {

    private static final Logger log = LoggerFactory.getLogger(SingleInstanceGuard.class);

    private final FileChannel channel;
    private final FileLock lock;

    private SingleInstanceGuard(FileChannel channel, FileLock lock) {
        this.channel = channel;
        this.lock = lock;
    }

    /** Returns the guard, or empty when another instance already holds it. */
    public static java.util.Optional<SingleInstanceGuard> acquire(Path lockFile) {
        try {
            Files.createDirectories(lockFile.getParent());
            FileChannel channel = FileChannel.open(lockFile,
                    StandardOpenOption.CREATE, StandardOpenOption.WRITE);
            FileLock lock;
            try {
                lock = channel.tryLock();
            } catch (OverlappingFileLockException exception) {
                lock = null;
            }
            if (lock == null) {
                channel.close();
                return java.util.Optional.empty();
            }
            return java.util.Optional.of(new SingleInstanceGuard(channel, lock));
        } catch (IOException exception) {
            log.warn("无法创建单实例锁（{}），继续启动。", exception.getMessage());
            return java.util.Optional.of(new SingleInstanceGuard(null, null));
        }
    }

    @Override
    public void close() {
        try {
            if (lock != null && lock.isValid()) {
                lock.release();
            }
            if (channel != null) {
                channel.close();
            }
        } catch (IOException exception) {
            log.debug("释放单实例锁失败：{}", exception.getMessage());
        }
    }
}
