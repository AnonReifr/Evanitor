import type { Server } from 'node:http'
export interface ComfyState {
  prompts: { client_id: string; prompt: Record<string, { class_type: string; inputs: Record<string, unknown> }> }[]
  posts: { path: string; body: Record<string, unknown> }[]
  uploads: number[]
  pace: number
  go: boolean
  missing: Set<string>
  history: Record<string, unknown>
  running: { id: string } | null
  pending: { id: string }[]
  dirs: Record<string, string[]>
  previews: number
}
export interface FakeComfy { state: ComfyState; server: Server; files(): string[]; listen(port?: number): Promise<number>; die(): Promise<void> }
export function png(width: number, height: number, from: string, notes?: Record<string, string>): Buffer
export function fakeComfy(out: string, options?: { save?: (state: ComfyState) => void }): FakeComfy
