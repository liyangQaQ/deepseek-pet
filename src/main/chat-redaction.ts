// Best-effort credential filtering before persistence and model dispatch.
// Never keep an unredacted side copy or include matched values in errors/logs.
export function redactChatCredentials(text: string, knownKey: string | null): string {
  const hidden = (secret: string): string =>
    secret.length >= '[凭证已隐藏]'.length ? '[凭证已隐藏]' : '*'.repeat(secret.length)
  let result = knownKey ? text.split(knownKey).join('[凭证已隐藏]') : text
  result = result.replace(/\bsk-[a-zA-Z0-9_-]{8,}\b/g, '[凭证已隐藏]')
  result = result.replace(
    /((?:api[ _-]?key|password|passwd|密码|密钥|口令)\s*[:：=]\s*)([^\s，。；;]+)/gi,
    (_match, label: string, secret: string) => label + hidden(secret)
  )
  result = result.replace(/\bBearer\s+[a-zA-Z0-9._~+/-]{8,}=*/gi, 'Bearer [凭证已隐藏]')
  return result
}
