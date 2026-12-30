# AI Agent 使用记录（09AI记录）

> 记录方式：每次由 AI 参与的改动都登记「工具 / 任务 / prompt 摘要 / 生成内容 / 采用或修改 / 测试结论」。
> 所有 AI 生成代码均在人工审查后提交，并跑过 `mvn test` 或 Playwright smoke。

| 日期 | 工具 | 任务 | Prompt 摘要 | 生成内容 | 采用/修改 | 测试结论 | 记录人 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 2026-12-28 | DeepSeek 编码 Agent | 素材接入 | 把 `游戏素材/` 里能用的音效、登录实景、鱼类插画接进游戏 | `src/audio.ts`、登录页背景、启动加载层、渔获插画映射、静音按钮 | 采用；人工调整音量曲线与鱼种映射表 | `pnpm typecheck`、`mvn test`、smoke 全通过 | wjj |
| 2026-12-28 | DeepSeek 编码 Agent | 素材登记 | 整理素材来源、授权与弃用原因 | `docs/ASSET_USAGE.md` | 采用；人工补充授权风险提示 | 文档走查 | hfy |
| 2026-12-28 | DeepSeek 编码 Agent | 写实化建模 | 手搓鱼模型与水面，不用外部 3D 资源 | `fishModels.ts` 放样身体/皮肤贴图/鳞片凹凸、水面 Shader、PMREM 环境图 | 采用；人工修掉鳃环外凸、嘴部发灰两处视觉 bug | smoke 全通过；对比截图留档 | wjj |
| 2026-12-30 | DeepSeek 编码 Agent | Netty 联机 | 用 Netty 接管 PK 房间与同步，保持单人钓鱼不变 | `netty/NettyPkServer`、`PkFrameHandler`、`NettySessions`、前端 `pkSocket.ts`、`docs/PROTOCOL-PK.md` | 采用；人工改为 WebSocket 帧（初版按 TCP 行协议不可被浏览器直连） | 单客户端协议实测 + smoke PK 流程；日志确认 channel bound | wjj |
| 2026-12-30 | DeepSeek 编码 Agent | 管理端 | 用户/道具/会话管理，非管理员 403 | V3 迁移、`AdminController`、`AdminService`、`admin.html` | 采用；人工补 `findNickname` 空值修复、角色展示纠正 | 403/200 接口实测；页面 87 行数据渲染 | wjj |
| 2026-12-30 | DeepSeek 编码 Agent | 沙箱支付 | 订单状态机、幂等、模拟支付发货 | V4 迁移、`ShopService`、`ShopController`、商店「金币补给」 | 采用；人工确认事务与行锁、重复支付幂等 | 下单幂等/重复支付/金币到账实测 | wjj |
| 2026-12-30 | DeepSeek 编码 Agent | 运营端 | 在线数、Netty 帧、房间、订单、日志看板 | `OpsController`、`OpsRepository`、`RingBufferAppender`、`ops.html`、`logback-spring.xml` | 采用；人工调指标口径与轮询间隔 | 接口 200；页面截图 `docs/screenshots/ops.png` | wjj |

## 人工审查要点

1. **不接受未编译的代码**：每次 AI 产出先 `mvn -DskipTests package`，再跑 `mvn test`（29 项）与 smoke。
2. **协议类改动必须端到端验证**：Netty 版本先被浏览器拒绝（TCP 行协议），改 HTTP 升级 + WebSocket 帧后才通过。
3. **涉及钱与权限的代码双人复核**：订单事务、幂等键、管理端 403 由非编写者按用例复测。
4. **AI 不直接提交**：所有提交走分支 + PR（#21 素材与写实化、#22 Netty/管理端/运营端/支付）。
