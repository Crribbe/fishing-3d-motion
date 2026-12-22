package com.tideharbor.fishing.desktop;

import java.io.File;
import java.io.IOException;
import java.nio.file.Files;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.boot.web.embedded.tomcat.TomcatServletWebServerFactory;
import org.springframework.boot.web.server.WebServerFactoryCustomizer;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/**
 * Keeps every Tomcat folder inside writable territory.
 *
 * <p>Spring Boot creates a throwaway "tomcat-docbase" directory under
 * {@code java.io.tmpdir} unless a document root is configured. On managed
 * Windows machines the user temp folder can be locked down for unsigned
 * installers, which aborts startup with "Unable to create tempDir". Pointing
 * both the document root and the Tomcat base directory at the resolved data
 * folder removes that failure mode.</p>
 */
@Configuration
@ConditionalOnProperty(name = "fishing.desktop.enabled", havingValue = "true")
public class DesktopWebServerConfig {

    private static final Logger log = LoggerFactory.getLogger(DesktopWebServerConfig.class);

    @Bean
    WebServerFactoryCustomizer<TomcatServletWebServerFactory> tideHarborTomcatFolders() {
        DesktopPaths paths = DesktopPaths.resolve();
        File baseDirectory = paths.stateDirectory().resolve("tomcat").toFile();
        File documentRoot = paths.stateDirectory().resolve("docbase").toFile();
        return factory -> {
            createDirectory(baseDirectory);
            createDirectory(documentRoot);
            factory.setBaseDirectory(baseDirectory);
            factory.setDocumentRoot(documentRoot);
            log.info("Tomcat 目录：{}（文档根 {}）", baseDirectory, documentRoot);
        };
    }

    private static void createDirectory(File directory) {
        try {
            Files.createDirectories(directory.toPath());
        } catch (IOException exception) {
            log.warn("无法创建 Tomcat 目录 {}：{}", directory, exception.getMessage());
        }
    }
}
