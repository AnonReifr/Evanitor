import { createContext, useContext } from 'react'

/** Un écran gardé caché sous un autre : il ne demande rien à Janitor, et rien n'y bouge. */
const Resting = createContext(false)
export const useAsleep = (): boolean => useContext(Resting)
export const Asleep = Resting.Provider
