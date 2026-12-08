// keys.js (node:crypto's asymmetric keys and signatures) against Node's own crypto, both ways: what this signs Node
// verifies and the reverse, and keys export byte for byte as Node exports them.
import assert from 'node:assert/strict'
import nodeCrypto from 'node:crypto'
import { test } from 'node:test'
import { createCrypto } from '../src/crypto.js'

const ours = createCrypto()
const data = Buffer.from('header.payload')
const pairs = {
  rsa: nodeCrypto.generateKeyPairSync('rsa', { modulusLength: 2048 }),
  p256: nodeCrypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' }),
  p384: nodeCrypto.generateKeyPairSync('ec', { namedCurve: 'secp384r1' }),
  p521: nodeCrypto.generateKeyPairSync('ec', { namedCurve: 'secp521r1' }),
  secp256k1: nodeCrypto.generateKeyPairSync('ec', { namedCurve: 'secp256k1' }),
  ed25519: nodeCrypto.generateKeyPairSync('ed25519'),
}
const pemOf = (pair) => ({ private: pair.privateKey.export({ format: 'pem', type: 'pkcs8' }), public: pair.publicKey.export({ format: 'pem', type: 'spki' }) })

for (const [name, pair] of Object.entries(pairs)) {
  test(`${name}: keys read and export as Node's, PEM, DER and JWK`, () => {
    const pem = pemOf(pair)
    const key = ours.createPrivateKey(pem.private)
    assert.equal(key.type, 'private')
    assert.equal(key.asymmetricKeyType, pair.privateKey.asymmetricKeyType)
    assert.deepEqual(key.asymmetricKeyDetails, pair.privateKey.asymmetricKeyDetails)
    assert.equal(key.export({ format: 'pem', type: 'pkcs8' }), pem.private)
    // The runtime's Buffer is its own class, so the bytes are compared, not the objects.
    assert.equal(key.export({ format: 'der', type: 'pkcs8' }).toString('hex'), pair.privateKey.export({ format: 'der', type: 'pkcs8' }).toString('hex'))
    assert.equal(ours.createPublicKey(pem.private).export({ format: 'pem', type: 'spki' }), pem.public)
    assert.deepEqual(key.export({ format: 'jwk' }), pair.privateKey.export({ format: 'jwk' }))
    assert.equal(ours.createPrivateKey({ key: pair.privateKey.export({ format: 'jwk' }), format: 'jwk' }).export({ format: 'pem', type: 'pkcs8' }), pem.private)
    assert.ok(key instanceof ours.KeyObject)
  })
  test(`${name}: signatures verify both ways`, () => {
    const pem = pemOf(pair)
    const algorithm = name === 'ed25519' ? null : 'sha256'
    const variants = name === 'rsa' ? [{}, { padding: ours.constants.RSA_PKCS1_PSS_PADDING, saltLength: 32 }]
      : name === 'ed25519' ? [{}] : [{}, { dsaEncoding: 'ieee-p1363' }]
    for (const options of variants) {
      assert.ok(nodeCrypto.verify(algorithm, data, { key: pair.publicKey, ...options }, ours.sign(algorithm, data, { key: pem.private, ...options })))
      const theirs = nodeCrypto.sign(algorithm, data, { key: pair.privateKey, ...options })
      assert.ok(ours.verify(algorithm, data, { key: pem.public, ...options }, theirs))
      assert.ok(!ours.verify(algorithm, Buffer.from('changed'), { key: pem.public, ...options }, theirs))
    }
  })
}

test('createSign as jsonwebtoken and Firebase Admin call it: PKCS#1 v1.5 matches Node to the byte', () => {
  const pkcs1 = pairs.rsa.privateKey.export({ format: 'pem', type: 'pkcs1' })
  const signature = ours.createSign('RSA-SHA256').update('a.b').sign(pkcs1, 'base64')
  assert.equal(signature, nodeCrypto.createSign('RSA-SHA256').update('a.b').sign(pkcs1, 'base64'))
  assert.ok(ours.createVerify('RSA-SHA256').update('a.b').verify(pairs.rsa.publicKey.export({ format: 'pem', type: 'pkcs1' }), signature, 'base64'))
})

test('a secret key, and what isn\'t here yet says so', () => {
  const secret = ours.createSecretKey(Buffer.from('abc'))
  assert.equal(secret.type, 'secret')
  assert.equal(secret.symmetricKeySize, 3)
  assert.equal(secret.export().toString(), 'abc')
  const encrypted = pairs.rsa.privateKey.export({ format: 'pem', type: 'pkcs8', cipher: 'aes-256-cbc', passphrase: 'x' })
  assert.throws(() => ours.createPrivateKey({ key: encrypted, passphrase: 'x' }), { code: 'ERR_NOT_AVAILABLE_ON_IPHONE' })
})
