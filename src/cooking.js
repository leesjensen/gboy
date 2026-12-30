// Recipe text helpers shared by the recipe page and cooking mode: splitting
// blocks into ingredient and direction columns, finding times to turn into
// timers, and scaling ingredient quantities. No React here, so it can be
// tested in Node.

// Splits a recipe into its ingredient and direction columns, keeping section
// headings ("Filling", "Topping") in place. A heading goes in the column of the
// lines it introduces, and step numbers restart after each heading.
// Yield ("Serves 4") and time ("Total time: 1 hour") lines show at the top of
// a recipe, not in its columns. Older copies (offline downloads made before
// the split) have one "meta" type for both; a line that gives both is a yield.
export const infoTypes = ['yield', 'time', 'meta']
export const isInfoBlock = (block) => infoTypes.includes(block.type)
export function infoType(block) {
  if (block.type !== 'meta') return block.type
  return /\b(serves|servings?|makes|yields?)\b/i.test(block.text) ? 'yield' : 'time'
}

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

// Serving sizes offered in cooking mode and when adding to the shopping cart.
export const scales = [
  { value: 0.5, label: '½×' },
  { value: 1, label: '1×' },
  { value: 1.5, label: '1½×' },
  { value: 2, label: '2×' },
  { value: 3, label: '3×' },
]

export const scaleLabel = (value) => scales.find((option) => option.value === value)?.label || `${value}×`

