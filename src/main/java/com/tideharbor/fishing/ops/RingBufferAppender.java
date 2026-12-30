package com.tideharbor.fishing.ops;

import java.time.Instant;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Deque;
import java.util.List;

import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.AppenderBase;

/**
 * Keeps the latest log lines in memory so the operations console can tail them over
 * HTTP without parsing log files.
 */
public class RingBufferAppender extends AppenderBase<ILoggingEvent> {

    private static final int CAPACITY = 500;
    private static final DateTimeFormatter TIME = DateTimeFormatter.ofPattern("HH:mm:ss")
            .withZone(ZoneId.systemDefault());

    private static final Deque<String> LINES = new ArrayDeque<>();

    @Override
    protected void append(ILoggingEvent event) {
        String line = "%s %-5s %s - %s".formatted(
                TIME.format(Instant.ofEpochMilli(event.getTimeStamp())),
                event.getLevel(),
                shortLogger(event.getLoggerName()),
                event.getFormattedMessage());
        synchronized (LINES) {
            LINES.addLast(line);
            while (LINES.size() > CAPACITY) {
                LINES.removeFirst();
            }
        }
    }

    /** Newest last. */
    public static List<String> tail(int lines) {
        synchronized (LINES) {
            int take = Math.min(Math.max(lines, 1), LINES.size());
            List<String> snapshot = new ArrayList<>(LINES);
            return snapshot.subList(snapshot.size() - take, snapshot.size());
        }
    }

    private static String shortLogger(String name) {
        if (name == null) {
            return "-";
        }
        int dot = name.lastIndexOf('.');
        return dot < 0 ? name : name.substring(dot + 1);
    }
}
