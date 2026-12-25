/** Registry of AI features available in this KidPilot build. @module */
import { examTypesetFeature } from './exam-typeset.js'
import type { AiFeatureDefinition } from './feature.js'

/** Feature registry keyed by feature id; each feature owns one workspace. */
export const AI_FEATURES: Record<string, AiFeatureDefinition> = {
  [examTypesetFeature.id]: examTypesetFeature,
}
