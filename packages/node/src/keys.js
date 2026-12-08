// node:crypto's asymmetric keys and signatures, synchronous as Node's are: KeyObject, createPrivateKey,
// createPublicKey, createSecretKey, createSign / createVerify and crypto.sign / crypto.verify. What a server signs
// with: Firebase Admin's and Google's service accounts (RS256), jsonwebtoken, GitHub Apps, Apple's ES256 tokens.
// Keys read and write PEM, DER and JWK: PKCS#8, PKCS#1, SEC1, SPKI, and an X.509 certificate's public key. RSA is
// here (BigInt, PKCS#1 v1.5 and PSS signatures, with CRT); ECDSA (P-256, P-384, P-521, secp256k1) and Ed25519 are
// @noble/curves'. Encrypted (passphrase) keys, key generation and RSA encryption aren't here yet.
import { Buffer } from './buffer.js'
import { md5, sha1 } from '@noble/hashes/legacy'
import { sha224, sha256, sha384, sha512 } from '@noble/hashes/sha2'
import { p256, p384, p521 } from '@noble/curves/nist'
import { secp256k1 } from '@noble/curves/secp256k1'
import { ed25519 } from '@noble/curves/ed25519'

const DIGESTS = { md5, sha1, sha224, sha256, sha384, sha512 }
// A DigestInfo's DER before the hash, as PKCS#1 v1.5 signs it.
const DIGEST_INFO = {
  md5: '3020300c06082a864886f70d020505000410',
  sha1: '3021300906052b0e03021a05000414',
  sha224: '302d300d06096086480165030402040500041c',
  sha256: '3031300d060960864801650304020105000420',
  sha384: '3041300d060960864801650304020205000430',
  sha512: '3051300d060960864801650304020305000440',
}
const OID = { rsa: '2a864886f70d010101', rsaPss: '2a864886f70d01010a', ec: '2a8648ce3d0201', ed25519: '2b6570' }
const CURVES = [
  { name: 'prime256v1', jwk: 'P-256', oid: '2a8648ce3d030107', curve: p256, size: 32 },
  { name: 'secp384r1', jwk: 'P-384', oid: '2b81040022', curve: p384, size: 48 },
  { name: 'secp521r1', jwk: 'P-521', oid: '2b81040023', curve: p521, size: 66 },
  { name: 'secp256k1', jwk: 'secp256k1', oid: '2b8104000a', curve: secp256k1, size: 32 },
]

export const KEY_CONSTANTS = {
  RSA_PKCS1_PADDING: 1, RSA_NO_PADDING: 3, RSA_PKCS1_OAEP_PADDING: 4, RSA_PKCS1_PSS_PADDING: 6,
  RSA_PSS_SALTLEN_DIGEST: -1, RSA_PSS_SALTLEN_MAX_SIGN: -2, RSA_PSS_SALTLEN_AUTO: -2,
}

function failure(message, code = 'ERR_INVALID_ARG_VALUE', Type = TypeError) {
  const error = new Type(message)
  error.code = code
  return error
}

