/**
 * Subscription Types for JEXXXUS Empire
 */

export type SubscriptionTier = 'free' | 'devotee' | 'whale' | 'melchizedek';

export interface Subscription {
  id: string;
  userId: string;
  tier: SubscriptionTier;
  status: 'active' | 'canceled' | 'trialing' | 'past_due';
  currentPeriodStart: Date;
  currentPeriodEnd: Date;
  cancelAtPeriodEnd: boolean;
}

export interface TierConfig {
  id: SubscriptionTier;
  name: string;
  description: string;
  monthlyPrice: number;
  yearlyPrice: number;
  features: string[];
  limits: {
    messagesPerDay: number;
    imagesPerMonth: number;
    maxTokensPerRequest: number;
  };
}

export const TIER_CONFIGS: Record<string, TierConfig> = {
  devotee: {
    id: 'devotee' as SubscriptionTier,
    name: 'Devotee',
    description: 'Every JEXXXUS app, native AI, and unlimited vault power in one pass',
    monthlyPrice: 27,
    yearlyPrice: 270,
    features: [
      'Platform-native BLXCKCHAT AI across Web, Mini & CLI (no API keys needed)',
      'Agentic BLXCKBOOK tools: [BLXCKCHAT] messaging, message history, asset provenance & feed management',
      'Live reasoning & streaming across Grok, Venice, Gemini, OpenAI & Anthropic',
      'Call transcripts & AI Master Context Vault synthesis synced to BLXCKBOOK & NXT',
      '100% ad-free experience across JEXXXUS | TV, VEIL & Bible',
      'Unlimited BLXCKBOOK connections, journal entries & multi-party Group Calls',
      'Universal Hermes neural TTS voices synced across the ecosystem'
    ],
    limits: {
      messagesPerDay: -1,
      imagesPerMonth: -1,
      maxTokensPerRequest: 8192,
    },
    // Paddle Price IDs placeholders
    // monthlyPriceId: 'pri_01...',
    // annualPriceId: 'pri_01...'
  },
};

// Legacy export for backward compatibility
export const PRICING_TIERS = TIER_CONFIGS;

// Export helper function for webhook and other consumers
export function getTierById(tierId: string): SubscriptionTier {
  const validTiers: SubscriptionTier[] = ['free', 'devotee', 'whale', 'melchizedek'];
  return validTiers.includes(tierId as SubscriptionTier) 
    ? (tierId as SubscriptionTier) 
    : 'free';
}