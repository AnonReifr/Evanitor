import type { Api, AppEvents } from '@shared/ipc'
import { bridge } from './.'

export class ApiError extends Error {
  constructor(message: string, readonly code: string) {
    super(message)
  }
}

/** api.bots.get(id) → bridge.invoke('bots', 'get', [id]), avec erreurs typées. */
export const api = new Proxy({} as Api, {
  get: (_t, ns: string) =>
    new Proxy({}, {
      get: (_n, method: string) => async (...args: unknown[]) => {
        const res = await bridge.invoke(ns, method, args)
        if (res.ok) return res.value
        throw new ApiError(res.error.message, res.error.code)
      }
    })
})
export const onEvent = <K extends keyof AppEvents>(event: K, fn: (payload: AppEvents[K]) => void): (() => void) =>
  bridge.on(event, fn)