// Bytes, hex, base64url and big integers.
const hexOf = (bytes) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
const bytesOfHex = (hex) => Uint8Array.from(hex.match(/../g) ?? [], (pair) => parseInt(pair, 16))
const bigOf = (bytes) => (bytes.length ? BigInt('0x' + hexOf(bytes)) : 0n)
function bytesOfBig(value, length) {
  let hex = value.toString(16)
  if (hex.length % 2) hex = '0' + hex
  const bytes = bytesOfHex(hex)
  if (length === undefined || bytes.length === length) return bytes
  if (bytes.length > length) throw failure('Integer too large', 'ERR_OSSL_BAD_LENGTH', RangeError)
  const padded = new Uint8Array(length)
  padded.set(bytes, length - bytes.length)
  return padded
}
const bitLength = (value) => value.toString(2).length
const concat = (...parts) => {
  const joined = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0))
  let offset = 0
  for (const part of parts) {
    joined.set(part, offset)
    offset += part.length
  }
  return joined
}
const base64url = (bytes) => Buffer.from(bytes).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_')
const fromBase64url = (text) => new Uint8Array(Buffer.from(String(text).replace(/-/g, '+').replace(/_/g, '/'), 'base64'))
function modPow(base, exponent, modulus) {
  let result = 1n
  base %= modulus
  while (exponent > 0n) {
    if (exponent & 1n) result = (result * base) % modulus
    base = (base * base) % modulus
    exponent >>= 1n
  }
  return result
}
const mod = (value, modulus) => ((value % modulus) + modulus) % modulus
function bytesOf(data, encoding) {
  if (typeof data === 'string') return new Uint8Array(Buffer.from(data, encoding ?? 'utf8'))
  if (data instanceof Uint8Array) return data
  if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
  if (data instanceof ArrayBuffer) return new Uint8Array(data)
  throw failure('The "data" argument must be of type string or an instance of Buffer, TypedArray, or DataView.', 'ERR_INVALID_ARG_TYPE')
}

// DER, as far as keys and certificates need it: a node's tag and where its contents are, its children, and back.
function node(bytes, offset) {
  if (offset + 2 > bytes.length) throw failure('Invalid key: DER ends early', 'ERR_OSSL_ASN1_TOO_LONG')
  let length = bytes[offset + 1]
  let header = 2
  if (length & 0x80) {
    const count = length & 0x7f
    length = 0
    for (let index = 0; index < count; index++) length = length * 256 + bytes[offset + 2 + index]
    header = 2 + count
  }
  const start = offset + header
  if (start + length > bytes.length) throw failure('Invalid key: DER ends early', 'ERR_OSSL_ASN1_TOO_LONG')
  return { tag: bytes[offset], start, end: start + length, value: bytes.subarray(start, start + length) }
}
function childrenOf(bytes, parent) {
  const found = []
  for (let offset = parent.start; offset < parent.end;) {
    const child = node(bytes, offset)
    found.push(child)
    offset = child.end
  }
  return found
}
function encode(tag, ...parts) {
  const body = concat(...parts)
  const length = body.length
  const lengthBytes = length < 0x80 ? [length] : (() => {
    const digits = []
    for (let rest = length; rest > 0; rest = Math.floor(rest / 256)) digits.unshift(rest & 0xff)
    return [0x80 | digits.length, ...digits]
  })()
  return concat(Uint8Array.of(tag, ...lengthBytes), body)
}
const sequence = (...parts) => encode(0x30, ...parts)
const integer = (value) => {
  const bytes = bytesOfBig(value)
  return encode(0x02, bytes[0] & 0x80 ? concat(Uint8Array.of(0), bytes) : bytes)
}
const octets = (bytes) => encode(0x04, bytes)
const bits = (bytes) => encode(0x03, Uint8Array.of(0), bytes)
const oid = (hex) => encode(0x06, bytesOfHex(hex))
const NULL = Uint8Array.of(0x05, 0x00)

