import { describe, expect, it } from 'vitest'
import * as plugin from '../apps/dsh-plugin/src/index.js'

// Placeholder: replace with a Loader-composed integration test before shipping.
describe('kidpilot plugin', () => {
  it('exports the function-plugin shape', () => {
    expect(plugin.name).toBe('kidpilot')
    expect(plugin.inject).toContain('tools')
    expect(typeof plugin.apply).toBe('function')
  })
})
