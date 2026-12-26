import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { resolve, sep } from 'node:path'
import { env } from '../../config/env.ts'
import { decryptBuffer, encryptBuffer } from '../../lib/encryption.ts'

// Private document storage abstraction. The local adapter writes encrypted files
// outside the web root. Storage keys are opaque and never exposed as public URLs.

export interface StoredObjectInfo {
  storageKey: string
  storageProvider: string
  encryptedAtRest: boolean
}

export interface DocumentStorage {
  readonly provider: string
  readonly encryptedAtRest: boolean
  put(data: Buffer): Promise<StoredObjectInfo>
  get(storageKey: string): Promise<Buffer>
  remove(storageKey: string): Promise<void>
  exists(storageKey: string): Promise<boolean>
}

const STORAGE_KEY_PATTERN = /^[a-f0-9-]{36}\.(pdf|png|jpg)\.enc$/

export function isValidStorageKey(key: string): boolean {
  return STORAGE_KEY_PATTERN.test(key)
}

export class LocalEncryptedDocumentStorage implements DocumentStorage {
  readonly provider = 'local-encrypted'
  readonly encryptedAtRest = true
  private readonly rootDir: string

  constructor(rootDir: string) {
    this.rootDir = resolve(rootDir)
  }

  private pathFor(storageKey: string): string {
    if (!isValidStorageKey(storageKey)) {
      // Reject any key that is not an opaque generated identifier (no path traversal).
      throw new Error('Invalid storage key.')
    }
    const full = resolve(this.rootDir, storageKey)
    if (!full.startsWith(`${this.rootDir}${sep}`)) {
      throw new Error('Invalid storage path.')
    }
    return full
  }

  private extensionFor(data: Buffer): 'pdf' | 'png' | 'jpg' {
    if (data.length >= 4 && data[0] === 0x25 && data[1] === 0x50 && data[2] === 0x44 && data[3] === 0x46) return 'pdf'
    if (data.length >= 8 && data[0] === 0x89 && data[1] === 0x50 && data[2] === 0x4e && data[3] === 0x47) return 'png'
    if (data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return 'jpg'
    throw new Error('Unsupported document content for storage.')
  }

  async put(data: Buffer): Promise<StoredObjectInfo> {
    await mkdir(this.rootDir, { recursive: true })
    const storageKey = `${randomUUID()}.${this.extensionFor(data)}.enc`
    const encrypted = encryptBuffer(data)
    await writeFile(this.pathFor(storageKey), encrypted, { mode: 0o600 })
    return { storageKey, storageProvider: this.provider, encryptedAtRest: true }
  }

  async get(storageKey: string): Promise<Buffer> {
    const encrypted = await readFile(this.pathFor(storageKey))
    return decryptBuffer(encrypted)
  }

  async remove(storageKey: string): Promise<void> {
    await rm(this.pathFor(storageKey), { force: true })
  }

  async exists(storageKey: string): Promise<boolean> {
    try {
      await readFile(this.pathFor(storageKey))
      return true
    } catch {
      return false
    }
  }
}

export function createDocumentStorage(rootDir: string = env.DOCUMENT_STORAGE_DIR): DocumentStorage {
  return new LocalEncryptedDocumentStorage(rootDir)
}
