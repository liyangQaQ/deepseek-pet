import { app, safeStorage } from 'electron'
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'fs'
import { join } from 'path'
import { DEFAULT_CHAT_CONFIG } from '../shared/chat'
import type { ChatConfig, ChatStatus } from '../shared/chat'
import { ChatError, validateChatConfig } from './deepseek'

function file(name: string): string {
  return join(app.getPath('userData'), name)
}

export function atomicWrite(name: string, data: string | Buffer): void {
  mkdirSync(app.getPath('userData'), { recursive: true })
  writeFileSync(file(`${name}.tmp`), data, { mode: 0o600, flush: true })
  renameSync(file(`${name}.tmp`), file(name))
}

export function loadChatConfig(): ChatConfig {
  try {
    return validateChatConfig(JSON.parse(readFileSync(file('chat-settings.json'), 'utf8')))
  } catch {
    return { ...DEFAULT_CHAT_CONFIG }
  }
}

export function saveChatConfig(config: ChatConfig): void {
  atomicWrite('chat-settings.json', JSON.stringify(validateChatConfig(config), null, 2))
}

function ensureEncryption(): void {
  if (
    !safeStorage.isEncryptionAvailable() ||
    (process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text')
  ) {
    throw new ChatError('CREDENTIAL', '系统安全存储不可用，未保存密钥。')
  }
}

export function saveApiKey(value: unknown, baseUrl: string): void {
  if (typeof value !== 'string' || !/^[\x21-\x7e]{8,256}$/.test(value.trim())) {
    throw new ChatError('INVALID_INPUT', 'API Key 格式不正确，请重新粘贴。')
  }
  ensureEncryption()
  // Bind the credential to its origin so editing the endpoint cannot leak it elsewhere.
  const encrypted = safeStorage.encryptString(
    JSON.stringify({ key: value.trim(), origin: new URL(baseUrl).origin })
  )
  atomicWrite('deepseek-credential.bin', encrypted)
}

export function removeApiKey(): void {
  if (existsSync(file('deepseek-credential.bin'))) unlinkSync(file('deepseek-credential.bin'))
}

export function readApiKey(baseUrl: string): string | null {
  if (!existsSync(file('deepseek-credential.bin'))) return null
  ensureEncryption()
  try {
    const value = JSON.parse(
      safeStorage.decryptString(readFileSync(file('deepseek-credential.bin')))
    )
    if (value.origin !== new URL(baseUrl).origin) {
      throw new ChatError('CREDENTIAL', 'API 地址已更换，请为新地址重新填写密钥。')
    }
    if (typeof value.key !== 'string' || !value.key) throw new Error('Invalid credential')
    return value.key
  } catch (error) {
    if (error instanceof ChatError) throw error
    throw new ChatError('CREDENTIAL', '无法解密密钥，请到设置中重新保存。')
  }
}

export function getChatStatus(config: ChatConfig): ChatStatus {
  try {
    return { config: { ...config }, hasKey: Boolean(readApiKey(config.baseUrl)) }
  } catch {
    return {
      config: { ...config },
      hasKey: false,
      credentialError: '密钥不可用，请重新保存；更换 API 域名后需要新的密钥。'
    }
  }
}
