# 新项目接入 AccessHub

把一个业务项目作为上游服务接入网关时，按以下步骤操作。

## 1. 选择连接方式

- **公网 HTTP**：在管理后台“服务”中填写 HTTPS Base URL 和上游鉴权。Base URL 不能指向本机或私有网络。
- **内网服务**：适用于与 Node 版 AccessHub 同处内网的项目。在部署环境中声明，重启后即可在“内网服务 / Worker Binding”中选择，不需要改代码：

  ```dotenv
  PRIVATE_SERVICES=BILLING=http://10.0.0.5:8080,NOTES=http://10.0.0.6:3000
  ```

  名称使用大写字母、数字和下划线，地址只能是 HTTP(S) 根地址。格式错误时，相关服务返回 `503`，原因写入日志。
- **Cloudflare Worker Binding**：仍需在 `wrangler.jsonc` 和 `lib/worker-service-bindings.ts` 中声明；经边缘桥接时还需修改 `workers/edge`。

## 2. 导入接口

在服务编辑页粘贴或上传 OpenAPI JSON，预览后批量导入，见 [OpenAPI 导入](openapi-import.md)。导入的接口默认停用，确认参数和计费单位后再启用。

## 3. 识别调用者

网关为每次调用生成编号，写入上游请求头和响应头 `X-Request-Id`，并与后台调用记录的 ID 一致。

需要知道调用用户的自有项目，把服务编码加入：

```dotenv
GATEWAY_IDENTITY_SERVICES=billing,notes
```

| 上游请求头 | 含义 |
| --- | --- |
| `X-AccessHub-User-Id` | AccessHub 用户 ID |
| `X-AccessHub-Subject` | ProfileHub 的 `sub`；用户未绑定 ProfileHub 时不发送 |

默认不发送身份，避免把用户标识交给第三方上游。调用方自带的同名请求头不会转发。上游应校验 AccessHub 使用的服务凭据后再信任这些请求头。

## 4. 调用约定

- 程序调用必须携带 API Key，网关不接受浏览器登录会话。
- 调用前先占用额度；上游没有成功时退回。哪些状态算成功由每个 API 的计费设置决定：“只有 200”，或“所有成功状态（200–299）”，新增的 API 默认为后者。异步接口返回 202 时即扣除，之后处理失败不会退回；不希望这样时选“只有 200”。每分钟限速按尝试次数计算，失败的调用也计入。
- 请求体默认不超过 10 MB，可用 `GATEWAY_MAX_BODY_BYTES` 调整，超出返回 `413`。经边缘桥接的 Worker Binding 上限为 64 KB。
- 响应带有 `nosniff` 和 CSP `sandbox`，且不进入共享缓存。上游的 `Set-Cookie`、`Location` 等响应头不会转发。

## 5. 监控

`GET /api/health` 无需登录：数据库可用时返回 `200`，否则返回 `503`。
