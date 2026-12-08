// The answers the in-worker layers give (cached.js, memory.js) in NodeFS's shapes: { status, body } where body is the
// JSON's bytes, but kept as the object too (`value`). A layer above reads `value` (answerValue) instead of decoding and
// parsing it again; the bytes are only made if something reads `body`. Tens of thousands of stats a start went through
// JSON twice for this.
const encoder = new TextEncoder()
const decoder = new TextDecoder()

class Answer {
  constructor(status, value) {
    this.status = status
    this.value = value
  }
  get body() {
    const body = encoder.encode(JSON.stringify(this.value))
    Object.defineProperty(this, 'body', { value: body, enumerable: true })
    return body
  }
}

export const answer = (status, value) => new Answer(status, value)

// A response's JSON: its `value` when it has one, else parsed from its bytes.
export function answerValue(response) {
  return response.value !== undefined ? response.value : JSON.parse(decoder.decode(response.body))
}
