// ─────────────────────────────────────────────────────────────
// ORBIT Intelligence — Public API
// ─────────────────────────────────────────────────────────────

export { runIntelligence, DEFAULT_INTELLIGENCE_CONFIG } from './engine';
export {
  PROFILE_CAPABILITY_MATRIX,
  ProfileCapabilityError,
  getProfileCapabilities,
  hasProfileCapability,
  assertProfileCapability,
} from './capabilities';
export type { OrbitProfile, ProfileCapability, ProfileCapabilityMap } from './capabilities';
export type {
  IntelligenceConfig,
  IntelligenceResult,
  IntelligenceContext,
  PriorityRecommendation,
  RiskAlert,
  Recommendation,
  AttentionLevel,
  PriorityClass,
  RiskType,
  RecommendationOrigin,
} from './types';