// A key, as the classes below keep it: { kind: 'rsa' | 'rsa-pss' | 'ec' | 'ed25519', type: 'private' | 'public' }
// with the RSA numbers (n, e, d, p, q, dp, dq, qi), the curve and the EC scalar and point, or the Ed25519 seed and
// point; a secret key is { type: 'secret', bytes }.
function rsaPrivate(bytes, kind = 'rsa') {
  const [, n, e, d, p, q, dp, dq, qi] = childrenOf(bytes, node(bytes, 0)).map((part) => bigOf(part.value))
  return { kind, type: 'private', n, e, d, p, q, dp, dq, qi }
}
function rsaPublic(bytes, kind = 'rsa') {
  const [n, e] = childrenOf(bytes, node(bytes, 0)).map((part) => bigOf(part.value))
  return { kind, type: 'public', n, e }
}
function curveBy(test, what) {
  const found = CURVES.find(test)
  if (!found) throw failure(`Unsupported elliptic curve ${what}`, 'ERR_OSSL_EC_UNKNOWN_GROUP')
  return found
}
function ecPrivate(bytes, curve) {
  const parts = childrenOf(bytes, node(bytes, 0))
  const scalar = parts[1].value
  let point = null
  for (const part of parts.slice(2)) {
    if (part.tag === 0xa0 && !curve) curve = curveBy((one) => one.oid === hexOf(node(bytes, part.start).value), 'in SEC1 key')
    if (part.tag === 0xa1) point = node(bytes, part.start).value.subarray(1)
  }
  if (!curve) throw failure('Invalid key: SEC1 key without a curve', 'ERR_OSSL_EC_MISSING_PARAMETERS')
  const d = bytesOfBig(bigOf(scalar), curve.size)
  return { kind: 'ec', type: 'private', curve, d, point: point ?? curve.curve.getPublicKey(d, false) }
}
function fromPKCS8(bytes) {
  const [, algorithm, inner] = childrenOf(bytes, node(bytes, 0))
  const [id, parameters] = childrenOf(bytes, algorithm)
  const kind = hexOf(id.value)
  if (inner.tag === 0x04 && kind === OID.rsa) return rsaPrivate(inner.value)
  if (kind === OID.rsaPss) return rsaPrivate(inner.value, 'rsa-pss')
  if (kind === OID.ec) return ecPrivate(inner.value, curveBy((one) => one.oid === hexOf(parameters.value), 'in PKCS#8 key'))
  if (kind === OID.ed25519) {
    const seed = node(inner.value, 0).value
    return { kind: 'ed25519', type: 'private', seed, point: ed25519.getPublicKey(seed) }
  }
  throw failure('Unsupported key type', 'ERR_OSSL_UNSUPPORTED')
}
function fromSPKI(bytes, root = node(bytes, 0)) {
  const [algorithm, key] = childrenOf(bytes, root)
  const [id, parameters] = childrenOf(bytes, algorithm)
  const kind = hexOf(id.value)
  const point = key.value.subarray(1)
  if (kind === OID.rsa) return rsaPublic(point)
  if (kind === OID.rsaPss) return rsaPublic(point, 'rsa-pss')
  if (kind === OID.ec) return { kind: 'ec', type: 'public', curve: curveBy((one) => one.oid === hexOf(parameters.value), 'in SPKI key'), point }
  if (kind === OID.ed25519) return { kind: 'ed25519', type: 'public', point }
  throw failure('Unsupported key type', 'ERR_OSSL_UNSUPPORTED')
}
// An X.509 certificate's subjectPublicKeyInfo: the seventh part of its tbsCertificate, the sixth without a version.
function fromCertificate(bytes) {
  const [tbs] = childrenOf(bytes, node(bytes, 0))
  const parts = childrenOf(bytes, tbs)
  return fromSPKI(bytes, parts[parts[0].tag === 0xa0 ? 6 : 5])
}
const PEM_TYPES = {
  'PRIVATE KEY': (bytes) => fromPKCS8(bytes),
  'RSA PRIVATE KEY': (bytes) => rsaPrivate(bytes),
  'EC PRIVATE KEY': (bytes) => ecPrivate(bytes),
  'PUBLIC KEY': (bytes) => fromSPKI(bytes),
  'RSA PUBLIC KEY': (bytes) => rsaPublic(bytes),
  CERTIFICATE: (bytes) => fromCertificate(bytes),
}
function fromPEM(text) {
  const match = /-----BEGIN ([A-Z0-9 ]+)-----([\s\S]*?)-----END \1-----/.exec(text)
  if (!match) throw failure('error:1E08010C:DECODER routines::unsupported', 'ERR_OSSL_UNSUPPORTED', Error)
  if (match[1] === 'ENCRYPTED PRIVATE KEY' || /Proc-Type:\s*4,ENCRYPTED/.test(match[2])) {
    throw failure('node:crypto encrypted (passphrase) keys are not available in the iPhone runtime yet', 'ERR_NOT_AVAILABLE_ON_IPHONE', Error)
  }
  const read = PEM_TYPES[match[1]]
  if (!read) throw failure(`Unsupported PEM type ${match[1]}`, 'ERR_OSSL_UNSUPPORTED', Error)
  return read(new Uint8Array(Buffer.from(match[2].replace(/^[A-Za-z-]+:.*$/gm, '').replace(/\s+/g, ''), 'base64')))
}
function fromDER(bytes, type) {
  if (type === 'pkcs8') return fromPKCS8(bytes)
  if (type === 'spki') return fromSPKI(bytes)
  if (type === 'sec1') return ecPrivate(bytes)
  if (type === 'pkcs1') return childrenOf(bytes, node(bytes, 0)).length > 2 ? rsaPrivate(bytes) : rsaPublic(bytes)
  throw failure(`The property 'options.type' is invalid. Received ${type}`)
}
function fromJWK(jwk) {
  const big = (field) => bigOf(fromBase64url(field))
  if (jwk.kty === 'RSA') {
    const key = { kind: 'rsa', type: jwk.d ? 'private' : 'public', n: big(jwk.n), e: big(jwk.e) }
    if (jwk.d) Object.assign(key, { d: big(jwk.d), ...(jwk.p && { p: big(jwk.p), q: big(jwk.q), dp: big(jwk.dp), dq: big(jwk.dq), qi: big(jwk.qi) }) })
    return key
  }
  if (jwk.kty === 'EC') {
    const curve = curveBy((one) => one.jwk === jwk.crv, jwk.crv)
    const point = concat(Uint8Array.of(4), bytesOfBig(bigOf(fromBase64url(jwk.x)), curve.size), bytesOfBig(bigOf(fromBase64url(jwk.y)), curve.size))
    return jwk.d ? { kind: 'ec', type: 'private', curve, d: bytesOfBig(bigOf(fromBase64url(jwk.d)), curve.size), point }
      : { kind: 'ec', type: 'public', curve, point }
  }
  if (jwk.kty === 'OKP' && jwk.crv === 'Ed25519') {
    return jwk.d ? { kind: 'ed25519', type: 'private', seed: fromBase64url(jwk.d), point: fromBase64url(jwk.x) }
      : { kind: 'ed25519', type: 'public', point: fromBase64url(jwk.x) }
  }
  if (jwk.kty === 'oct') return { type: 'secret', bytes: fromBase64url(jwk.k) }
  throw failure(`Unsupported JWK key type ${jwk.kty}`, 'ERR_CRYPTO_INVALID_JWK')
}
const publicOf = (key) => (key.type === 'public' ? key
  : key.kind === 'ec' ? { kind: 'ec', type: 'public', curve: key.curve, point: key.point }
  : key.kind === 'ed25519' ? { kind: 'ed25519', type: 'public', point: key.point }
  : { kind: key.kind, type: 'public', n: key.n, e: key.e })

