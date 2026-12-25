import type { BotTool } from '@/lib/state'

export const TOOL_LABEL: Record<BotTool, string> = {
  images: 'Images', stats: 'Statistics', tags: 'Tag numbers', comments: 'Comments', export: 'Copy and export', planning: 'Planning and link'
}
