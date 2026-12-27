import type { LogoCandidate } from './types'

const SIZE = 1024 // the longer side, large enough for a graphic

/** An SVG logo as a PNG, because the image model takes no SVG. Drawn as an image, so nothing inside the
 * file can run or load. Null when the browser cannot draw it. */
export async function svgToPng(candidate: LogoCandidate): Promise<LogoCandidate | null> {
  try {
    const source = await (await fetch(candidate.previewDataUrl)).text()
    const svg = new DOMParser().parseFromString(source, 'image/svg+xml').documentElement
    if (svg.nodeName.toLowerCase() !== 'svg') return null
    const box = svg.getAttribute('viewBox')?.trim().split(/[\s,]+/).map(Number)
    const w = box?.[2] || parseFloat(svg.getAttribute('width') ?? '')
    const h = box?.[3] || parseFloat(svg.getAttribute('height') ?? '')
    if (!(w > 0) || !(h > 0)) return null
    if (!box) svg.setAttribute('viewBox', `0 0 ${w} ${h}`)
    const scale = SIZE / Math.max(w, h)
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(w * scale))
    canvas.height = Math.max(1, Math.round(h * scale))
    // Some browsers draw nothing without a size on the file itself.
    svg.setAttribute('width', String(canvas.width))
    svg.setAttribute('height', String(canvas.height))
    const image = new Image()
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(svg))}`
    await image.decode()
    canvas.getContext('2d')!.drawImage(image, 0, 0)
    return { ...candidate, previewDataUrl: canvas.toDataURL('image/png'), mimeType: 'image/png' }
  } catch {
    return null
  }
}
