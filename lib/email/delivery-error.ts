/** Provider replies can quote the recipient; keep addresses, codes and line breaks out of the log. */
export function describeDeliveryError(error: unknown): string {
  return (error instanceof Error ? error.message : 'unknown error')
    .replace(/\s+/g, ' ')
    .replace(/[^\s<>"'(),:;=]+@[^\s<>"'(),:;=]+/g, '[address]')
    .replace(/\d{6,}/g, '[digits]')
    .slice(0, 200)
}
