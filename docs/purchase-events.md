# 购买事件

用户在 AccessHub 购买由其他项目开通的商品后，AccessHub 通知该项目，由项目自行开通或续期。

## 配置

1. 在后台“项目”中新增项目。项目的概览页会列出剩余步骤，全部完成后不再显示。
2. 在项目的“设置”中生成凭据，得到接口令牌 `ahp_…` 和签名密钥 `ahs_…`，填到项目的配置里。两者由 AccessHub 生成，只显示一次，更换方法见“更换凭据”。
3. 填写通知地址（公网 HTTPS，可不填，只用拉取接口）和服务网址（可不填，兑换成功后显示前往它的按钮）。
4. 从项目概览新建商品，填写项目自己的商品标识和月数。标识必须与项目里的完全一致，区分大小写。
5. 在“商品”的“渠道商品”标签页中连接爱发电方案，用户就能自助购买；也可以手动生成兑换码。

兑换链接的格式是 `https://your-accesshub.example/redeem-codes#code=兑换码`。打开后需要登录并确认内容，不会自动兑换。兑换码放在 `#` 之后，不会进入服务器的访问日志。

兑换码被兑换时才产生事件；从购买页付款的订单会自动兑换。兑换前必须绑定 ProfileHub；未绑定时兑换码不会被消耗。项目停用期间，它的兑换码也不能兑换，不会被消耗。

兑换码在生成时记下所属项目、商品标识和月数。之后修改 SKU 只影响新生成的兑换码。

## 自助购买

```bash
curl 'https://your-accesshub.example/api/downstream/v1/products' \
  -H 'Authorization: Bearer ahp_…'
```

```json
{
  "application": "项目编码",
  "products": [
    { "product": "项目商品标识", "items": [{ "name": "商品名称", "months": 1 }], "purchaseUrl": "https://your-accesshub.example/buy/项目编码/项目商品标识" }
  ]
}
```

只返回该项目自己的在售商品。`purchaseUrl` 是给用户打开的购买页；没有连接爱发电方案的商品只能用兑换码，此项为 `null`。连接爱发电型号的商品也为 `null`，因为型号没有单独的付款地址。AccessHub 不保存价格，以爱发电页面为准。

购买页要求登录，再带着这个用户的编号（`AH-` 开头）打开爱发电付款页。付款确认后，AccessHub 用留言里的编号找到买家，自动兑换并通知项目，不发兑换码，只用爱发电私信告诉付款人到账的项目和账号。编号只用来确定买家，买了什么、付了多少始终以爱发电的查询结果为准。编号被删改、用户被暂停、没有关联 ProfileHub、项目已停用，或付款的爱发电账号已绑定本站的另一个用户时，仍按原来的方式把兑换码发到爱发电私信。

## 事件

```json
{
  "id": "事件编号",
  "type": "purchase.completed",
  "version": 1,
  "sequence": 12,
  "occurredAt": "2026-12-22T03:00:00.000Z",
  "application": "项目编码",
  "data": {
    "grantId": "一份权益的编号",
    "orderId": null,
    "externalOrderId": null,
    "provider": null,
    "product": "项目商品标识",
    "skuCode": "HOSTING-1M",
    "months": 1,
    "amount": null,
    "currency": null,
    "buyer": { "issuer": "https://profilehub.example", "subject": "ProfileHub 的 sub" }
  }
}
```

- `type`：`purchase.completed` 表示开通或续期，`purchase.revoked` 表示撤销同一 `grantId` 的权益。撤销由管理员触发，不会自动退款。
- `months`：正整数。事件不含到期日，由项目在现有到期时间上顺延。
- `amount`：整笔订单金额，固定两位小数。一笔订单包含多份权益时会重复出现，不要累加。手动生成的兑换码没有订单，订单和金额字段为 `null`。

## 接收推送

请求为 `POST`，带有以下请求头：

| 请求头 | 内容 |
| --- | --- |
| `X-AccessHub-Event-Id` | 事件编号 |
| `X-AccessHub-Timestamp` | Unix 秒 |
| `X-AccessHub-Signature` | `v1=` 加上 `HMAC-SHA256(签名密钥, 事件编号 + "." + 时间戳 + "." + 原始正文)` 的十六进制值 |

接收方应当：

1. 用原始正文校验签名，用常量时间比较，并拒绝时间差超过 5 分钟的请求。
2. 按事件编号去重。事件可能重复或乱序到达。
3. 先收到 `purchase.revoked` 时记下 `grantId`，之后到达的 `purchase.completed` 不再生效。
4. 在 10 秒内返回 `2xx`。重定向按失败处理。

失败后按指数退避重试，最多 12 次，之后需要管理员在后台重新投递。重试由 Commerce Worker 的定时任务触发，每 15 分钟检查一次。最终失败的通知会出现在后台概览的“需要处理”中。

## 主动拉取

```bash
curl 'https://your-accesshub.example/api/downstream/v1/events?after=0&limit=100' \
  -H 'Authorization: Bearer ahp_…'
```

返回 `{ "events": [], "nextCursor": 0, "hasMore": false }`。保存 `nextCursor`，下次作为 `after` 传入。`sequence` 在每个项目内按提交顺序递增，已读过的游标之前不会再出现新事件。建议定期拉取，以补上推送期间遗漏的事件。

## 更换凭据

在项目的“设置”中点“更换凭据”。新凭据立即可用，旧凭据在 24 小时内仍然有效，请在这期间把新的接口令牌和签名密钥换到项目里，不需要停机。

- 拉取：新旧接口令牌都可以使用。
- 推送：先用新密钥签名。项目返回 `401` 或 `403` 时，立即用旧密钥签名再发一次。接收方只需保存一个密钥。签名不通过时请返回 `401`；返回其他状态时，通知要等项目换上新密钥后的下一次重试才能送达。
- 连续更换几次时，每一份旧凭据都从自己被换下时起保留 24 小时。推送只会再用最近两份旧密钥重试。
- 旧凭据泄露时，更换时勾选“旧凭据已泄露，立即停用”，之前的凭据会全部立即失效。已经更换过的，点“停用旧凭据”。

## 升级

部署代码前先执行 `pnpm db:migrate`，它会应用 `0024_projects_and_purchase_events.sql`。旧版本代码可以在新结构上继续运行，所以迁移和部署之间不需要停机。

`0029_project_site_url.sql` 为项目增加可空的服务网址，同样兼容旧版本代码。`0030_buyer_references.sql` 新增买家编号表和订单的发起人字段，旧版本代码不使用它们。`0031_redeem_limits_and_credential_overlap.sql` 新增兑换限流和旧凭据两张表；回滚到旧版本代码后，已换下的凭据会立即失效。事件格式没有变化。
