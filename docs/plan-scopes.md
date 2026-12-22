# 共享计划、项目计划和额度加成

## 范围

- **共享计划**可用于所有项目，各项目共用它的一份额度。升级前已有的计划都是共享计划。
- **项目计划**只用于所属项目的服务，额度单独计算，授予的权限也只在该项目内有效。
- 服务在后台选择所属项目。没有所属项目的服务只使用共享计划。

计划创建后不能更换范围。需要更换时新建计划，并把 SKU 指向新计划；已经售出的权益不受影响。

## 扣减顺序

1. 该项目的付费计划
2. 共享付费计划
3. 该项目的默认计划
4. 共享默认计划
5. Credits，所有项目通用

同一范围内持有多个计划时，只使用阶梯最高的一个。

## 同时订阅的额度加成

在计划编辑页添加规则：用户同时持有本计划和另一个计划时，本计划的日、周、月配额提高指定百分比。

- 需要双方都加成时，在两个计划里各加一条。
- 多条规则同时满足时取最高的一条，不叠加。
- 任一计划到期后立即失效。
- 结果向下取整；无限配额和每分钟限速不变。
- 默认计划人人都有，不能作为条件。

加成只改变额度，不改变价格。价格在爱发电等支付服务中设置。

## 查询用户权益

```bash
curl 'https://your-accesshub.example/api/downstream/v1/entitlements?subject=<ProfileHub sub>' \
  -H 'Authorization: Bearer ahp_…'
```

```json
{
  "application": "项目编码",
  "issuer": "https://profilehub.example",
  "subject": "ProfileHub 的 sub",
  "linked": true,
  "suspended": false,
  "plans": [
    {
      "id": "计划编号",
      "name": "Pro",
      "rank": 100,
      "scope": "project",
      "default": false,
      "expiresAt": "2027-01-22T03:00:00.000Z",
      "bonusPercent": 20,
      "limits": { "minute": 60, "day": 1200, "week": null, "month": null }
    }
  ],
  "permissions": ["service.example.invoke"]
}
```

- `plans` 按扣减顺序排列，只包含共享计划和本项目的计划。
- `limits` 已计入加成，`null` 表示不限。
- `permissions` 只包含本项目的服务或计划用到的权限，以及没有被其他项目使用的共享权限；管理员也一样。
- `linked` 为 `false` 表示没有绑定该 ProfileHub 账号的用户，此时只返回默认计划。
- `suspended` 为 `true` 表示管理员暂停了该用户的 API 调用和兑换，或者他的账号已在 ProfileHub 停用，此时 `plans` 和 `permissions` 都为空。已完成的购买不会因此撤销；账号是否可以登录以 ProfileHub 为准。

## 升级

部署代码前先执行 `pnpm db:migrate`，它会应用 `0025_plan_scopes_and_bonuses.sql`。已有计划、服务和额度不变，旧版本代码可以在新结构上继续运行。

开始使用项目计划后，不要回滚到此版本之前的代码：旧代码不识别适用范围，会把项目计划当作所有服务都能用的计划。出现问题时请发布修正版本。