// What createPrivateKey / createPublicKey and sign / verify take: a KeyObject, PEM, or { key, format, type,
// encoding }; for a public key, a private one or a certificate does too.
function readKey(input, wantPublic) {
  if (input instanceof KeyObject) {
    if (!wantPublic && input[KEY].type !== 'private') throw failure(`Invalid key object type ${input[KEY].type}, expected private.`, 'ERR_CRYPTO_INVALID_KEY_OBJECT_TYPE')
    return wantPublic ? publicOf(input[KEY]) : input[KEY]
  }
  if (globalThis.CryptoKey && input instanceof globalThis.CryptoKey) {
    throw failure('node:crypto KeyObject.from(CryptoKey) is not available in the iPhone runtime yet', 'ERR_NOT_AVAILABLE_ON_IPHONE', Error)
  }
  const options = typeof input === 'string' || ArrayBuffer.isView(input) || input instanceof ArrayBuffer ? { key: input } : (input ?? {})
  if (options.key instanceof KeyObject) return readKey(options.key, wantPublic)
  if (options.passphrase !== undefined && options.passphrase !== null && options.passphrase !== '') {
    throw failure('node:crypto encrypted (passphrase) keys are not available in the iPhone runtime yet', 'ERR_NOT_AVAILABLE_ON_IPHONE', Error)
  }
  let key
  if (options.format === 'jwk') key = fromJWK(options.key)
  else if (options.format === 'der') key = fromDER(bytesOf(options.key, options.encoding), options.type)
  else key = fromPEM(typeof options.key === 'string' ? options.key : Buffer.from(bytesOf(options.key)).toString('utf8'))
  if (key.type === 'secret') throw failure('Invalid key object type secret, expected asymmetric.', 'ERR_CRYPTO_INVALID_KEY_OBJECT_TYPE')
  if (!wantPublic && key.type !== 'private') throw failure('error:1E08010C:DECODER routines::unsupported', 'ERR_OSSL_UNSUPPORTED', Error)
  return wantPublic ? publicOf(key) : key
}

