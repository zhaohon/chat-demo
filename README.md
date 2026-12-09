# AI 对话 Demo

基于 Vue 3、Vite 和 Bun 的简洁聊天示例。包含会话列表、历史消息、本地 Mock SSE 流式回复、停止生成和失败重试，适配手机及桌面浏览器。

## 环境要求

- [Bun](https://bun.sh/) 1.x（包管理及运行 Mock 服务）
- 现代浏览器，需支持 Fetch、ReadableStream 和 localStorage

## 安装与运行

在项目根目录执行：

```bash
bun install
```

分别在两个终端启动 Mock 服务和前端：

```bash
bun run mock
```

```bash
bun run dev
```

打开终端显示的 Vite 地址。默认使用本地 Mock，无需 API Key。构建和预览：

```bash
bun run build
bun run preview
```

预览时仍需启动 Mock 服务，并根据环境配置使用可访问的接口地址。

## 功能与验收

1. 创建会话，输入消息并发送，查看 AI 回复逐步显示。
2. 在生成过程中点击停止，确认已收到的内容保留。
3. 输入包含 `[fail]` 的消息，首次请求会失败；点击重试后应成功。相同内容在服务重启前仅首次失败。
4. 返回列表并进入已有会话，确认历史消息可见；刷新后再次检查。
5. 在手机和桌面视口检查布局、滚动及输入操作。

会话和消息保存在当前浏览器的 localStorage 中；清除浏览器数据后无法恢复，也不会跨设备同步。

## 环境配置

Vite 支持 `.env`、`.env.development`、`.env.production` 等环境文件。客户端可读取以 `VITE_` 开头的变量；这类变量会进入前端构建产物，**不能用于保存 API Key**。`.env.development` 和 `.env.production` 的 `VITE_API_BASE_URL` 默认为空，表示请求同源 `/api/chat`。开发和预览模式会代理到 `http://localhost:3001`；部署时设置为可访问的代理服务地址，或配置同源代理。

## 接入真实服务

聊天请求通过 `POST /api/chat` 接入 Mock SSE。切换真实服务时，应在服务端提供兼容的代理接口：将前端消息转换为目标提供商要求的格式，调用其流式聊天 API，再将响应转换为本项目消费的 SSE 格式。通过环境配置或开发代理将前端请求指向该服务。请求体为 `{ "messages": [{ "role": "user", "content": "你好" }] }`，SSE 数据事件为 `data: {"content":"文本"}`，结束标记为 `data: [DONE]`。真实服务协议不同时需转换。

API Key 仅放在服务端环境变量或密钥管理系统中，不写入前端代码、`VITE_` 变量、示例文件或 Git 仓库。参考：[火山方舟 Chat API](https://ark.volcengine.com/region:cn-beijing/docs/chat-api/)。

## 目录结构

```text
src/                  Vue 页面、组件、状态及接口实现
mock/                 本地 Mock SSE 服务
README.md             运行和交付说明
AI开发记录.md          AI 协作过程记录
```

## 已知限制

- Mock 回复仅用于演示交互，不代表真实模型能力。
- 数据只保存在当前浏览器，不提供账号、云端同步或服务端持久化。
- 真实模型服务需单独实现适配及服务端密钥配置。
- 同一时间只处理一个生成请求；切换会话可以查看历史，需等待当前请求结束才能发送。
