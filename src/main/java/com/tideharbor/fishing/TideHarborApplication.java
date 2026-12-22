package com.tideharbor.fishing;

import java.util.Locale;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.boot.context.properties.ConfigurationPropertiesScan;

@SpringBootApplication
@ConfigurationPropertiesScan
public class TideHarborApplication {

    public static void main(String[] args) {
        SpringApplication.run(TideHarborApplication.class, args);
        if (shouldOpenBrowser()) {
            openBrowser();
        }
    }

    /**
     * The Windows app-image launcher sets -Dfishing.open-browser=true. The environment
     * variable can override it (FISHING_OPEN_BROWSER=false) for automated checks.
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
            ProcessBuilder opener;
            if (os.contains("win")) {
                opener = new ProcessBuilder("rundll32", "url.dll,FileProtocolHandler", url);
            } else if (os.contains("mac")) {
                opener = new ProcessBuilder("open", url);
            } else {
                opener = new ProcessBuilder("xdg-open", url);
            }
            opener.redirectErrorStream(true)
                    .redirectOutput(ProcessBuilder.Redirect.DISCARD)
                    .start();
        } catch (Exception exception) {
            System.err.println("Could not open the browser automatically: " + exception.getMessage());
            System.err.println("Open " + url + " manually.");
        }
    }
}