function pem(label, der) {
  const lines = Buffer.from(der).toString('base64').match(/.{1,64}/g).join('\n')
  return `-----BEGIN ${label}-----\n${lines}\n-----END ${label}-----\n`
}
function algorithmOf(key) {
  if (key.kind === 'rsa') return sequence(oid(OID.rsa), NULL)
  if (key.kind === 'rsa-pss') return sequence(oid(OID.rsaPss))
  if (key.kind === 'ec') return sequence(oid(OID.ec), oid(key.curve.oid))
  return sequence(oid(OID.ed25519))
}
const pkcs1Private = (key) => sequence(integer(0n), ...[key.n, key.e, key.d, key.p, key.q, key.dp, key.dq, key.qi].map(integer))
const pkcs1Public = (key) => sequence(integer(key.n), integer(key.e))
const sec1 = (key, withCurve) => sequence(integer(1n), octets(key.d), ...(withCurve ? [encode(0xa0, oid(key.curve.oid))] : []), encode(0xa1, bits(key.point)))
function exportKey(key, options = {}) {
  if (key.type === 'secret') return options.format === 'jwk' ? { kty: 'oct', k: base64url(key.bytes) } : Buffer.from(key.bytes)
  const format = options.format ?? 'pem'
  if (format === 'jwk') {
    if (key.kind === 'rsa' || key.kind === 'rsa-pss') {
      const field = (value) => base64url(bytesOfBig(value))
      return { kty: 'RSA', n: field(key.n), e: field(key.e),
        ...(key.type === 'private' && { d: field(key.d), p: field(key.p), q: field(key.q), dp: field(key.dp), dq: field(key.dq), qi: field(key.qi) }) }
    }
    if (key.kind === 'ec') {
      const size = key.curve.size
      // In Node's order.
      return { kty: 'EC', x: base64url(key.point.subarray(1, 1 + size)), y: base64url(key.point.subarray(1 + size)), crv: key.curve.jwk,
        ...(key.type === 'private' && { d: base64url(key.d) }) }
    }
    return { crv: 'Ed25519', ...(key.type === 'private' && { d: base64url(key.seed) }), x: base64url(key.point), kty: 'OKP' }
  }
  const type = options.type ?? (key.type === 'private' ? 'pkcs8' : 'spki')
  let der
  let label
  if (key.type === 'public') {
    if (type === 'pkcs1' && key.kind === 'rsa') [der, label] = [pkcs1Public(key), 'RSA PUBLIC KEY']
    else if (type === 'spki') {
      const point = key.kind === 'rsa' || key.kind === 'rsa-pss' ? pkcs1Public(key) : key.point
      ;[der, label] = [sequence(algorithmOf(key), bits(point)), 'PUBLIC KEY']
    } else throw failure(`The property 'options.type' is invalid. Received '${type}'`)
  } else if (type === 'pkcs1' && key.kind === 'rsa') [der, label] = [pkcs1Private(key), 'RSA PRIVATE KEY']
  else if (type === 'sec1' && key.kind === 'ec') [der, label] = [sec1(key, true), 'EC PRIVATE KEY']
  else if (type === 'pkcs8') {
    const inner = key.kind === 'ec' ? sec1(key, false) : key.kind === 'ed25519' ? octets(key.seed) : pkcs1Private(key)
    ;[der, label] = [sequence(integer(0n), algorithmOf(key), octets(inner)), 'PRIVATE KEY']
  } else throw failure(`The property 'options.type' is invalid. Received '${type}'`)
  if (options.cipher) throw failure('node:crypto encrypted (passphrase) key export is not available in the iPhone runtime yet', 'ERR_NOT_AVAILABLE_ON_IPHONE', Error)
  return format === 'der' ? Buffer.from(der) : pem(label, der)
}

