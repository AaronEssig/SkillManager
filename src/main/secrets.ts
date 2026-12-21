import fs from 'node:fs/promises'
import { SECRET_ENV_NAMES } from '@shared/providers'
import type { SecretStatus } from '@shared/api'
import { writeFileAtomic } from './store'

/** Encryption backend; Electron's safeStorage in the app, a fake in tests. */
export interface Cipher {
  isAvailable(): boolean
  encrypt(plain: string): Buffer
  decrypt(data: Buffer): string
}

/**
 * Stores API keys encrypted with the operating system's key store
 * (Keychain on macOS, DPAPI on Windows, libsecret on Linux). Values never go
 * back to the renderer; only the scan process receives them.
 */
export class SecretStore {
  private data: Record<string, string> | undefined

  constructor(
    private readonly file: string,
    private readonly cipher: Cipher
  ) {}

  private async load(): Promise<Record<string, string>> {
    if (!this.data) {
      try {
        const raw = JSON.parse(await fs.readFile(this.file, 'utf8')) as unknown
        this.data = {}
        if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
          for (const [k, v] of Object.entries(raw)) if (SECRET_ENV_NAMES.has(k) && typeof v === 'string') this.data[k] = v
        }
      } catch {
        this.data = {}
      }
    }
    return this.data
  }

  available(): boolean {
    try {
      return this.cipher.isAvailable()
    } catch {
      return false
    }
  }

  async status(): Promise<SecretStatus> {
    const data = await this.load()
    const stored: Record<string, boolean> = {}
    for (const name of SECRET_ENV_NAMES) stored[name] = !!data[name]
    return { available: this.available(), stored }
  }

  async set(envName: string, value: string | null): Promise<SecretStatus> {
    if (!SECRET_ENV_NAMES.has(envName)) throw new Error('Unknown secret')
    const data = await this.load()
    if (value === null || value.trim() === '') {
      delete data[envName]
    } else {
      if (!this.available()) throw new Error('Secure storage is not available on this system')
      data[envName] = this.cipher.encrypt(value.trim()).toString('base64')
    }
    await writeFileAtomic(this.file, JSON.stringify(data))
    return this.status()
  }

  /** Decrypted values for the scan process. */
  async all(): Promise<Record<string, string>> {
    const data = await this.load()
    const out: Record<string, string> = {}
    if (!this.available()) return out
    for (const [k, v] of Object.entries(data)) {
      try {
        out[k] = this.cipher.decrypt(Buffer.from(v, 'base64'))
      } catch {
        // key store changed; the user has to enter the key again
      }
    }
    return out
  }
}
