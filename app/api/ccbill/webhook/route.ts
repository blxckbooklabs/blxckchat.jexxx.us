// Sacred CCBill Webhook Handler
// Processes adult-friendly payment notifications for the divine empire

import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { clerkClient } from "@clerk/nextjs/server";
import { TIER_CONFIGS, SubscriptionTier } from "@/types/subscription";

/**
 * CCBill Webhook Event Types
 */
interface CCBillWebhookPayload {
  event_type: string;
  data: {
    customer_id?: string;
    subscription_id?: string;
    formName?: string;
    price?: string;
    currencyCode?: string;
    custom1?: string; // Our user ID
    subscriptionStatus?: string;
    nextBillDate?: string;
    cancelDate?: string;
  };
  timestamp: string;
}

/**
 * Maps CCBill form names to our tier IDs
 */
function mapCCBillFormToTier(formName: string): SubscriptionTier {
  const mapping: Record<string, SubscriptionTier> = {
    '284ccbill_mistress': 'devotee',
    '284ccbill_concu': 'whale',
    '284ccbill_midwife': 'melchizedek'
  };
  return mapping[formName] || 'free';
}

/**
 * Maps CCBill subscription status to our status
 */
function mapCCBillStatus(status: string): string {
  const mapping: Record<string, string> = {
    'active': 'active',
    'canceled': 'canceled',
    'expired': 'canceled',
    'suspended': 'past_due'
  };
  return mapping[status] || 'unknown';
}

/**
 * Verifies CCBill webhook HMAC-SHA256 signature in constant time.
 * Fails closed whenever CCBILL_WEBHOOK_SECRET is not configured.
 */
function verifyCCBillWebhook(body: string, signature: string | null): { ok: boolean; configured: boolean } {
  const secret = process.env.CCBILL_WEBHOOK_SECRET?.trim();
  if (!secret) {
    return { ok: false, configured: false };
  }
  if (!signature) {
    return { ok: false, configured: true };
  }

  const provided = signature.trim().replace(/^sha256=/i, "");
  if (!provided) {
    return { ok: false, configured: true };
  }

  const expectedHex = crypto.createHmac("sha256", secret).update(body, "utf8").digest("hex");
  const expectedBuf = Buffer.from(expectedHex, "utf8");
  const providedBuf = Buffer.from(provided.toLowerCase(), "utf8");

  if (expectedBuf.length !== providedBuf.length) {
    return { ok: false, configured: true };
  }

  return {
    ok: crypto.timingSafeEqual(expectedBuf, providedBuf),
    configured: true,
  };
}

const MAX_REPLAY_WINDOW_MS = 5 * 60 * 1000;

function isFreshTimestamp(rawTimestamp: unknown): boolean {
  if (typeof rawTimestamp !== "string" || !rawTimestamp.trim()) return true;
  const parsed = Date.parse(rawTimestamp);
  if (!Number.isFinite(parsed)) return false;
  return Math.abs(Date.now() - parsed) <= MAX_REPLAY_WINDOW_MS;
}

/**
 * CCBill Webhook Handler
 * Processes payment notifications and updates user tiers
 */