const KEY = Symbol('repogo.key')
export class KeyObject {
  constructor(type, key) {
    if (!['secret', 'public', 'private'].includes(type)) throw failure(`The argument 'type' is invalid. Received '${type}'`)
    this[KEY] = key
  }
  get type() {
    return this[KEY].type
  }
  get asymmetricKeyType() {
    return this[KEY].type === 'secret' ? undefined : this[KEY].kind
  }
  get asymmetricKeyDetails() {
    const key = this[KEY]
    if (key.type === 'secret') return undefined
    if (key.kind === 'rsa' || key.kind === 'rsa-pss') return { modulusLength: bitLength(key.n), publicExponent: key.e }
    if (key.kind === 'ec') return { namedCurve: key.curve.name }
    return {}
  }
  get symmetricKeySize() {
    return this[KEY].type === 'secret' ? this[KEY].bytes.length : undefined
  }
  export(options) {
    return exportKey(this[KEY], options)
  }
  equals(other) {
    if (!(other instanceof KeyObject) || other.type !== this.type) return false
    const der = (key) => hexOf(key.type === 'secret' ? key[KEY].bytes : key.export({ format: 'der' }))
    return der(this) === der(other)
  }
  get [Symbol.toStringTag]() {
    return 'KeyObject'
  }
}
export const createPrivateKey = (input) => new KeyObject('private', readKey(input, false))
export const createPublicKey = (input) => new KeyObject('public', readKey(input, true))
export function createSecretKey(key, encoding) {
  const bytes = key && typeof key === 'object' && !ArrayBuffer.isView(key) && key.format === 'jwk' ? fromJWK(key.key).bytes : bytesOf(key, encoding)
  return new KeyObject('secret', { type: 'secret', bytes: Uint8Array.from(bytes) })
}

