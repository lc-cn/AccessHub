/** A product code such as `SHOP-BASIC-1M`, or an empty string while a part is missing. */
export function suggestSkuCode(project: string, product: string, months: string) {
  if (!product.trim() || !/^[1-9]\d*$/.test(months)) return ''
  const part = (value: string) => value.toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-+|-+$/g, '')
  const name = [part(project), part(product)].filter(Boolean).join('-')
  const suffix = `-${months}M`
  return name ? `${name.slice(0, 64 - suffix.length).replace(/-+$/, '')}${suffix}` : ''
}
