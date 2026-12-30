package com.tideharbor.fishing.netty;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.SmartLifecycle;
import org.springframework.stereotype.Component;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.tideharbor.fishing.config.FishingProperties;
import com.tideharbor.fishing.pk.PkService;
import com.tideharbor.fishing.repo.GameRepository;
import com.tideharbor.fishing.service.AuthService;

import io.netty.bootstrap.ServerBootstrap;
import io.netty.channel.Channel;
import io.netty.channel.ChannelInitializer;
import io.netty.channel.ChannelOption;
import io.netty.channel.EventLoopGroup;
import io.netty.channel.nio.NioEventLoopGroup;
import io.netty.channel.socket.SocketChannel;
import io.netty.channel.socket.nio.NioServerSocketChannel;
import io.netty.handler.codec.http.HttpObjectAggregator;
import io.netty.handler.codec.http.HttpServerCodec;
import io.netty.handler.codec.http.websocketx.WebSocketServerProtocolHandler;
import io.netty.handler.timeout.IdleStateHandler;

/**
 * Dedicated Netty transport for the multiplayer PK arena (default port 9001).
 *
 * <p>It runs inside the Spring Boot process next to Tomcat: single-player fishing keeps
 * using the existing Spring WebSocket, while every PK room/match frame travels through
 * this Netty pipeline. The protocol is newline-delimited JSON, which keeps the browser
 * client trivial ({@code ws.send(JSON.stringify(msg) + "\n")}).</p>
 */
@Component
public class NettyPkServer implements SmartLifecycle {

    private static final Logger log = LoggerFactory.getLogger(NettyPkServer.class);

    private final FishingProperties properties;
    private final AuthService authService;
    private final PkService pkService;
    private final NettySessions sessions;
    private final GameRepository repository;
    private final ObjectMapper objectMapper;

    private EventLoopGroup bossGroup;
    private EventLoopGroup workerGroup;
    private Channel serverChannel;
    private volatile boolean running;

    public NettyPkServer(FishingProperties properties, AuthService authService, PkService pkService,
                         NettySessions sessions, GameRepository repository, ObjectMapper objectMapper) {
        this.properties = properties;
        this.authService = authService;
        this.pkService = pkService;
        this.sessions = sessions;
        this.repository = repository;
        this.objectMapper = objectMapper;
    }

    @Override
    public void start() {
        if (!properties.isNettyEnabled()) {
            log.info("Netty PK transport disabled by configuration");
            return;
        }
        int port = properties.getNettyPort();
        bossGroup = new NioEventLoopGroup(1);
        workerGroup = new NioEventLoopGroup(2);
        try {
            serverChannel = new ServerBootstrap()
                    .group(bossGroup, workerGroup)
                    .channel(NioServerSocketChannel.class)
                    .option(ChannelOption.SO_BACKLOG, 64)
                    .childOption(ChannelOption.TCP_NODELAY, true)
                    .childOption(ChannelOption.SO_KEEPALIVE, true)
                    .childHandler(new ChannelInitializer<SocketChannel>() {
                        @Override
                        protected void initChannel(SocketChannel channel) {
                            channel.pipeline()
                                    .addLast(new IdleStateHandler(300, 0, 0))
                                    .addLast(new HttpServerCodec())
                                    .addLast(new HttpObjectAggregator(64 * 1024))
                                    .addLast(new WebSocketServerProtocolHandler("/ws", null, true))
                                    .addLast(new PkFrameHandler(authService, pkService, sessions, repository, objectMapper));
                        }
                    })
                    .bind(port)
                    .sync()
                    .channel();
            running = true;
            log.info("Netty PK transport listening on port {}", port);
        } catch (Exception error) {
            log.error("Netty PK transport failed to start on port {}", port, error);
            shutdownGroups();
        }
    }

    @Override
    public void stop() {
        running = false;
        if (serverChannel != null) {
            serverChannel.close();
            serverChannel = null;
        }
        shutdownGroups();
        log.info("Netty PK transport stopped");
    }

    private void shutdownGroups() {
        if (bossGroup != null) {
            bossGroup.shutdownGracefully();
            bossGroup = null;
        }
        if (workerGroup != null) {
            workerGroup.shutdownGracefully();
            workerGroup = null;
        }
    }

    @Override
    public boolean isRunning() {
        return running;
    }

    @Override
    public boolean isAutoStartup() {
        return true;
    }

    @Override
    public int getPhase() {
        // Start after the HTTP server is ready so the demo script can connect instantly.
        return Integer.MAX_VALUE - 100;
    }
}