// The digest an algorithm name means: 'RSA-SHA256', 'sha256', 'SHA256', 'sha256WithRSAEncryption', 'ecdsa-with-SHA256'.
function digestOf(algorithm) {
  const name = String(algorithm).toLowerCase().replace(/^rsa-|withrsaencryption$|^ecdsa-with-/g, '').replace('-', '')
  if (!DIGESTS[name]) throw failure('Invalid digest: ' + algorithm, 'ERR_CRYPTO_INVALID_DIGEST')
  return name
}
function mgf1(seed, length, hash) {
  const chunks = []
  for (let counter = 0, total = 0; total < length; counter++) {
    const chunk = hash(concat(seed, Uint8Array.of(counter >>> 24, (counter >>> 16) & 0xff, (counter >>> 8) & 0xff, counter & 0xff)))
    chunks.push(chunk)
    total += chunk.length
  }
  return concat(...chunks).subarray(0, length)
}
const randomBytes = (size) => globalThis.crypto.getRandomValues(new Uint8Array(size))
function rsaPrivateOperation(key, message) {
  if (!key.p) return modPow(message, key.d, key.n)
  const m1 = modPow(message, key.dp, key.p)
  const m2 = modPow(message, key.dq, key.q)
  return m2 + mod(key.qi * (m1 - m2), key.p) * key.q
}
function signRSA(key, digestName, digest, options) {
  const size = Math.ceil(bitLength(key.n) / 8)
  const padding = options.padding ?? (key.kind === 'rsa-pss' ? KEY_CONSTANTS.RSA_PKCS1_PSS_PADDING : KEY_CONSTANTS.RSA_PKCS1_PADDING)
  let encoded
  if (padding === KEY_CONSTANTS.RSA_PKCS1_PADDING) {
    const info = concat(bytesOfHex(DIGEST_INFO[digestName]), digest)
    if (size < info.length + 11) throw failure('digest too big for rsa key', 'ERR_OSSL_RSA_DIGEST_TOO_BIG_FOR_RSA_KEY', Error)
    encoded = concat(Uint8Array.of(0, 1), new Uint8Array(size - info.length - 3).fill(0xff), Uint8Array.of(0), info)
  } else if (padding === KEY_CONSTANTS.RSA_PKCS1_PSS_PADDING) {
    const hash = DIGESTS[digestName]
    const emBits = bitLength(key.n) - 1
    const emLength = Math.ceil(emBits / 8)
    const saltLength = options.saltLength === undefined || options.saltLength === KEY_CONSTANTS.RSA_PSS_SALTLEN_MAX_SIGN
      ? emLength - digest.length - 2 : options.saltLength === KEY_CONSTANTS.RSA_PSS_SALTLEN_DIGEST ? digest.length : options.saltLength
    if (emLength < digest.length + saltLength + 2) throw failure('data too large for key size', 'ERR_OSSL_RSA_DATA_TOO_LARGE_FOR_KEY_SIZE', Error)
    const salt = randomBytes(saltLength)
    const h = hash(concat(new Uint8Array(8), digest, salt))
    const db = concat(new Uint8Array(emLength - saltLength - digest.length - 2), Uint8Array.of(1), salt)
    const mask = mgf1(h, db.length, hash)
    for (let index = 0; index < db.length; index++) db[index] ^= mask[index]
    db[0] &= 0xff >>> (8 * emLength - emBits)
    encoded = concat(db, h, Uint8Array.of(0xbc))
  } else throw failure(`node:crypto RSA padding ${padding} for signatures is not available`, 'ERR_OSSL_RSA_UNKNOWN_PADDING_TYPE', Error)
  return bytesOfBig(rsaPrivateOperation(key, bigOf(encoded)), size)
}
function verifyRSA(key, digestName, digest, signature, options) {
  const size = Math.ceil(bitLength(key.n) / 8)
  if (signature.length !== size) return false
  const value = bigOf(signature)
  if (value >= key.n) return false
  const opened = bytesOfBig(modPow(value, key.e, key.n), size)
  const padding = options.padding ?? (key.kind === 'rsa-pss' ? KEY_CONSTANTS.RSA_PKCS1_PSS_PADDING : KEY_CONSTANTS.RSA_PKCS1_PADDING)
  if (padding === KEY_CONSTANTS.RSA_PKCS1_PADDING) {
    const info = concat(bytesOfHex(DIGEST_INFO[digestName]), digest)
    if (size < info.length + 11) return false
    return hexOf(opened) === hexOf(concat(Uint8Array.of(0, 1), new Uint8Array(size - info.length - 3).fill(0xff), Uint8Array.of(0), info))
  }
  if (padding !== KEY_CONSTANTS.RSA_PKCS1_PSS_PADDING) return false
  const hash = DIGESTS[digestName]
  const emBits = bitLength(key.n) - 1
  const emLength = Math.ceil(emBits / 8)
  const encoded = opened.subarray(size - emLength)
  if (size > emLength && opened[0] !== 0) return false
  if (encoded[emLength - 1] !== 0xbc || emLength < digest.length + 2) return false
  const db = Uint8Array.from(encoded.subarray(0, emLength - digest.length - 1))
  const h = encoded.subarray(emLength - digest.length - 1, emLength - 1)
  if (db[0] & ~(0xff >>> (8 * emLength - emBits)) & 0xff) return false
  const mask = mgf1(h, db.length, hash)
  for (let index = 0; index < db.length; index++) db[index] ^= mask[index]
  db[0] &= 0xff >>> (8 * emLength - emBits)
  let start = 0
  while (start < db.length && db[start] === 0) start++
  if (db[start] !== 1) return false
  const salt = db.subarray(start + 1)
  const wanted = options.saltLength
  if (wanted !== undefined && wanted !== KEY_CONSTANTS.RSA_PSS_SALTLEN_AUTO) {
    const length = wanted === KEY_CONSTANTS.RSA_PSS_SALTLEN_DIGEST ? digest.length : wanted
    if (salt.length !== length) return false
  }
  return hexOf(hash(concat(new Uint8Array(8), digest, salt))) === hexOf(h)
}

