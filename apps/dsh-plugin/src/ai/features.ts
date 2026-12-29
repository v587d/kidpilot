/** Registry of AI features available in this KidPilot build. @module */
import { examTypesetFeature } from './exam-typeset.js'
import { masteryFeature } from './mastery.js'
import { materialParseFeature } from './material-parse.js'
import { reviewPlanFeature } from './review-plan.js'
import { solutionFeature } from './solution.js'
import { topicExplainFeature } from './topic-explain.js'
import { topicsFeature } from './topics.js'
import { tutorFeature } from './tutor.js'
import { variantFeature } from './variant.js'
import type { AiFeatureDefinition } from './feature.js'

/** Feature registry keyed by feature id; each feature owns one workspace. */
export const AI_FEATURES: Record<string, AiFeatureDefinition> = {
  [examTypesetFeature.id]: examTypesetFeature,
  [variantFeature.id]: variantFeature,
  [tutorFeature.id]: tutorFeature,
  [topicsFeature.id]: topicsFeature,
  [topicExplainFeature.id]: topicExplainFeature,
  [masteryFeature.id]: masteryFeature,
  [solutionFeature.id]: solutionFeature,
  [reviewPlanFeature.id]: reviewPlanFeature,
  [materialParseFeature.id]: materialParseFeature,
}
