import { env } from "../config/env.js";

async function gemini(prompt: string): Promise<string | null> {
  if (!env.GEMINI_API_KEY) return null;
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${env.GEMINI_MODEL}:generateContent?key=${env.GEMINI_API_KEY}`;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 20000);
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0.3, maxOutputTokens: 180 },
        }),
        signal: controller.signal,
      });
      if (!response.ok) {
        if ((response.status === 429 || response.status === 503) && attempt < 2) {
          await new Promise((resolve) => setTimeout(resolve, 750 * (attempt + 1)));
          continue;
        }
        console.warn(`[Gemini] request returned HTTP ${response.status}`, { model: env.GEMINI_MODEL });
        return null;
      }
      const data = await response.json() as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
      const text = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
      if (!text) console.warn("[Gemini] response contained no text candidate", { model: env.GEMINI_MODEL });
      return text ?? null;
    } catch (error) {
      if (attempt < 2) {
        await new Promise((resolve) => setTimeout(resolve, 750 * (attempt + 1)));
        continue;
      }
      console.warn("[Gemini] transport failure", {
        model: env.GEMINI_MODEL,
        error: error instanceof Error ? error.name : "Unknown",
      });
      return null;
    } finally {
      clearTimeout(timeout);
    }
  }
  return null;
}

export async function generateCommentary(delivery: Record<string, unknown>, match: Record<string, unknown>) {
  const prompt = `Write one energetic cricket commentary line using ONLY this delivery and match data. Max 25 words. Delivery: ${JSON.stringify(delivery)} Match: ${JSON.stringify(match)} Do not invent facts.`;
  const generated = await gemini(prompt);
  return generated
    ? { text: generated, source: "GEMINI" as const }
    : { text: fallbackCommentary(delivery), source: "FALLBACK" as const };
}

export async function moderateChat(text: string) {
  const locallyAbusive = /(hate|abuse|idiot|stupid|kill|rape|terrorist)/i.test(text);
  if (!env.GEMINI_API_KEY) return {
    allowed: !locallyAbusive,
    reason: locallyAbusive ? "Abusive content" : "local moderation",
    source: "FALLBACK" as const,
  };
  const prompt = `Moderate this fan chat message. Return only JSON {"allowed":true|false,"reason":"short reason"}. Block harassment, threats, sexual content, hate and spam. Message: ${JSON.stringify(text)}`;
  const raw = await gemini(prompt);
  if (locallyAbusive) return {
    allowed: false,
    reason: "Abusive content",
    source: raw ? "GEMINI" as const : "FALLBACK" as const,
  };
  if (!raw) return {
    allowed: !locallyAbusive,
    reason: locallyAbusive ? "Abusive content" : "moderator unavailable",
    source: "FALLBACK" as const,
  };
  try {
    const parsed = JSON.parse(raw.replace(/```json|```/g, "").trim()) as { allowed?: boolean; reason?: string };
    return { allowed: parsed.allowed !== false, reason: parsed.reason ?? "moderation decision", source: "GEMINI" as const };
  } catch {
    return { allowed: true, reason: "moderation parse fallback", source: "FALLBACK" as const };
  }
}

export async function answerMatchQuestion(question: string, facts: Record<string, unknown>) {
  const deterministicAnswer = typeof facts.deterministicAnswer === "string" ? facts.deterministicAnswer : null;
  if (!deterministicAnswer) return "I cannot answer that from the available match data.";
  const prompt = `Rewrite the following PostgreSQL-derived answer naturally for the question. Do not add, remove or change any statistic. Answer: ${JSON.stringify(deterministicAnswer)} Facts: ${JSON.stringify(facts)} Question: ${JSON.stringify(question)} Return only the natural-language answer.`;
  return await gemini(prompt) ?? deterministicAnswer;
}

export async function answerMatchQuestionWithSource(question: string, facts: Record<string, unknown>) {
  const deterministicAnswer = typeof facts.deterministicAnswer === "string" ? facts.deterministicAnswer : null;
  if (!deterministicAnswer) {
    return {
      answer: "I cannot answer that from the available match data.",
      source: "DATABASE_REFUSAL" as const,
    };
  }
  const prompt = `Rewrite the following PostgreSQL-derived answer naturally for the question. Do not add, remove or change any statistic. Answer: ${JSON.stringify(deterministicAnswer)} Facts: ${JSON.stringify(facts)} Question: ${JSON.stringify(question)} Return only the natural-language answer.`;
  const generated = await gemini(prompt);
  if (!generated) return { answer: deterministicAnswer, source: "FALLBACK" as const };
  const factNumbers = deterministicAnswer.match(/\d+(?:\.\d+)?/g) ?? [];
  const preservesFacts = factNumbers.every((number) => generated.includes(number));
  return preservesFacts
    ? { answer: generated, source: "GEMINI" as const }
    : { answer: deterministicAnswer, source: "FALLBACK" as const };
}

function fallbackCommentary(delivery: Record<string, unknown>) {
  if (delivery.isWicket) return "Wicket! The batter is dismissed.";
  const runs = Number(delivery.totalRuns);
  if (runs >= 6) return "Smashed for six!";
  if (runs === 4) return "Cracking shot beats the field for four!";
  if (runs === 0) return "No run - a well-contained delivery.";
  return `${runs} run${runs === 1 ? "" : "s"} from the delivery.`;
}
