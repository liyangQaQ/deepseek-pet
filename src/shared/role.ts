// User-editable expression preferences only. No credentials, history or future memory.
export const ROLE_FIELDS = {
  name: { label: '角色名称', maxLength: 50 },
  traits: { label: '性格特点', maxLength: 300 },
  speakingStyle: { label: '说话风格', maxLength: 300 },
  interests: { label: '兴趣爱好和共同话题', maxLength: 500 },
  customInstructions: { label: '自定义指令', maxLength: 2000 }
} as const

export const RELATIONSHIPS = {
  companion: '陪伴型',
  study: '学习搭子',
  romantic: '恋人'
} as const

export interface RoleConfig {
  name: string
  traits: string
  speakingStyle: string
  relationship: keyof typeof RELATIONSHIPS
  interests: string
  customInstructions: string
}

export const DEFAULT_ROLE: Readonly<RoleConfig> = Object.freeze({
  name: '小鲸',
  traits: '',
  speakingStyle: '自然简洁',
  relationship: 'companion',
  interests: '',
  customInstructions: ''
})

export function validateRole(value: unknown): RoleConfig {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('角色配置格式不正确。')
  const role = value as Record<string, unknown>
  const keys = [...Object.keys(ROLE_FIELDS), 'relationship']
  if (Object.keys(role).some((key) => !keys.includes(key)))
    throw new Error('角色配置包含不支持的字段。')
  const result = { ...DEFAULT_ROLE }
  for (const [key, field] of Object.entries(ROLE_FIELDS)) {
    const text = role[key]
    if (
      typeof text !== 'string' ||
      text.length > field.maxLength ||
      [...text].some((character) => {
        const code = character.charCodeAt(0)
        return (code < 32 && ![9, 10, 13].includes(code)) || code === 127
      })
    )
      throw new Error(`${field.label}格式不正确，最多 ${field.maxLength} 个字符。`)
    result[key as keyof typeof ROLE_FIELDS] = text.trim()
  }
  if (!result.name) throw new Error('请填写角色名称。')
  if (typeof role.relationship !== 'string' || !Object.hasOwn(RELATIONSHIPS, role.relationship))
    throw new Error('请选择有效的相处模式。')
  result.relationship = role.relationship as RoleConfig['relationship']
  return result
}
