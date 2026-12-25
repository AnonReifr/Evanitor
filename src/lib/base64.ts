export const toBase64 = (blob: Blob): Promise<string> => new Promise((done, fail) => {
  const r = new FileReader()
  r.onload = () => done((r.result as string).split(',')[1]!)
  r.onerror = () => fail(r.error)
  r.readAsDataURL(blob)
})
export const fromBase64 = (text: string): Blob => new Blob([Uint8Array.from(atob(text), (c) => c.charCodeAt(0))])
