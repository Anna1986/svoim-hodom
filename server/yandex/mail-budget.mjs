import { ApiError } from './sync.mjs'

const DAY = 86400000
// A conservative window spanning any calendar month, including timezone
// boundaries. Persist one bounded record for all calls, across instances.
export function mailBudget(store, { clock = Date.now, daily = 150, monthly = 1800 } = {}) {
  if (!Number.isSafeInteger(daily) || daily < 1 || daily > 150 ||
      !Number.isSafeInteger(monthly) || monthly < 1 || monthly > 1800) {
    throw new Error('Invalid mail budget')
  }
  return async () => {
    const day = Math.floor(clock() / DAY)
    if (!Number.isSafeInteger(day) || day < 0) throw new Error('Invalid clock')
    const allowed = await store(async tx => {
      const current = await tx.get('mail-budget', 'global')
      if (current !== undefined && (!Number.isSafeInteger(current.lastDay) ||
          day < current.lastDay || !Array.isArray(current.days))) throw new Error('Invalid mail budget state')
      const days = new Map()
      for (const entry of current?.days ?? []) {
        if (!Array.isArray(entry) || entry.length !== 2 ||
            !Number.isSafeInteger(entry[0]) || entry[0] < 0 || entry[0] > current.lastDay ||
            !Number.isSafeInteger(entry[1]) || entry[1] < 1 || days.has(entry[0])) throw new Error('Invalid mail budget state')
        if (entry[0] >= day - 31) days.set(entry[0], entry[1])
      }
      const today = days.get(day) ?? 0
      const window = [...days.values()].reduce((a,b) => a+b, 0)
      // Previous UTC day is included to stay under the daily quota even
      // if the provider resets at a different timezone boundary.
      if (today + (days.get(day - 1) ?? 0) >= daily || window >= monthly) return false
      days.set(day, today + 1)
      await tx.put('mail-budget', 'global', { lastDay: day, days: [...days] })
      return true
    })
    if (!allowed) throw new ApiError(429, 'mail_budget')
  }
}