// Scales the quantity (or range) at the start of an ingredient line.
// Returns { text, scaled } where scaled says whether a quantity was found.
export function scaleIngredient(text, factor) {
  const match = text.match(leadingQuantity)
  if (!match) return { text, scaled: false }
  const first = parseAmount(match[2])
  const second = match[4] ? parseAmount(match[4]) : null
  if (!Number.isFinite(first) || (match[4] && !Number.isFinite(second))) return { text, scaled: false }
  if (factor === 1) return { text, scaled: true }
  // "1-1/2 teaspoons" is one and a half, not a range from 1 down to ½.
  if (match[4] && match[3] === '-' && Number.isInteger(first) && second < 1) {
    return { text: match[1] + formatAmount((first + second) * factor) + text.slice(match[0].length), scaled: true }
  }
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

// Which ingredients a direction line uses, by name ("Beat butter and brown
// sugar" uses "½ cup butter, softened" and "1 cup brown sugar"). Each
// ingredient is reduced to its name words (no amounts, units, prep words or
// notes); it matches when the step names it in full or by its last word
// ("2 large eggs" -> "egg"). When the step says "brown sugar", plain-"sugar"
// matches of other sugars are dropped.
const ingredientNoise = new Set(`
  cup cups c tsp teaspoon teaspoons tbsp tablespoon tablespoons tbs oz ounce ounces lb lbs pound pounds pkg pkgs
  package packages can cans jar jars box boxes bag bags bottle carton container envelope clove cloves stick sticks
  pinch dash dashes quart quarts qt pint pints pt gallon gal liter ml gram grams g kg slice slices piece pieces
  bunch bunches head heads sprig sprigs stalk stalks whole large medium small big lg sm med size sized
  chopped diced minced sliced grated shredded melted softened beaten divided fresh freshly frozen dried cooked
  uncooked packed sifted finely coarsely thinly thick thin peeled seeded cubed crushed drained rinsed optional
  room temperature cold warm hot about plus more for of the a an to taste and or with into in inch inches cut
  lightly well firmly extra heaping level scant approximately approx each other few several some any your
  halved quartered torn trimmed toasted roasted mashed pureed prepared canned undrained boiling lukewarm
  separated at least up as needed desired if like such ready made store bought homemade box mix see below above
`.trim().split(/\s+/))

function singular(word) {
  if (word.endsWith('ies') && word.length > 4) return `${word.slice(0, -3)}y`
  if (/(oes|ches|shes|xes)$/.test(word)) return word.slice(0, -2)
  if (word.endsWith('s') && !word.endsWith('ss') && word.length > 3) return word.slice(0, -1)
  return word
}

function nameWords(text) {
  return text.toLowerCase().replace(/[^a-z]+/g, ' ').trim().split(' ').filter(Boolean).map(singular)
}

// "1 (8 oz.) pkg. cream cheese, softened" -> [["cream", "cheese"]];
// "salt and pepper to taste" -> [["salt"], ["pepper"]].
export function ingredientNames(text) {
  const core = text
    .replace(/\([^)]*\)/g, ' ')
    .split(/[,;]| - | – /)[0]
    .replace(/\b(to taste|for (?:garnish|serving|dusting|greasing|frying)|or more|as needed)\b/gi, ' ')
  return core
    .split(/\s+(?:and|or|&)\s+|\//)
    .map((part) => nameWords(part).filter((word) => word.length > 2 && !ingredientNoise.has(word)))
    .filter((words) => words.length)
}

function stepMatches(blocks, stepText) {
  const step = ` ${nameWords(stepText).join(' ')} `
  const has = (words) => step.includes(` ${words.join(' ')} `)
  const matches = []
  blocks.forEach((block, index) => {
    if (block.type !== 'ingredient') return
    let best = 0
    let head = ''
    for (const words of ingredientNames(block.text)) {
      const last = words[words.length - 1]
      const level = words.length > 1 && has(words) ? 2 : has([last]) ? 1 : 0
      if (level > best) {
        best = level
        head = last
      }
    }
    if (best) matches.push({ index, level: best, head })
  })
  // Keep "sugar" matches only if no ingredient matched "brown sugar" in full.
  const exact = new Set(matches.filter((item) => item.level === 2).map((item) => item.head))
  return matches.filter((item) => item.level === 2 || !exact.has(item.head))
}

// Returns the indexes (into blocks) of the ingredients the step uses.
export function ingredientsForStep(blocks, stepText) {
  return stepMatches(blocks, stepText).map((item) => item.index)
}

// The ingredient section ("Sauce") a step belongs to, from its directions
// heading or a lead-in like "FOR THE SAUCE:". Returns a Set of indexes, null
// when the step names a part with no ingredient section ("TO BAKE:"), or
// undefined when the step doesn't say (it continues the previous section).
function sectionFor(groups, step) {
  const lead = step.text.match(/^\s*(?:\d+\.\s*)?(?:for|to make|make)?\s*(?:the\s+)?([a-z][a-z' -]{1,30}):/i)
  const name = step.section || lead?.[1]
  if (!name) return undefined
  const words = new Set(nameWords(name))
  const group = groups.find((item) => nameWords(item.label).some((word) => words.has(word)))
  return group ? group.indexes : null
}

// Ingredients for every step of a recipe, in order. steps: [{ text, section }].
// Understands ingredient sections ("Dough", "Sauce": the salt in the sauce
// step is the sauce's salt), "all ingredients" (every one in the section),
// "remaining ingredients" (the ones no earlier step used) and "except the
// pecans" (those are left out).
export function ingredientsForSteps(blocks, steps) {
  const all = blocks.flatMap((block, index) => (block.type === 'ingredient' ? [index] : []))
  const groups = []
  blocks.forEach((block, index) => {
    if (block.type === 'label') groups.push({ label: block.text, indexes: new Set() })
    else if (block.type === 'ingredient' && groups.length) groups[groups.length - 1].indexes.add(index)
  })
  const used = new Set()
  let active = null
  return steps.map((step) => {
    const section = sectionFor(groups, step)
    if (section !== undefined) active = section
    const [main, except = ''] = step.text.split(/\b(?:except|but not|other than)\b/i)
    const scope = active ? all.filter((index) => active.has(index)) : all
    let found
    if (/\b(?:all|all of the|all the|combine) ingredients\b/i.test(main)) found = scope
    else if (/\b(?:remaining|rest of the|other) ingredients\b/i.test(main)) found = scope.filter((index) => !used.has(index))
    else {
      const matches = stepMatches(blocks, main)
      // In a section, an ingredient from elsewhere counts only if the
      // section has nothing by that name.
      const inside = new Set(matches.filter((item) => !active || active.has(item.index)).map((item) => item.head))
      found = matches.filter((item) => !active || active.has(item.index) || !inside.has(item.head)).map((item) => item.index)
    }
    if (except) {
      const left = new Set(ingredientsForStep(blocks, except.split(/[.;]/)[0]))
      found = found.filter((index) => !left.has(index))
    }
    found.forEach((index) => used.add(index))
    return found
  })
}
