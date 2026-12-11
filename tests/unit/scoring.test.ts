import { describe, expect, it } from "vitest";
import {
  getMissingQualificationFields,
  isNearTermTimeline,
  isolateRawContact,
  mergeQualificationSignals,
  scoreLeadPriority,
} from "@nuvortiq/api";

describe("Lead scoring & PII signal isolation (T-08, FR-03, NFR-03, AC-03)", () => {
  it("strips rawContact from public QualificationSignals and isolates it for leads.contact_value", () => {
    const isolated = isolateRawContact({
      intent: "BUY",
      areaOrType: "3BHK in Whitefield",
      rawContact: "buyer@example.com",
    });

    expect(isolated.isolatedRawContact).toBe("buyer@example.com");
    expect(isolated.signals).toEqual({
      intent: "BUY",
      areaOrType: "3BHK in Whitefield",
      contactProvided: true,
    });
    expect("rawContact" in isolated.signals).toBe(false);
  });

  it("merges qualification signals incrementally across turns without wiping existing fields", () => {
    const turn1 = mergeQualificationSignals(undefined, {
      intent: "BUY",
      areaOrType: "Whitefield 3BHK",
    });
    expect(turn1.signals).toEqual({
      intent: "BUY",
      areaOrType: "Whitefield 3BHK",
    });
    expect(turn1.isolatedRawContact).toBeUndefined();

    const turn2 = mergeQualificationSignals(turn1.signals, {
      budgetRange: "1.5 Cr - 2 Cr",
      areaOrType: "   ", // blank incoming value must not erase turn 1 value
      timeline: "within 2 months",
      rawContact: "+91-9876543210",
    });
    expect(turn2.signals).toEqual({
      intent: "BUY",
      areaOrType: "Whitefield 3BHK",
      budgetRange: "1.5 Cr - 2 Cr",
      timeline: "within 2 months",
      contactProvided: true,
    });
    expect(turn2.isolatedRawContact).toBe("+91-9876543210");
    expect("rawContact" in turn2.signals).toBe(false);
  });

  it("evaluates near-term timelines (<= 3 months) deterministically", () => {
    expect(isNearTermTimeline("immediate")).toBe(true);
    expect(isNearTermTimeline("ASAP")).toBe(true);
    expect(isNearTermTimeline("within 3 months")).toBe(true);
    expect(isNearTermTimeline("1-3 months")).toBe(true);
    expect(isNearTermTimeline("60 days")).toBe(true);
    expect(isNearTermTimeline("8 weeks")).toBe(true);
    expect(isNearTermTimeline("ready to move")).toBe(true);

    expect(isNearTermTimeline("3-6 months")).toBe(false);
    expect(isNearTermTimeline("6 months")).toBe(false);
    expect(isNearTermTimeline("6+ months")).toBe(false);
    expect(isNearTermTimeline("next year")).toBe(false);
    expect(isNearTermTimeline("just browsing")).toBe(false);
    expect(isNearTermTimeline(undefined)).toBe(false);
  });

  it("scores BUYER/INVESTOR progression from NURTURE -> WARM -> HOT deterministically", () => {
    // 1 signal -> NURTURE
    const nurture = scoreLeadPriority({
      role: "BUYER",
      intent: "BUY",
      signals: { intent: "BUY", areaOrType: "Whitefield" },
    });
    expect(nurture.priority).toBe("NURTURE");
    expect(nurture.consumerScoringSkipped).toBe(false);
    expect(nurture.missingFields).toEqual(["budgetRange", "timeline", "contact"]);

    // 2 signals (medium timeline, no contact) -> WARM
    const warm = scoreLeadPriority({
      role: "INVESTOR",
      intent: "INVEST",
      signals: {
        intent: "INVEST",
        areaOrType: "Indiranagar",
        budgetRange: "2 Cr",
        timeline: "3-6 months",
      },
    });
    expect(warm.priority).toBe("WARM");
    expect(warm.reason).toBe("PARTIAL_BUYER_SIGNALS");
    expect(warm.missingFields).toEqual(["contact"]);

    // Near-term timeline + budget/area + contactProvided -> HOT
    const hot = scoreLeadPriority({
      role: "BUYER",
      intent: "BUY",
      signals: {
        intent: "BUY",
        budgetRange: "1.8 Cr",
        timeline: "within 2 months",
        contactProvided: true,
      },
    });
    expect(hot.priority).toBe("HOT");
    expect(hot.reason).toBe("NEAR_TERM_QUALIFIED_WITH_CONTACT");
    expect(hot.missingFields).toEqual(["areaOrType"]);
  });

  it("scores explicit VIEWING requests with contactProvided as HOT", () => {
    const result = scoreLeadPriority({
      role: "GENERAL_FAQ",
      intent: "VIEWING",
      signals: { contactProvided: true },
    });
    expect(result.priority).toBe("HOT");
    expect(result.reason).toBe("VIEWING_WITH_CONTACT");
  });

  it("skips consumer buyer scoring and missing-field prompts for SELLER_PROBATE and PARTNER_BROKER", () => {
    const sellerResult = scoreLeadPriority({
      role: "SELLER_PROBATE",
      intent: "SELL_PROBATE",
      signals: {
        intent: "SELL_PROBATE",
        budgetRange: "2 Cr",
        areaOrType: "Koramangala",
        timeline: "immediate",
        contactProvided: true,
      },
    });
    expect(sellerResult.consumerScoringSkipped).toBe(true);
    expect(sellerResult.reason).toBe("SPECIALIST_ROLE_BYPASS");
    expect(sellerResult.priority).toBe("WARM");
    expect(sellerResult.missingFields).toEqual([]);

    const partnerResult = scoreLeadPriority({
      role: "PARTNER_BROKER",
      intent: "PARTNER",
      signals: { intent: "PARTNER" },
    });
    expect(partnerResult.consumerScoringSkipped).toBe(true);
    expect(partnerResult.priority).toBe("WARM");
    expect(getMissingQualificationFields("PARTNER_BROKER", {})).toEqual([]);
  });

  it("defaults GENERAL_FAQ without viewing intent to NURTURE with no buyer form fields", () => {
    const faq = scoreLeadPriority({
      role: "GENERAL_FAQ",
      intent: "FAQ",
      signals: {},
    });
    expect(faq.priority).toBe("NURTURE");
    expect(faq.reason).toBe("GENERAL_FAQ_DEFAULT");
    expect(faq.missingFields).toEqual([]);
  });
});