// One signature: `algorithm` names the digest (null for Ed25519, and SHA-256 for the others, as Node defaults),
// `options` is what a key's object carries beside it: padding, saltLength, dsaEncoding.
function signWith(algorithm, data, key, options) {
  if (key.kind === 'ed25519') return Buffer.from(ed25519.sign(data, key.seed))
  const digestName = digestOf(algorithm ?? 'sha256')
  const digest = DIGESTS[digestName](data)
  if (key.kind === 'ec') {
    const signature = key.curve.curve.sign(digest, key.d)
    return Buffer.from(options.dsaEncoding === 'ieee-p1363' ? signature.toCompactRawBytes() : signature.toDERRawBytes())
  }
  return Buffer.from(signRSA(key, digestName, digest, options))
}
function verifyWith(algorithm, data, key, signature, options) {
  if (key.kind === 'ed25519') {
    try {
      return ed25519.verify(signature, data, key.point)
    } catch {
      return false
    }
  }
  const digestName = digestOf(algorithm ?? 'sha256')
  const digest = DIGESTS[digestName](data)
  if (key.kind === 'ec') {
    try {
      return key.curve.curve.verify(signature, digest, key.point, { lowS: false, format: options.dsaEncoding === 'ieee-p1363' ? 'compact' : 'der' })
    } catch {
      return false
    }
  }
  return verifyRSA(key, digestName, digest, signature, options)
}
const optionsOf = (input) => (input && typeof input === 'object' && !ArrayBuffer.isView(input) && !(input instanceof KeyObject) ? input : {})

// crypto.Sign and crypto.Verify: update as often as needed, then one sign or verify.
class Signer {
  constructor(algorithm) {
    this.algorithm = algorithm
    digestOf(algorithm)
    this.parts = []
  }
  update(data, encoding) {
    this.parts.push(bytesOf(data, encoding))
    return this
  }
  write(data, encoding) {
    this.update(data, encoding)
    return true
  }
  end(data, encoding) {
    if (data !== undefined) this.update(data, encoding)
    return this
  }
  sign(privateKey, outputEncoding) {
    const signature = signWith(this.algorithm, concat(...this.parts), readKey(privateKey, false), optionsOf(privateKey))
    return outputEncoding && outputEncoding !== 'buffer' ? signature.toString(outputEncoding) : signature
  }
  verify(publicKey, signature, signatureEncoding) {
    const bytes = typeof signature === 'string' ? new Uint8Array(Buffer.from(signature, signatureEncoding ?? 'utf8')) : bytesOf(signature)
    return verifyWith(this.algorithm, concat(...this.parts), readKey(publicKey, true), bytes, optionsOf(publicKey))
  }
}
export const createSign = (algorithm) => new Signer(algorithm)
export const createVerify = (algorithm) => new Signer(algorithm)

// crypto.sign and crypto.verify, one shot; a callback gets the answer on a later tick.
export function sign(algorithm, data, key, callback) {
  const answer = () => signWith(algorithm, bytesOf(data), readKey(key, false), optionsOf(key))
  if (!callback) return answer()
  queueMicrotask(() => {
    try {
      callback(null, answer())
    } catch (error) {
      callback(error)
    }
  })
}
export function verify(algorithm, data, key, signature, callback) {
  const answer = () => verifyWith(algorithm, bytesOf(data), readKey(key, true), bytesOf(signature), optionsOf(key))
  if (!callback) return answer()
  queueMicrotask(() => {
    try {
      callback(null, answer())
    } catch (error) {
      callback(error)
    }
  })
}
