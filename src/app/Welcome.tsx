import { useState, type ReactNode } from 'react'
import { api } from '@/platform/api'
import { attempt } from '@/lib/state'
import { MOBILE } from '@/platform'
import { ActionButton } from '@/components/common'
import { Credentials, GoogleHint } from '@/components/Credentials'
import { Button } from '@/components/ui/button'
import icon from '../../src-tauri/icons/icon.png'

export const WELCOME_KEY = 'jcs.welcomed'

export function Welcome({ onSkip }: { onSkip(): void }): ReactNode {
  const [remember, setRemember] = useState(false)
  return (
    <div className="grid h-full place-items-center overflow-y-auto p-6">
      <div className="glass-1 grid w-full max-w-[1080px] grid-cols-[minmax(0,5fr)_minmax(0,6fr)] overflow-hidden rounded-[24px] max-[900px]:grid-cols-1">
        <div className="flex flex-col justify-between gap-8 border-r border-edge p-10 max-[900px]:border-r-0 max-[900px]:border-b">
          <span className="text-lg font-extrabold tracking-tight text-heading">Evanitor</span>
          <img src={icon} alt="" className="w-48 max-w-full" />
          <p className="max-w-[42ch] text-muted-foreground">Everything stays on your {MOBILE ? 'phone' : 'computer'}. The app talks to Janitor with your own session and never writes to your account without your click.</p>
        </div>
        <div className="flex flex-col justify-center p-10">
          <p className="jp-label mb-2" lang="ja">ようこそ</p>
          <h1 className="page-title text-[48px] max-[900px]:text-[38px]">Sign in to Janitor</h1>
          <p className="mt-4 max-w-[56ch] text-muted-foreground">The real janitorai.com page opens in a window. You type your email and password there, and you solve any captcha yourself. Then the app reads your bots, lorebooks and stats by itself.</p>
          <GoogleHint />
          <div className="mt-8 flex flex-wrap gap-3">
            <ActionButton size="lg" action={() => attempt(() => api.auth.openLogin())}>Sign in →</ActionButton>
            <Button size="lg" variant="secondary" onClick={onSkip}>Work offline</Button>
          </div>
          <div className="mt-10 border-t border-edge pt-5">
            {remember ? <Credentials /> : <button type="button" className="text-link underline-offset-4 hover:underline" onClick={() => setRemember(true)}>Remember my sign-in for next time</button>}
          </div>
        </div>
      </div>
    </div>
  )
}
