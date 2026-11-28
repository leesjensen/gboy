// Recipe text helpers shared by the recipe page and cooking mode: splitting
// blocks into ingredient and direction columns, finding times to turn into
// timers, and scaling ingredient quantities. No React here, so it can be
// tested in Node.

// Splits a recipe into its ingredient and direction columns, keeping section
// headings ("Filling", "Topping") in place. A heading goes in the column of the
// lines it introduces, and step numbers restart after each heading.
export function recipeColumns(blocks) {
  const ingredientColumn = []
  const directionColumn = []
  let stepNumber = 0
  blocks.forEach((block, index) => {
    if (block.type === 'label') {
      const next = blocks.slice(index + 1).find((item) => item.type !== 'label')
      if (next?.type === 'ingredient') ingredientColumn.push(block)
      else {
        directionColumn.push(block)
        stepNumber = 0
      }
    } else if (block.type === 'ingredient') ingredientColumn.push(block)
    else if (block.type === 'step') directionColumn.push({ ...block, number: ++stepNumber })
    else directionColumn.push(block)
  })
  return { ingredientColumn, directionColumn }
}

const fractionGlyphs = { '½': 1 / 2, '¼': 1 / 4, '¾': 3 / 4, '⅓': 1 / 3, '⅔': 2 / 3, '⅛': 1 / 8, '⅜': 3 / 8, '⅝': 5 / 8, '⅞': 7 / 8 }
const glyphClass = '½¼¾⅓⅔⅛⅜⅝⅞'

// One amount: "2", "1.5", "½", "1½", "1 ½", "1/2", "1 1/2".
const amountPattern = `(?:\\d+(?:\\.\\d+)?(?:\\s*[${glyphClass}]|\\s+\\d+\\/\\d+)?|\\d+\\/\\d+|[${glyphClass}])`

export function parseAmount(text) {
  const value = text.trim()
  let match = value.match(/^(\d+)\s+(\d+)\/(\d+)$/)
  if (match) return Number(match[1]) + Number(match[2]) / Number(match[3])
  match = value.match(/^(\d+)\/(\d+)$/)
  if (match) return Number(match[1]) / Number(match[2])
  match = value.match(new RegExp(`^(\\d+(?:\\.\\d+)?)?\\s*([${glyphClass}])?$`))
  if (match && (match[1] || match[2])) return Number(match[1] || 0) + (match[2] ? fractionGlyphs[match[2]] : 0)
  return NaN
}

const niceFractions = [
  [0, ''], [1 / 8, '⅛'], [1 / 4, '¼'], [1 / 3, '⅓'], [3 / 8, '⅜'], [1 / 2, '½'],
  [5 / 8, '⅝'], [2 / 3, '⅔'], [3 / 4, '¾'], [7 / 8, '⅞'], [1, ''],
]

// 1.5 -> "1½", 0.333 -> "⅓", 2.97 -> "3". Large amounts round to halves.
export function formatAmount(value) {
  if (!Number.isFinite(value) || value <= 0) return ''
  if (value >= 10) {
    const rounded = Math.round(value * 2) / 2
    return Number.isInteger(rounded) ? String(rounded) : `${Math.floor(rounded)}½`
  }
  let whole = Math.floor(value)
  const [fraction, glyph] = niceFractions.reduce((best, item) =>
    Math.abs(value - whole - item[0]) < Math.abs(value - whole - best[0]) ? item : best)
  if (fraction === 1) whole += 1
  if (!whole) return glyph || formatAmount(1 / 8)
  return `${whole}${fraction === 1 ? '' : glyph}`
}

const leadingQuantity = new RegExp(`^(\\s*)(${amountPattern})(?:(\\s*(?:-|–|to)\\s*)(${amountPattern}))?(?=[\\s(a-zA-Z]|$)`)

// Scales the quantity (or range) at the start of an ingredient line.
// Returns { text, scaled } where scaled says whether a quantity was found.
export function scaleIngredient(text, factor) {
  const match = text.match(leadingQuantity)
  if (!match) return { text, scaled: false }
  const first = parseAmount(match[2])
  const second = match[4] ? parseAmount(match[4]) : null
  if (!Number.isFinite(first) || (match[4] && !Number.isFinite(second))) return { text, scaled: false }
  if (factor === 1) return { text, scaled: true }
  const amount = formatAmount(first * factor) + (match[4] ? `${match[3]}${formatAmount(second * factor)}` : '')
  return { text: match[1] + amount + text.slice(match[0].length), scaled: true }
}

// Times in directions ("bake 25-30 minutes", "1 hour 15 minutes", "an hour").
const numberWords = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, fifteen: 15, twenty: 20, thirty: 30, forty: 40, 'forty-five': 45, sixty: 60 }
const wordPattern = Object.keys(numberWords).sort((a, b) => b.length - a.length).join('|')
const timeAmount = `(?:${amountPattern}|${wordPattern}|half(?: an?)?)`
const unitPattern = '(hours?|hrs?|minutes?|mins?|seconds?|secs?)'
const unitSeconds = { h: 3600, m: 60, s: 1 }
// "2 more minutes" and "5 additional minutes" count too.
const durationPart = `(${timeAmount})(?:\\s*(?:-|–|to)\\s*(${timeAmount}))?\\s*(?:(?:more|additional|extra|longer)\\s+)?${unitPattern}\\b`
// Starts where a number or word starts (\\b alone misses "½").
const durationRegex = new RegExp(`(?<![\\w${glyphClass}])${durationPart}(?:\\s*(?:and\\s*)?${durationPart})?`, 'gi')

function amountValue(text) {
  const lower = text.toLowerCase().trim()
  if (/^half( an?)?$/.test(lower)) return 0.5
  if (lower in numberWords) return numberWords[lower]
  return parseAmount(lower)
}

function partSeconds(amount, unit) {
  const value = amountValue(amount)
  return Number.isFinite(value) ? value * unitSeconds[unit[0].toLowerCase()] : NaN
}

// Finds durations in a line of directions. Each match has the matched text,
// its position, and seconds (a range uses its low end: "25-30 minutes" starts
// a 25-minute timer, since checking early is safer than late).
export function findDurations(text) {
  const found = []
  for (const match of text.matchAll(durationRegex)) {
    let seconds = partSeconds(match[1], match[3])
    if (match[6]) seconds += partSeconds(match[4], match[6])
    if (!Number.isFinite(seconds) || seconds < 1 || seconds > 48 * 3600) continue
    found.push({ text: match[0], index: match.index, seconds: Math.round(seconds) })
  }
  return found
}

export function formatClock(totalSeconds) {
  const seconds = Math.max(0, Math.ceil(totalSeconds))
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  const rest = String(seconds % 60).padStart(2, '0')
  return hours ? `${hours}:${String(minutes).padStart(2, '0')}:${rest}` : `${minutes}:${rest}`
}
