import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import type { Bridge, IpcEnvelope } from '@shared/ipc'

export const tauriBridge: Bridge = {
  invoke: (ns, method, args) => invoke<IpcEnvelope>('bridge', { ns, method, args }),
  on(event, listener) {
    const off = listen(`event:${event}`, (e) => listener(e.payload as never))
    return () => void off.then((stop) => stop())
  }
}
