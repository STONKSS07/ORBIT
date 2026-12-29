// ─────────────────────────────────────────────────────────────
// ORBIT Intelligence — Profile capability policy
// Central source of truth for profile-level feature access.
// ─────────────────────────────────────────────────────────────

export type OrbitProfile = 'essential' | 'intelligent' | 'advanced';

export type ProfileCapability =
  | 'deterministicIntelligence'
  | 'intelligenceTab'
  | 'proactiveNotifications'
  | 'assistant'
  | 'aiProviders'
  | 'persistentMemory'
  | 'advancedRelations'
  | 'voiceInput'
  | 'voiceOutput'
  | 'automations';

export type ProfileCapabilityMap = Readonly<Record<ProfileCapability, boolean>>;

const ESSENTIAL: ProfileCapabilityMap = Object.freeze({
  deterministicIntelligence: false,
  intelligenceTab: false,
  proactiveNotifications: false,
  assistant: false,
  aiProviders: false,
  persistentMemory: false,
  advancedRelations: false,
  voiceInput: false,
  voiceOutput: false,
  automations: false,
});

const INTELLIGENT: ProfileCapabilityMap = Object.freeze({
  ...ESSENTIAL,
  deterministicIntelligence: true,
  intelligenceTab: true,
  proactiveNotifications: true,
});

const ADVANCED: ProfileCapabilityMap = Object.freeze({
  ...INTELLIGENT,
  intelligenceTab: false,
  assistant: true,
  aiProviders: true,
  persistentMemory: true,
  advancedRelations: true,
  voiceInput: true,
  voiceOutput: true,
  automations: true,
});

export const PROFILE_CAPABILITY_MATRIX: Readonly<Record<OrbitProfile, ProfileCapabilityMap>> =
  Object.freeze({
    essential: ESSENTIAL,
    intelligent: INTELLIGENT,
    advanced: ADVANCED,
  });

export function getProfileCapabilities(profile: OrbitProfile): ProfileCapabilityMap {
  return PROFILE_CAPABILITY_MATRIX[profile] ?? ESSENTIAL;
}

export function hasProfileCapability(
  profile: OrbitProfile,
  capability: ProfileCapability
): boolean {
  return getProfileCapabilities(profile)[capability] === true;
}

export class ProfileCapabilityError extends Error {
  readonly code = 'ORBIT_PROFILE_CAPABILITY_DENIED';

  constructor(
    readonly profile: OrbitProfile,
    readonly capability: ProfileCapability
  ) {
    super(`Profile "${profile}" does not have capability "${capability}".`);
    this.name = 'ProfileCapabilityError';
  }
}

/** Enforce profile access inside services/Core, not only in the UI. */
export function assertProfileCapability(
  profile: OrbitProfile,
  capability: ProfileCapability
): void {
  if (!hasProfileCapability(profile, capability)) {
    throw new ProfileCapabilityError(profile, capability);
  }
}
