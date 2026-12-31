// What the user typed, without what was pasted or written by a program.
export const PASTE = /<pasted_content id="([^"]*)">([\s\S]*?)(?:<\/pasted_content id="\1">|$)/g;
export const IDE = /<(ide_[a-z_]+|system-reminder)>[\s\S]*?(?:<\/\1>|$)/g;
export const norm = (s) => String(s).replace(/\s+/g, ' ').trim();

export function readPrompt(prompt, agentTexts = [], event = {}) {
  const pasted = [];
  const text = prompt.replace(PASTE, (_, id, body) => { pasted.push(body); return '\n'; }).replace(IDE, '\n').trim();
  const flat = norm(text), bare = (t) => t.replace(PASTE, '\n').replace(IDE, '\n'); // the same is taken out of what the agent queued, or a tag in it would hide where it came from
  const echo = agentTexts.some((t) => {
    const clipped = /^([\s\S]*)… \[\+\d+ chars\]$/.exec(t);
    const a = norm(bare(clipped ? clipped[1] : t));
    if (!a) return false;
    return flat === a || (clipped && flat.startsWith(a)) || (flat.includes(a) && a.length * 2 >= flat.length);
  });
  const machine = event.agent_id ? 'it was sent to a subagent' : echo ? 'it repeats text the agent queued'
    : /^<[a-z][\w-]*[\s>]/i.test(text) ? 'it looks like a message Claude Code generated' : null;
  return { text, pasted, machine };
}
