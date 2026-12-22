type AllowanceOperation<T> = {
  commit: boolean
  read(): Promise<T>
  transaction(): Promise<T>
}

/**
 * A dry run is advisory and must never contend on the write lock. A commit
 * evaluates allowance inside the same transaction that records usage; the
 * gateway commits before calling the upstream and refunds unbillable calls.
 */
export function runAllowanceOperation<T>(operation: AllowanceOperation<T>) {
  return operation.commit ? operation.transaction() : operation.read()
}
