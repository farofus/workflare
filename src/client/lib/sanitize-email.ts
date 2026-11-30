import DOMPurify from 'dompurify'

export interface SanitizedEmailResult {
  srcDoc: string
  blockedRemoteCount: number
}

function isRemoteUrl(value: string): boolean {
  const trimmed = value.trim().toLowerCase()
  return trimmed.startsWith('http://') || trimmed.startsWith('https://') || trimmed.startsWith('//')
}

export function buildSandboxedEmailDocument(rawHtml: string, options: {allowRemoteImages: boolean; theme: 'dark' | 'light'}): SanitizedEmailResult {
  let blockedRemoteCount = 0

  const parser = new DOMParser()
  const doc = parser.parseFromString(rawHtml, 'text/html')

  for (const el of doc.querySelectorAll('script, iframe, object, embed, form, meta, base, link')) {
    el.remove()
  }

  if (!options.allowRemoteImages) {
    for (const img of doc.querySelectorAll('img')) {
      const src = img.getAttribute('src') ?? ''
      const srcset = img.getAttribute('srcset') ?? ''
      if (isRemoteUrl(src) || srcset.length > 0) {
        blockedRemoteCount += 1
        img.removeAttribute('src')
        img.removeAttribute('srcset')
        img.setAttribute('alt', img.getAttribute('alt') || '[Remote image blocked]')
      }
    }

    for (const styled of doc.querySelectorAll('[style]')) {
      const styleVal = styled.getAttribute('style') ?? ''
      if (/url\s*\(\s*['"]?(https?:)?\/\//i.test(styleVal)) {
        blockedRemoteCount += 1
        styled.setAttribute('style', styleVal.replace(/url\s*\([^)]+\)/gi, 'none'))
      }
    }
  }

  const cleanFragment = DOMPurify.sanitize(doc.body.innerHTML, {
    FORBID_TAGS: ['script', 'iframe', 'object', 'embed', 'form', 'input', 'button', 'meta', 'base', 'link'],
    FORBID_ATTR: ['onerror', 'onload', 'onclick', 'onmouseover', 'onfocus', 'onmouseenter'],
  })

  const withSafeLinks = cleanFragment.replace(/<a\b/gi, '<a target="_blank" rel="noopener noreferrer" ')

  const bg = options.theme === 'dark' ? '#16171b' : '#ffffff'
  const fg = options.theme === 'dark' ? '#e4e4e7' : '#18181b'
  const linkColor = options.theme === 'dark' ? '#60a5fa' : '#2563eb'
  const quoteBorder = options.theme === 'dark' ? '#3f3f46' : '#d4d4d8'
  const imgCsp = options.allowRemoteImages ? 'img-src data: cid: https: http:;' : 'img-src data: cid:;'

  const srcDoc = `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; ${imgCsp}" />
<style>
  html, body {
    margin: 0;
    padding: 0;
    background: ${bg};
    color: ${fg};
    font-family: -apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", sans-serif;
    font-size: 14px;
    line-height: 1.65;
    word-break: break-word;
    overflow-x: auto;
  }
  body {
    padding: 2px 0 8px 0;
  }
  a { color: ${linkColor}; text-decoration: none; }
  a:hover { text-decoration: underline; }
  img { max-width: 100%; height: auto; border-radius: 6px; }
  blockquote {
    margin: 10px 0;
    padding-left: 12px;
    border-left: 3px solid ${quoteBorder};
    opacity: 0.82;
  }
  pre, code {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 12.5px;
  }
  table { max-width: 100%; }
</style>
</head>
<body>${withSafeLinks}</body>
</html>`

  return {srcDoc, blockedRemoteCount}
}
