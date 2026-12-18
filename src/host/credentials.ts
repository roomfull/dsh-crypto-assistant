const mask = '[已隐藏]'
const logSecrets =
  /((?:\b|[?&])(?:access_token|refresh_token|code_verifier|x-amz-(?:signature|credential|security-token)|x-goog-(?:signature|credential)|awsaccesskeyid|key-pair-id|signature|sig)\s*[:=]\s*)[^&#\s"'<>,}]+/gi

export function sanitizeMessage(
  s: string,
  known: readonly (string | undefined)[] = [],
  forLog = false,
): string {
  let text = s
  for (const secret of known)
    if (typeof secret === 'string' && secret) {
      text = text.replaceAll(secret, mask)
      if (/[^a-zA-Z0-9._~-]/.test(secret))
        text = text.replaceAll(encodeURIComponent(Buffer.from(secret).toString('utf8')), mask)
    }
  text = text
    .replace(/-----BEGIN ([A-Z0-9 ]*PRIVATE KEY)-----[\s\S]*?-----END \1-----/g, mask)
    .replace(/^(\s*(?:set-cookie|cookie|x-mbx-apikey)\s*:\s*)[^\r\n]+/gim, '$1' + mask)
    .replace(/(\b(?:Bearer|(?:proxy-)?authorization\s*[:=]\s*Basic)[ \t]+)[a-z\d._~+/=-]+/gi, '$1' + mask)
    .replace(/(\bhttps?:\/\/[^\s/@:]+:)[^/\s@]+@/gi, '$1' + mask + '@')
    .replace(/(\/(?:oauth2?\/)?callback\?[^\s"'<>#]*?\bcode=)[^&#\s"'<>]+/gi, '$1' + mask)
    .replace(
      /(\bhttps?:\/\/(?:api\.day\.app|[^/\s"'<>]*bark[^/\s"'<>]*)\/)(?!push\b|ping\b|healthz\b)[A-Za-z0-9_-]{12,128}(?=[/?#\s"'<>]|$)/gi,
      '$1' + mask,
    )
  return forLog ? text.replace(logSecrets, '$1' + mask) : text
}

// Serialize the provider's reply or error for diagnostics and logs only.
export function errorText(value: unknown, known: readonly (string | undefined)[] = []): string {
  if (typeof value === 'string') return sanitizeMessage(value, known, true)
  const ancestors: object[] = []
  const errors = new WeakMap<Error, object>()
  return (
    JSON.stringify(value, function (_k, v) {
      if (typeof v === 'string') return sanitizeMessage(v, known, true)
      if (typeof v === 'bigint') return String(v)
      if (v && typeof v === 'object') {
        while (ancestors.length && ancestors.at(-1) !== this) ancestors.pop()
        if (ancestors.includes(v)) return '[循环引用]'
        if (v instanceof Error) {
          const e = v as Error & { code?: unknown; data?: unknown; response?: { data?: unknown } }
          if (!errors.has(e))
            errors.set(e, {
              message: e.message,
              code: e.code,
              data: e.data ?? e.response?.data,
              cause: e.cause,
            })
          v = errors.get(e)
          if (ancestors.includes(v)) return '[循环引用]'
        }
        ancestors.push(v)
      }
      return v
    }) ?? String(value)
  )
}
