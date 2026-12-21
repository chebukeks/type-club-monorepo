// The textarea normalizes line breaks. Keep the source text authoritative:
// only an input event may produce an edit, never a render, reload or flush.
export function rawDocument(source: string) {
  const images = new Map<string, string>()
  let next = 0
  const text = source.replace(/data:image\/[\w.+-]+;base64,[A-Za-z0-9+/=]+/g, image => {
    let placeholder: string
    do { placeholder = '__IMG_' + next++ + '__' } while (source.includes(placeholder))
    images.set(placeholder, image)
    return placeholder
  })
  const eol = source.match(/\r\n?|\n/)?.[0] ?? '\n'
  return {
    text: text.replace(/\r\n?/g, '\n'),
    restore(input: string) {
      const restored = input.replace(/__IMG_\d+__/g, key => images.get(key) ?? key)
      return eol === '\n' ? restored : restored.replace(/\r\n?|\n/g, eol)
    },
  }
}
