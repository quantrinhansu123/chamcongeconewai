export type Box = { left: number; top: number; right: number; bottom: number }

// Geometric continuity only schedules checks. The server always owns identity and liveness.
export function sameTracks(previous: Box[], current: Box[]) {
  if (!previous.length || previous.length !== current.length) return false
  const free = new Set(current)
  for (const a of previous) {
    const match = [...free].find(b => {
      const area = (r: Box) => (r.right - r.left) * (r.bottom - r.top)
      const overlap = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left))
        * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top))
      return overlap > 0.55 * (area(a) + area(b) - overlap)
    })
    if (!match) return false
    free.delete(match)
  }
  return true
}

export function nextProbe(boxes: Box[] | null, sent: Box[], motion: number, identified: boolean, wasEmpty = false) {
  // A missing detector is different from a confirmed empty scene. Slow the fallback
  // only after the server has also seen no faces. Movement wakes it immediately.
  if (boxes === null) {
    if (wasEmpty) return motion < 2 ? 30000 : 2000
    return identified ? (motion < 1.5 ? 3000 : 1000) : 1500
  }
  if (!boxes.length) return motion < 3.5 ? Infinity : 2500
  if (!sameTracks(sent, boxes) || motion >= 12) return 0
  if (!identified) return motion < 3.5 ? 3000 : 900
  return motion < 3.5 ? 12000 : 1500
}

// Compare detail in a small crop, penalizing extreme exposure. Never persist the sample.
export function frameQuality(pixels: Uint8ClampedArray, width: number) {
  let score = 0
  for (let i = width * 4; i < pixels.length; i += 4) {
    const y = pixels[i + 1]
    if (y < 25 || y > 235) score -= 16
    else score += Math.abs(y - pixels[i - width * 4 + 1]) + Math.abs(y - pixels[i - 3])
  }
  return score / pixels.length
}
