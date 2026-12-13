// Optional LLM narrative layer. The decision engine is deterministic so the
// demo runs without keys; set OPENAI_API_KEY to let the model polish prose.
// No model call is made during normal turns unless LLM_ENABLED=true.

function enabled() {
  return process.env.LLM_ENABLED === 'true' && !!process.env.OPENAI_API_KEY;
}

async function polish(text, instruction = 'Rewrite concisely without adding facts.') {
  if (!enabled()) return text;
  try {
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
      },
      body: JSON.stringify({
        model: process.env.LLM_MODEL || 'gpt-4o-mini',
        temperature: 0.2,
        messages: [
          { role: 'system', content: instruction },
          { role: 'user', content: text },
        ],
      }),
    });
    if (!res.ok) return text;
    const data = await res.json();
    return data.choices?.[0]?.message?.content?.trim() || text;
  } catch {
    return text; // degrade to deterministic text
  }
}

module.exports = { enabled, polish };
