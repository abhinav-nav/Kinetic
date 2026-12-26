// Keep this check independent of the Sarvam client. Evidence can be reviewed
// offline and a valid archive checksum says nothing about the speaker's intent.
import { deniedSlot, mentioned, opposite, other, scopeIssue, type Command, type Task } from './domain.ts'

const normalize = (text:string) => text.normalize('NFC').toLowerCase()
const word = /[\p{L}\p{M}\p{N}]/u

// Like the live parser, allow changes of case, outer whitespace and punctuation
// around a quote. Preserve internal spacing and punctuation. Inspect all matches,
// including a valid word later in a sentence containing an invalid substring.
function literal(text:string, quote:string) {
  if (!/\p{L}/u.test(quote)) return false
  for (let i=text.indexOf(quote);i>=0;i=text.indexOf(quote,i+1)) {
    // Inspect code points instead of UTF-16 halves at each boundary.
    const before = Array.from(text.slice(0,i)).at(-1) ?? ''
    const after = Array.from(text.slice(i+quote.length))[0] ?? ''
    if (!word.test(before) && !word.test(after)) return true
  }
  return false
}

function conflicts(colors:ReturnType<typeof mentioned>,task:Task) {
  return colors.includes(other(task.object)) && !colors.includes(task.object) ||
    colors.includes(opposite(task.bin)) && !colors.includes(task.bin)
}

/**
 * Return a safe, transcript-free reason to hold the take. Null means no
 * specific conflict was found. It does not authenticate the command or imply
 * that a model ran. Optional translations, confidence scores and unaligned
 * provider words are not substitutes for the original instruction.
 */
export function instructionConflict(cmd:Command):string|null {
  if (cmd.check && cmd.check.choice!=='supported')
    return 'The speech check did not support this instruction.'
  const text = normalize(cmd.text)
  const issue = scopeIssue(text)
  if (issue) return issue
  const {task,evidence} = cmd
  if (!task) return null
  if (!text.trim()) return 'The submitted instruction is empty.'
  const colors = mentioned(text)
  if (deniedSlot(text,task) || conflicts(colors,task))
    return 'The submitted block or destination conflicts with the instruction.'

  // Resolve an explicit replacement only for a slot restated after the last
  // correction. “Red to blue, sorry, gold” leaves the block unchanged.
  const last = text.split(/\b(?:sorry|i\s+mean)\b/u).at(-1)!
  if (last!==text && !scopeIssue(last) && conflicts(mentioned(last),task))
    return 'The submitted transfer conflicts with the final correction.'

  // Older records can omit extraction evidence. A claimed pair follows the
  // provider's objectQuote, binQuote order even when the bin is spoken first.
  if (!evidence?.length) return null
  if (evidence.length!==2) return 'The instruction needs both quoted source phrases.'
  for (const [i,expected] of [task.object,task.bin].entries()) {
    const quote = normalize(evidence[i].trim())
    if (!literal(text,quote)) return 'A quoted source phrase is absent or cuts through a word.'
    const quoted = mentioned(quote)
    // A literal regional phrase can fall outside the local color vocabulary.
    // Require the corresponding known label whenever we can check that slot.
    if (!quoted.includes(expected) && (quoted.length || colors.includes(expected)))
      return 'A quoted source phrase does not match its block or destination.'
  }
  return null
}
