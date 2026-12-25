import { Tiktoken } from 'js-tiktoken/lite'
import cl100k from 'js-tiktoken/ranks/cl100k_base'

/** Compteur de référence : le moteur Rust doit rendre les mêmes nombres. */
const encoder = new Tiktoken(cl100k)
export const countTokens = (text: string): number => (text ? encoder.encode(text, [], []).length : 0)
