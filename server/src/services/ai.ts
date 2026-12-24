import { env } from "../config/env.js";

async function gemini(prompt: string): Promise<string | null> {
  if (!env.GEMINI_API_KEY) return null;
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${env.GEMINI_MODEL}:generateContent?key=${env.GEMINI_API_KEY}`;
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0.3, maxOutputTokens: 180 },
    }),
  });
  if (!response.ok) return null;
  const data = await response.json() as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
  return data.candidates?.[0]?.content?.parts?.[0]?.text?.trim() ?? null;
}

export async function generateCommentary(delivery: Record<string, unknown>, match: Record<string, unknown>) {
  const prompt = `Write one energetic cricket commentary line using ONLY this delivery and match data. Max 25 words. Delivery: ${JSON.stringify(delivery)} Match: ${JSON.stringify(match)} Do not invent facts.`;
  return await gemini(prompt) ?? fallbackCommentary(delivery);
}

export async function moderateChat(text: string) {
  if (!env.GEMINI_API_KEY) return { allowed: !/(hate|abuse|idiot|stupid|kill)/i.test(text), reason: "local moderation" };
  const prompt = `Moderate this fan chat message. Return only JSON {"allowed":true|false,"reason":"short reason"}. Block harassment, threats, sexual content, hate and spam. Message: ${JSON.stringify(text)}`;
  const raw = await gemini(prompt);
  if (!raw) return { allowed: true, reason: "moderator unavailable" };
  try {
    const parsed = JSON.parse(raw.replace(/```json|```/g, "").trim()) as { allowed?: boolean; reason?: string };
    return { allowed: parsed.allowed !== false, reason: parsed.reason ?? "moderation decision" };
  } catch {
    return { allowed: true, reason: "moderation parse fallback" };
  }
}

export async function answerMatchQuestion(question: string, facts: Record<string, unknown>) {
  const prompt = `Answer the user's cricket question using ONLY these PostgreSQL facts. If the facts do not support an answer, say exactly: "I cannot answer that from the available match data." Facts: ${JSON.stringify(facts)} Question: ${JSON.stringify(question)}`;
  return await gemini(prompt) ?? `I cannot answer that from the available match data.`;
}

function fallbackCommentary(delivery: Record<string, unknown>) {
  if (delivery.isWicket) return "Wicket! The batter is dismissed.";
  const runs = Number(delivery.totalRuns);
  if (runs >= 6) return "Smashed for six!";
  if (runs === 4) return "Cracking shot beats the field for four!";
  if (runs === 0) return "No run - a well-contained delivery.";
  return `${runs} run${runs === 1 ? "" : "s"} from the delivery.`;
}
