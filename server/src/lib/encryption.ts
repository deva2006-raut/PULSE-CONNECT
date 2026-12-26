import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { fieldEncryptionKey } from '../config/env.ts'

const VERSION = 'v1'
const IV_BYTES = 12

/**
 * App-level AES-256-GCM encryption for sensitive text fields (for example
 * BloodRequest.contactPhoneEncrypted). The key comes from FIELD_ENCRYPTION_KEY.
 * Output format: `v1:<iv base64>:<auth tag base64>:<ciphertext base64>`.
 */
export function encryptField(plainText: string): string {
  const iv = randomBytes(IV_BYTES)
  const cipher = createCipheriv('aes-256-gcm', fieldEncryptionKey, iv)
  const ciphertext = Buffer.concat([cipher.update(plainText, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return [VERSION, iv.toString('base64'), tag.toString('base64'), ciphertext.toString('base64')].join(':')
}

export function decryptField(value: string): string {
  const parts = value.split(':')
  if (parts.length !== 4 || parts[0] !== VERSION) {
    throw new Error('Unsupported encrypted field format.')
  }
  const [, ivPart, tagPart, dataPart] = parts
  const decipher = createDecipheriv('aes-256-gcm', fieldEncryptionKey, Buffer.from(ivPart ?? '', 'base64'))
  decipher.setAuthTag(Buffer.from(tagPart ?? '', 'base64'))
  return Buffer.concat([decipher.update(Buffer.from(dataPart ?? '', 'base64')), decipher.final()]).toString('utf8')
}

const BUFFER_MAGIC = Buffer.from('PCD1')

/**
 * App-level AES-256-GCM encryption for stored document bytes. Output layout:
 * magic(4) + iv(12) + auth tag(16) + ciphertext. Nothing is stored in plain text.
 */
export function encryptBuffer(plain: Buffer): Buffer {
  const iv = randomBytes(IV_BYTES)
  const cipher = createCipheriv('aes-256-gcm', fieldEncryptionKey, iv)
  const ciphertext = Buffer.concat([cipher.update(plain), cipher.final()])
  return Buffer.concat([BUFFER_MAGIC, iv, cipher.getAuthTag(), ciphertext])
}

export function decryptBuffer(payload: Buffer): Buffer {
  const headerBytes = BUFFER_MAGIC.length + IV_BYTES + 16
  if (payload.length < headerBytes || !payload.subarray(0, BUFFER_MAGIC.length).equals(BUFFER_MAGIC)) {
    throw new Error('Unsupported encrypted document format.')
  }
  const iv = payload.subarray(BUFFER_MAGIC.length, BUFFER_MAGIC.length + IV_BYTES)
  const tag = payload.subarray(BUFFER_MAGIC.length + IV_BYTES, headerBytes)
  const ciphertext = payload.subarray(headerBytes)
  const decipher = createDecipheriv('aes-256-gcm', fieldEncryptionKey, iv)
  decipher.setAuthTag(tag)
  return Buffer.concat([decipher.update(ciphertext), decipher.final()])
}
