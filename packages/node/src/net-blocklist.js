// net.BlockList: rules on addresses, ranges and subnets, IPv4 and IPv6, and `check(address, family)`. Addresses
// compare as BigInts; an IPv4 rule also matches the same address mapped into IPv6 (::ffff:a.b.c.d), as Node's does.
export function createBlockList(isIP) {
  const parse = (address, family) => {
    const text = String(typeof address === 'object' && address ? address.address : address).replace(/%.*$/, '')
    const kind = isIP(text)
    if (!kind || `ipv${kind}` !== String(family).toLowerCase()) {
      throw Object.assign(new TypeError(`The "address" argument must be a valid ${family} address. Received ${text}`), { code: 'ERR_INVALID_ARG_VALUE' })
    }
    return kind === 4 ? { family: 4, value: v4(text) } : { family: 6, value: v6(text) }
  }
  const v4 = (text) => text.split('.').reduce((sum, part) => (sum << 8n) + BigInt(part), 0n)
  const v6 = (text) => {
    // An embedded IPv4 address (::ffff:127.0.0.1) is its last two groups.
    text = text.replace(/(\d+\.\d+\.\d+\.\d+)$/, (dotted) => {
      const value = v4(dotted)
      return `${(value >> 16n).toString(16)}:${(value & 0xffffn).toString(16)}`
    })
    const [head, rest] = text.split('::')
    const left = head ? head.split(':') : []
    const right = rest ? rest.split(':') : []
    const groups = [...left, ...(rest === undefined ? [] : Array(8 - left.length - right.length).fill('0')), ...right]
    return groups.reduce((sum, group) => (sum << 16n) + BigInt(`0x${group || 0}`), 0n)
  }
  const MAPPED = 0xffffn << 32n
  const asFamily = ({ family, value }, wanted) => {
    if (family === wanted) return value
    if (wanted === 6) return MAPPED | value
    return (value >> 32n) === 0xffffn ? value & 0xffffffffn : null
  }

  return class BlockList {
    #rules = []
    addAddress(address, family = 'ipv4') {
      const at = parse(address, family)
      this.#rules.unshift({ kind: 'address', at, text: `Address: ${family.toUpperCase()} ${address}` })
    }
    addRange(start, end, family = 'ipv4') {
      const from = parse(start, family)
      const to = parse(end, family)
      if (from.value > to.value) throw Object.assign(new RangeError('The value of "start" is out of range. It must be <= "end".'), { code: 'ERR_OUT_OF_RANGE' })
      this.#rules.unshift({ kind: 'range', from, to, text: `Range: ${family.toUpperCase()} ${start}-${end}` })
    }
    addSubnet(network, prefix, family = 'ipv4') {
      const at = parse(network, family)
      const bits = at.family === 4 ? 32n : 128n
      const mask = ((1n << bits) - 1n) ^ ((1n << (bits - BigInt(prefix))) - 1n)
      this.#rules.unshift({ kind: 'subnet', at, mask, text: `Subnet: ${family.toUpperCase()} ${network}/${prefix}` })
    }
    check(address, family = 'ipv4') {
      let value
      try { value = parse(address, family) } catch { return false }
      return this.#rules.some((rule) => {
        const base = rule.kind === 'range' ? rule.from : rule.at
        const mine = asFamily(value, base.family)
        if (mine === null) return false
        if (rule.kind === 'address') return mine === base.value
        if (rule.kind === 'range') return mine >= rule.from.value && mine <= rule.to.value
        return (mine & rule.mask) === (base.value & rule.mask)
      })
    }
    get rules() {
      return this.#rules.map((rule) => rule.text)
    }
    static isBlockList(value) {
      return value instanceof BlockList
    }
  }
}
