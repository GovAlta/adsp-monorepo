export function hasAudience({ aud }: { aud?: string | string[] }, audience: string): boolean {
  return Array.isArray(aud) ? aud.includes(audience) : aud === audience;
}