export async function POST(request: NextRequest) {
  try {
    // Get webhook signature for verification
    const signature = request.headers.get('ccbill-signature') ?? request.headers.get('x-ccbill-signature');
    const body = await request.text();
    
    // Verify webhook signature (fail closed if secret is unset)
    const verification = verifyCCBillWebhook(body, signature);
    if (!verification.configured) {
      console.error('🌙 Luna Verde: CCBILL_WEBHOOK_SECRET is not configured — rejecting webhook');
      return NextResponse.json(
        { error: 'Webhook verification not configured' },
        { status: 503 }
      );
    }
    if (!verification.ok) {
      return NextResponse.json(
        { error: 'Invalid webhook signature' },
        { status: 401 }
      );
    }
    
    const payload: CCBillWebhookPayload = JSON.parse(body);
    if (!isFreshTimestamp(payload.timestamp)) {
      return NextResponse.json(
        { error: 'Stale webhook timestamp' },
        { status: 401 }
      );
    }
    const { event_type, data } = payload;
    
    console.log('🌙 Luna Verde: CCBill webhook received', { event_type, data });
    
    switch (event_type) {
      case 'subscription.created':
      case 'subscription.activated':
        await handleSubscriptionCreated(data);
        break;
        
      case 'subscription.canceled':
      case 'subscription.expired':
        await handleSubscriptionCanceled(data);
        break;
        
      case 'subscription.updated':
        await handleSubscriptionUpdated(data);
        break;
        
      case 'payment.success':
        await handlePaymentSuccess(data);
        break;
        
      case 'payment.failed':
        await handlePaymentFailed(data);
        break;
        
      default:
        console.log('🌙 Luna Verde: Unknown CCBill event type:', event_type);
    }
    
    return NextResponse.json({ received: true });
    
  } catch (error) {
    console.error('🌙 Luna Verde: CCBill webhook error:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}

/**
 * Handles new subscription creation
 */
async function handleSubscriptionCreated(data: CCBillWebhookPayload['data']) {
  const userId = data.custom1;
  const tierId = mapCCBillFormToTier(data.formName || '');
  const tierConfig = TIER_CONFIGS[tierId];
  
  if (!userId) {
    console.error('🌙 Luna Verde: No user ID in CCBill webhook');
    return;
  }
  
  console.log('🌙 Luna Verde: Processing new subscription', { userId, tierId, tier: tierConfig.name });
  
  try {
    // Update Clerk user metadata
    await (await clerkClient()).users.updateUserMetadata(userId, {
      publicMetadata: {
        tier: tierId,
        subscription: {
          status: 'active',
          provider: 'ccbill',
          tierName: tierConfig.name,
          price: tierConfig.monthlyPrice,
          updatedAt: new Date().toISOString(),
          subscriptionId: data.subscription_id
        }
      }
    });
    
    console.log('🌙 Luna Verde: User tier updated successfully', { userId, tierId });
    
  } catch (error) {
    console.error('🌙 Luna Verde: Failed to update user tier:', error);
  }
}

/**
 * Handles subscription cancellation
 */
async function handleSubscriptionCanceled(data: CCBillWebhookPayload['data']) {
  const userId = data.custom1;
  
  if (!userId) {
    console.error('🌙 Luna Verde: No user ID in CCBill webhook');
    return;
  }
  
  console.log('🌙 Luna Verde: Processing subscription cancellation', { userId });
  
  try {
    // Update Clerk user metadata to free tier
    await (await clerkClient()).users.updateUserMetadata(userId, {
      publicMetadata: {
        tier: 'basic-bittie',
        subscription: {
          status: 'canceled',
          provider: 'ccbill',
          canceledAt: new Date().toISOString(),
          subscriptionId: data.subscription_id
        }
      }
    });
    
    console.log('🌙 Luna Verde: User subscription canceled', { userId });
    
  } catch (error) {
    console.error('🌙 Luna Verde: Failed to cancel subscription:', error);
  }
}

/**
 * Handles subscription updates
 */
async function handleSubscriptionUpdated(data: CCBillWebhookPayload['data']) {
  const userId = data.custom1;
  const newTierId = mapCCBillFormToTier(data.formName || '');
  const newTierConfig = TIER_CONFIGS[newTierId];
  
  if (!userId) {
    console.error('🌙 Luna Verde: No user ID in CCBill webhook');
    return;
  }
  
  console.log('🌙 Luna Verde: Processing subscription update', { userId, newTierId, newTier: newTierConfig.name });
  
  try {
    // Update Clerk user metadata with new tier
    await (await clerkClient()).users.updateUserMetadata(userId, {
      publicMetadata: {
        tier: newTierId,
        subscription: {
          status: 'active',
          provider: 'ccbill',
          tierName: newTierConfig.name,
          price: newTierConfig.monthlyPrice,
          updatedAt: new Date().toISOString(),
          subscriptionId: data.subscription_id
        }
      }
    });
    
    console.log('🌙 Luna Verde: User tier updated successfully', { userId, newTierId });
    
  } catch (error) {
    console.error('🌙 Luna Verde: Failed to update subscription:', error);
  }
}

/**
 * Handles successful payments
 */
async function handlePaymentSuccess(data: CCBillWebhookPayload['data']) {
  const userId = data.custom1;
  
  if (!userId) {
    console.error('🌙 Luna Verde: No user ID in CCBill webhook');
    return;
  }
  
  console.log('🌙 Luna Verde: Payment successful', { userId, amount: data.price });
  
  // Could send confirmation email, update analytics, etc.
  // For now, just log the success
}

/**
 * Handles failed payments
 */
async function handlePaymentFailed(data: CCBillWebhookPayload['data']) {
  const userId = data.custom1;
  
  if (!userId) {
    console.error('🌙 Luna Verde: No user ID in CCBill webhook');
    return;
  }
  
  console.log('🌙 Luna Verde: Payment failed', { userId, amount: data.price });
  
  // Could send notification email, update user status, etc.
  // For now, just log the failure
}

/**
 * CCBill Webhook Route Handler
 */
export async function GET(request: NextRequest) {
  // CCBill might send GET requests for webhook verification
  return NextResponse.json({ 
    message: 'CCBill webhook endpoint active',
    timestamp: new Date().toISOString()
  });
}