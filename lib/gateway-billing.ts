/** Which upstream answers use up allowance: exactly 200, or every 2xx status. */
export const chargeRules = ['200', '2xx'] as const
export type ChargeRule = typeof chargeRules[number]

export function isChargeRule(value: unknown): value is ChargeRule {
  return chargeRules.includes(value as ChargeRule)
}

export function chargedUsageUnits(upstreamStatus: number, configuredUnits: number, chargeOn: ChargeRule) {
  const charged = chargeOn === '2xx' ? upstreamStatus >= 200 && upstreamStatus < 300 : upstreamStatus === 200
  return charged ? configuredUnits : 0
}
