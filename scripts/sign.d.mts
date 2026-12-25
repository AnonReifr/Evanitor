import type { KeyObject } from 'node:crypto'

export interface Listed { name: string; size: number; sha256: string }
export const publicHex: (key: KeyObject) => string
export const minisign: (bytes: Buffer, version: string, key: KeyObject) => string
export const announce: (what: { version: string; notes: string; files: Record<string, Listed>; image?: Buffer; home: string; key: KeyObject }) => Record<string, string>
