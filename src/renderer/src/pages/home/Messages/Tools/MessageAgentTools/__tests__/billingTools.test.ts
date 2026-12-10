import { describe, expect, it } from 'vitest'

import { isMediaGenerationBillingToolName } from '../billingTools'
import { extractMediaGenerationBillingSummary, sumMediaGenerationBillingSummaries } from '../mediaGenerationBilling'

describe('voice clone billing badges', () => {
  it.each([
    ['clone_voice', undefined],
    ['clone_voice', 'voice-library'],
    ['mcp__voice-library__clone_voice', undefined],
    ['mcp__vectcut__voice-library__clone_voice', undefined],
    ['voice-library:clone_voice', undefined]
  ])('includes %s in tool and group billing', (toolName, serverName) => {
    expect(isMediaGenerationBillingToolName(toolName, serverName)).toBe(true)
  })

  it.each(['search_voices', 'get_voice', 'list_voices', 'delete_voice'])('excludes voice library operation %s', (toolName) => {
    expect(isMediaGenerationBillingToolName(toolName, 'voice-library')).toBe(false)
    expect(isMediaGenerationBillingToolName(`mcp__vectcut__voice-library__${toolName}`)).toBe(false)
  })

  it('does not classify an unrelated server clone tool as billable', () => {
    expect(isMediaGenerationBillingToolName('clone_voice', 'custom-server')).toBe(false)
  })

  it('includes returned clone consumption in group totals without treating slot metadata as points', () => {
    const tools = [
      {
        name: 'mcp__vectcut__voice-library__clone_voice',
        output: { content: [{ type: 'text', text: JSON.stringify({
          provider: 'vectcut', action: 'clone_voice', voice_id: 'cloned-voice', consume: 12
        }) }] }
      },
      {
        name: 'mcp__vectcut__voice-library__search_voices',
        output: { consume: 99 }
      }
    ]
    const outputs = tools
      .filter((tool) => isMediaGenerationBillingToolName(tool.name))
      .map((tool) => tool.output)

    expect(outputs.map(extractMediaGenerationBillingSummary)).toEqual([{ totalConsumedPoints: 12, displayText: '12.00' }])
    expect(sumMediaGenerationBillingSummaries(outputs)).toEqual({ totalConsumedPoints: 12, displayText: '12.00' })
    expect(extractMediaGenerationBillingSummary({
      action: 'clone_voice', membership_slots: { used_slots: 1, remaining_slots: 2 }
    })).toBeNull()
  })
})
