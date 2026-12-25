import { useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api } from '@/platform/api'
import { MOBILE } from '@/platform'
import { attempt, queryClient, removeLater, useHidden } from '@/lib/state'
import { ActionButton, Field, Issue, SettingRow } from './common'
import { Button } from './ui/button'
import { Input } from './ui/input'

/** Google refuse sa connexion dans une vue web d'app. Janitor permet à la place un mot de passe, fixé par un code reçu par email. */
export function GoogleHint(): ReactNode {
  return MOBILE && <p className="mt-4 max-w-[56ch] text-sm text-muted-foreground">You use Google? It refuses to sign in inside a phone app. Once, tap “Forgot password” on Janitor’s page: a code sent by email sets a password. Then sign in with your email and that password.</p>
}

const useStatus = () => useQuery({ queryKey: ['credentials'], queryFn: () => api.auth.credentialStatus() })
/** Dans les réglages : seulement s'il y a quelque chose à oublier. */
export function SavedSignIn(): ReactNode {
  const s = useStatus().data, hidden = useHidden()
  if (!s?.saved || hidden.has('credentials')) return null
  return (
    <SettingRow label="Saved sign-in" hint={`It only fills in Janitor’s page. Encrypted by ${s.backend}.`}>
      <div className="sm:text-right"><Button variant="secondary" size="sm" onClick={() => removeLater(['credentials'], 'Sign-in forgotten. Your current session stays open.', async () => queryClient.setQueryData(['credentials'], await api.auth.forgetCredentials()))}>Forget my sign-in</Button></div>
    </SettingRow>
  )
}

/** Sur l'écran d'accueil : retenir l'email et le mot de passe pour la prochaine fois. */
export function Credentials(): ReactNode {
  const status = useStatus()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const s = status.data
  if (!s) return null
  if (!s.canSave) {
    return <ul><Issue level="warning" detail={<span className="whitespace-pre-line">{s.help}</span>}>Can’t remember your sign-in for now (keyring found: {s.backend}).</Issue></ul>
  }
  if (s.saved) return <p>Sign-in remembered{s.email && ` for ${s.email}`}, encrypted by {s.backend}.</p>
  return (
    <form className="grid max-w-md gap-3" onSubmit={(e) => e.preventDefault()}>
      <Field label="Email" htmlFor="cred-email"><Input id="cred-email" type="email" autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
      <Field label="Password" htmlFor="cred-password" hint="Encrypted by your keyring. It only prefills the sign-in page: you click the button yourself.">
        <Input id="cred-password" type="password" autoComplete="off" value={password} onChange={(e) => setPassword(e.target.value)} />
      </Field>
      <div>
        <ActionButton variant="secondary" disabled={!email || !password} action={async () => {
          const next = await attempt(() => api.auth.saveCredentials(email, password), 'Sign-in remembered.')
          setPassword('')
          if (next) queryClient.setQueryData(['credentials'], next)
        }}>Remember my sign-in</ActionButton>
      </div>
    </form>
  )
}
