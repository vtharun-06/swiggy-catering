// Optional AI brief parser using Claude with structured outputs.
// Without ANTHROPIC_API_KEY (or on any failure) the rule-based parser is used.
import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { parseBrief } from "./domain/brief.js";

const BriefSchema = z.object({
  name: z.string(),
  meal: z.enum(["breakfast", "lunch", "snacks", "dinner"]),
  headcount: z.number().int().nullable(),
  vegCount: z.number().int().nullable(),
  jainCount: z.number().int(),
  veganCount: z.number().int(),
  budgetPerHead: z.number().nullable(),
  eventDateLocal: z.string().nullable().describe("YYYY-MM-DDTHH:mm in the user's local time, or null"),
  venue: z.string().nullable(),
});

export async function smartParseBrief(text, now = new Date()) {
  const rules = parseBrief(text, now);
  if (!process.env.ANTHROPIC_API_KEY) return rules;
  try {
    const client = new Anthropic();
    const res = await client.messages.parse({
      model: "claude-opus-5-5",
      max_tokens: 2000,
      output_config: { effort: "low", format: zodOutputFormat(BriefSchema) },
      system: "You extract event catering details for an Indian college committee. Today is " + now.toDateString() + ". If the year is not given, use the next future date. vegCount includes Jain and vegan people. Use null when a value is not stated.",
      messages: [{ role: "user", content: text }],
    });
    if (res.stop_reason === "refusal" || !res.parsed_output) return rules;
    const p = res.parsed_output;
    const eventTime = p.eventDateLocal ? new Date(p.eventDateLocal).toISOString() : rules.eventTime;
    const headcount = p.headcount ?? rules.headcount;
    const vegCount = p.vegCount ?? rules.vegCount;
    const missing = [];
    if (!headcount) missing.push("headcount");
    if (!eventTime) missing.push("date");
    if (!(p.budgetPerHead ?? rules.budgetPerHead)) missing.push("budget per head");
    return {
      name: p.name || rules.name, meal: p.meal, headcount, vegCount,
      nonVegCount: headcount != null && vegCount != null ? headcount - vegCount : rules.nonVegCount,
      jainCount: p.jainCount, veganCount: p.veganCount, budgetPerHead: p.budgetPerHead ?? rules.budgetPerHead,
      eventTime, venue: p.venue ?? rules.venue, missing, parsedBy: "claude",
    };
  } catch (e) {
    console.warn("AI parse failed, using rules:", e.message);
    return rules;
  }
}
