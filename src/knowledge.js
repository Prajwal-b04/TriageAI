// Knowledge retrieval and simple lexical duplicate detection.
// Deliberately lightweight: no embeddings required to run the demo.

const STOP = new Set(
  'the a an is are was were be been being to of in on for with and or not no we they it this that these those please from at by as our us your you i can could would should have has had do does did but if then than so just very more most some all any also about into after before over under again'.split(
    ' '
  )
);

function tokens(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length > 2 && !STOP.has(t));
}

function similarity(a, b) {
  const ta = new Set(tokens(a));
  const tb = new Set(tokens(b));
  if (!ta.size || !tb.size) return 0;
  let hit = 0;
  for (const t of ta) if (tb.has(t)) hit++;
  return hit / Math.min(ta.size, tb.size);
}

function search(knowledge, query, limit = 4) {
  return knowledge
    .map((entry) => {
      const score = Math.max(
        similarity(query, entry.title) * 1.2,
        similarity(query, entry.body),
        similarity(query, entry.tags.join(' ')) * 0.6
      );
      return { entry, score: Math.round(score * 100) / 100 };
    })
    .filter((r) => r.score >= 0.12)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}

// A request is only a hard duplicate if it closely matches an OPEN ticket.
function findDuplicate(conversations, tickets, query) {
  const open = tickets.filter((t) => !['closed', 'merged', 'cancelled'].includes(t.status));
  let best = null;
  for (const t of open) {
    const score = similarity(query, `${t.title} ${t.description || ''}`);
    if (score >= 0.55 && (!best || score > best.score)) best = { ticket: t, score };
  }
  // Recurring closed issues are surfaced as related history, not duplicates.
  return best;
}

module.exports = { tokens, similarity, search, findDuplicate };
