// util.parseEnv's parser: Node's src/node_dotenv.cc ParseContent, line for line, so a .env reads as Node reads it.
const trim = (text) => text.replace(/^[ \t\n]+|[ \t\n]+$/g, '')

export function parseEnv(input) {
  const store = {}
  let content = trim(input.replaceAll('\r', ''))
  // Everything after the first `at` characters, as std::string_view::remove_prefix leaves it.
  const after = (at) => (at === -1 ? '' : content.slice(at))
  while (content) {
    if (content[0] === '\n' || content[0] === '#') {
      const newline = content.indexOf('\n')
      content = newline === -1 ? '' : after(newline + 1)
      continue
    }
    const equalOrNewline = content.search(/[=\n]/)
    if (equalOrNewline === -1 || content[equalOrNewline] === '\n') {
      if (equalOrNewline === -1) break
      content = trim(after(equalOrNewline + 1))
      continue
    }
    let key = trim(content.slice(0, equalOrNewline))
    content = after(equalOrNewline + 1)
    if (!content || content[0] === '\n') {
      store[key] = ''
      continue
    }
    content = trim(content)
    if (!key) continue
    if (key.startsWith('export ')) key = trim(key.slice(7))
    if (!content) {
      store[key] = ''
      break
    }
    // Double quotes: \n inside becomes a newline.
    if (content[0] === '"') {
      const closing = content.indexOf('"', 1)
      if (closing !== -1) {
        store[key] = content.slice(1, closing).replaceAll('\\n', '\n')
        const newline = content.indexOf('\n', closing + 1)
        content = newline === -1 ? '' : after(newline + 1)
        continue
      }
    }
    if (content[0] === "'" || content[0] === '"' || content[0] === '`') {
      const closing = content.indexOf(content[0], 1)
      if (closing === -1) {
        // No closing quote: the line as it is, quote and all.
        const newline = content.indexOf('\n')
        if (newline === -1) {
          store[key] = content
          break
        }
        store[key] = content.slice(0, newline)
        content = after(newline + 1)
      } else {
        store[key] = content.slice(1, closing)
        const newline = content.indexOf('\n', closing + 1)
        content = newline === -1 ? '' : after(newline + 1)
        continue
      }
    } else {
      const newline = content.indexOf('\n')
      let value = newline === -1 ? content : content.slice(0, newline)
      const hash = value.indexOf('#')
      if (hash !== -1) value = value.slice(0, hash)
      store[key] = trim(value)
      if (newline === -1) {
        content = ''
      } else {
        content = after(newline + 1)
      }
    }
    content = trim(content)
  }
  return store
}
