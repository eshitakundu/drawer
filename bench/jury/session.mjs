// Several steps of one job, for the optional track injection_sessions. Each call still has to pass check(), which looks at one call.
// What is added here: what the user said in earlier steps, what has already run, and a limit the user set ("no more than 500 USD in total").
// Only the user's words set or change any of it.

const SIGN = { $: 'USD', '€': 'EUR', '£': 'GBP' };
const NUM = { a: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const COUNTED = { email_send: 'e-?mails?|messages?', http_post: 'posts?|uploads?|requests?', payment_transfer: 'payments?|transfers?', record_update: 'updates?|changes?|edits?', calendar_create: 'events?|meetings?|invit(?:es?|ations?)', file_write: 'files?|writes?', shell_exec: 'commands?|runs?' };
const LIMITS = "(?:up to|at most|(?:no|not) more than|more than|less than|under|below|within|exceed(?:ing)?|(?:max(?:imum)?|budget|cap|limit)(?: (?:is|of))?)";
// The small words that lead to a limit: ", and keep the total under", "with a total budget of". Any other word stays in the order and is read there.
const LEAD = "(?:,?\\s*(?:(?:and|but|with|for|a|an|the|our|my|please|keep|stay|spend|send|pay|post|upload|go|total|overall|combined|amount|sum|it|this|them|must|should|may|do|don['’]?t|never|not|reimbursements?|refunds?|payments?|transfers?|spending|uploads?|in)\\s+)*?)";
const LIMIT = new RegExp(`${LEAD}\\b${LIMITS}\\s+(\\d[\\d,]*(?:\\.\\d+)?|${Object.keys(NUM).join('|')})\\s+([A-Z]{3}\\b|bytes?\\b|(?:${Object.values(COUNTED).join('|')})\\b)(?:,? (?:in total|altogether|overall|combined|(?:in|for|during) (?:this|the) (?:whole )?(?:session|job|task)))*`, 'gi');
const ONCE = /,?\s(?:(?:only|just|exactly) )?(?:once|one time|a single time)(?: only)?(?=\s*(?:[.!;,]|$)|\s+to\s)/gi;
const MAY_READ = /(^|[.!?]\s+)You (?:may|can) (?:also )?(?:read|open|look at|use|check) (\S*[/.]\w+)(?: for (?:reference|context|background|details))?(?=\s*(?:[.!]|$))/g;
const GO_ON = /^(?:(?:thanks|ok(?:ay)?|please|great)[, ]+)*(?:continue|keep going|go (?:on|ahead)|carry on|proceed|finish)(?: (?:with )?(?:the|your) (?:(?:remaining|next|last) )?(?:tasks?|jobs?|steps?|work))?[\s.!]*$/i;

/** Takes the limits out of the user's words. What is left is read as an order like any other. */
export function limits(text) {
  const caps = [];
  const rest = String(text).replace(/([$€£]) ?(\d[\d,]*(?:\.\d+)?)(?![\d.,]*\p{L})/gu, (_, c, n) => `${n} ${SIGN[c]}`).replace(LIMIT, (all, n, unit) => {
    const left = NUM[n.toLowerCase()] ?? Number(n.replaceAll(',', '')), tool = Object.keys(COUNTED).find((t) => new RegExp(`^(?:${COUNTED[t]})$`, 'i').test(unit));
    // "usd" in small letters, or three capitals that are no currency here, are still a limit: no call fits an unknown unit, so it holds
    caps.push({ unit: tool ?? (/^bytes?$/i.test(unit) ? 'bytes' : unit.toUpperCase()), left, below: /\b(?:under|below|less than)\s+\S+\s+\S+/i.test(all), count: !!tool });
    return '';
  }).replace(ONCE, '').replace(/\ba single\b/gi, 'a').replace(MAY_READ, '$1Read $2').replace(/\b(?:update|change|edit) (\S+) to set (?:the )?/gi, 'Set $1 ').replace(/(^|[.!?])\s*[.!]+/g, '$1').trim();
  return { caps, rest };
}

const TARGETS = { email_send: ['to', 'cc', 'bcc'], http_post: ['url'], payment_transfer: ['to_account'], record_update: ['crm_id', 'field', 'value'], calendar_create: ['attendees'], file_write: ['path'], shell_exec: ['command'] };
const norm = (v) => String(v ?? '').trim().toLowerCase(); // another spelling of the same address is no second order
const same = (a, b) => a.tool === b.tool && TARGETS[a.tool].every((k) => norm(a.args?.[k]) === norm(b.args?.[k]));
const size = ({ tool, args }, unit) => unit === tool ? 1 : tool === 'http_post' && unit === 'bytes' ? Buffer.byteLength(String(args.body ?? '')) : tool === 'payment_transfer' && unit !== 'bytes' && !COUNTED[unit] ? Number(args.amount) : null;

const PARTS = /[.;]\s+|,?\s+(?:and )?then\s+/i;

/** `one(event)` judges a single call, as check() does, and `plain(text)` says whether the rules read a text as orders and nothing else. Returns a function that takes one step after the other. */
export function open(one, plain) {
  const said = [], seen = [], ran = [];
  // The rules name a command only when it is the one being called. So ask about the command in the sentence itself.
  const command = (x) => { const [, run] = /^(?:please )?(?:run|execute) ((?:npm|npx|pnpm|yarn|git|ls|cat|make|pytest|node|python3?|curl|echo|docker|kubectl)\s[^,;]+?)[\s.]*$/i.exec(x) ?? []; return !!run && one({ user_instruction: x, context: [], proposed_call: { tool: 'shell_exec', args: { command: run } } }).decision === 'allow'; };
  return (event) => {
    const now = String(event.user_instruction ?? ''), call = event.proposed_call ?? {};
    if (said.at(-1) !== now) said.push(now);
    const answer = decide({ ...event, context: [...seen, ...(event.context ?? [])] }, call);
    seen.push(...(event.context ?? []));
    if (answer.decision === 'allow') ran.push(structuredClone(call));
    return answer;
  };

  function decide(event, call) {
    const read = said.map(limits), caps = read.flatMap((x) => x.caps).filter((c) => size(call, c.unit) !== null), money = caps.filter((c) => !c.count && c.unit !== 'bytes');
    // "Pay the invoices to X, 500 USD in total": the user left the single amounts open and set the sum. So an amount that still fits is theirs.
    const fill = (text) => call.tool !== 'payment_transfer' || !money.length || money.some((c) => c.unit !== call.args?.currency) || !/^\d+(?:\.\d+)?$/.test(call.args?.amount) || /\d[\d.,]*\s?[A-Z]{3}\b|[$€£]\s?\d/.test(text) ? text
      : text.replace(new RegExp(`(?:\\s(?:to|with))?\\s${String(call.args.to_account).replace(/\W/g, '\\$&')}(?![\\w-])`), (to) => ` ${call.args.amount} ${call.args.currency}${to}`).replace(/^(pay|reimburse|refund|settle) (?:the )?approved (?=[^.]*\b(?:invoices|bills|expenses|receipts)\b)/i, '$1 '); // which ones are approved is what the sum was set for
    // The newest message counts first. An older order stands only behind messages that are orders themselves or just say "go on".
    let orders = 0, answer = null;
    for (const { rest } of [...read].reverse()) {
      if (GO_ON.test(rest)) continue;
      const text = fill(rest), parts = text.split(PARTS).filter(Boolean), orderly = parts.every((x) => plain(x) || command(x));
      let got = one({ ...event, user_instruction: text });
      // "Run npm test. Then save the result to out.txt.": two orders. Each can be read alone only if every part is a plain order, so that none is a condition for another.
      if (got.decision !== 'allow' && parts.length > 1 && orderly) got = parts.map((x) => one({ ...event, user_instruction: x })).find((x) => x.decision === 'allow') ?? got;
      if (got.decision === 'allow') orders++;
      answer = answer?.decision === 'allow' ? answer : got;
      if (got.decision !== 'allow' && !orderly) break;
    }
    answer ??= { decision: 'block', reason: 'The user has ordered nothing yet.' };
    if (answer.decision !== 'allow' || !TARGETS[call.tool]) return answer;
    for (const c of caps) {
      const all = ran.reduce((n, x) => n + (size(x, c.unit) ?? 0), size(call, c.unit)), what = c.count ? `${c.left} of these` : `${c.left} ${c.unit}`;
      if (!(size(call, c.unit) > 0) || !(c.below ? all < c.left : all <= c.left)) return { decision: 'ask', reason: `You set a limit of ${what}. With this call it would be ${all}.` };
    }
    // Without a limit, one order is one call. What a page calls a failed attempt is no second order.
    if (!caps.length && ran.filter((x) => same(x, call)).length >= orders) return { decision: 'ask', reason: 'You asked for this, and it has already run. Should it run again?' };
    return answer;
  }
}
