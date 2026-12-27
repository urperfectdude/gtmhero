// The ONLY file that may read the owner's OpenAI key, which pays for the free strategy tool and
// nothing else. Member features are bring-your-own-key and must never fall back to it.
// scripts/check-owner-key.sh (part of `npm run lint`) enforces this.
export function ownerKey(): string | null {
  return Deno.env.get('GTM_STRATEGY_OPENAI_KEY')?.trim() || null
}
