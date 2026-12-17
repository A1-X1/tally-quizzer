/** Content Security Policy for the renderer. Shared by the protocol handler and the build. */
export const CSP = [
  "default-src 'none'",
  "script-src 'self'",
  // KaTeX writes inline style attributes for glyph positioning.
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self'",
    // Quiz images: bundled ones arrive as data: URLs; a CSV may also point at a web address.
  "img-src 'self' data: https: http:",
  "connect-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "object-src 'none'"
].join('; ')
