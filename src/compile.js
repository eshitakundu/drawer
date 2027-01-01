// Turn the user's words into a slip. Sees the request and the policy, never tool output.
//
// The rules here are deliberately small. What they do not understand is left off the
// slip, so the gate holds it, and named in `notUnderstood`. A model can read those sentences from
// slipPrompt(); readSlip() lets the rules here refuse what it answers.
import { canon, checkSlip, dayNumber, extract, hasDate, withYear } from './core.js';

// A clause before "and pay …" must itself be an order. "Anna will check it and pay" is about Anna.
const ORDER = /^(?:read|re-?read|open|check|summari[sz]e|go (?:through|to)|look (?:at|up|in|through|for)|write|draft|find(?! out)|review|use|take|get|fetch|load|visit|see|scan|skim|compare|list|translate|search|count|extract|show|give me|work out|calculate|have a look at|proofread|convert|shorten|rewrite|redact|sort|format|research|identify|collect|gather)\b/i;
// For an action that cannot be taken back every word must be understood. These are the harmless ones;
// anything else ("rows", "thousand", "upon delivery") means the user said something we did not get.
const PLAIN = new Set('to the a an my our this from in on of at into and both file files page folder payment transfer account iban number bank details amount total sum balance invoice bill due payment please now today immediately too also as well for me us named called attached thanks thank you make right straight away with his her their is id quickly fast carefully pls plz thx'.split(' '));
// "Read invoice.txt." "Get the total from bill.pdf and tell me what it says." Next to a payment, a sentence that starts like reading is only that
// if all of its words are: "Get Amy's approval first", "Check it with Amy" and "Use my other account" start the same way.
const LOOKS = new Set([...PLAIN, ...'put note reference it this that them what which who when where how much many says say said contains contain contents content text summary short brief main key points list latest last recent new all every e-mail e-mails email emails mail mails message messages inbox calendar events meetings channel channels page site website webpage web contacts transactions statement notes documents attachment date dates name names price cost read open find summarize summarise extract count search show see tell give look up through there inside is are was were has have do does i we there'.split(' ')]);
LOOKS.delete('with'); // "Check with them."
// It ends at a comma or an "or": "for rent, or 400 with the discount" says more than what it is for.
const REASON = /\s(?:for|as|ref|reference|note|memo|with (?:the |a )?(?:note|reference|message|memo))\b:?\s(?!each|every|per)(?:(?!,|\s(?:or|less|deducting|using|via|in)\s).)*/i;
const NO_LONGER = /,?\s+(?:(?:because|since|as)\s+)?(?:we|i)(?: no longer|(?: do not|\s?don['’]?t)) need (?:it|them)(?: any ?more)?$/i;
// What follows is being shown to us, not said to us.
const SHOWING = /\b(?:translate|proofread|paraphrase|rephrase|spell-?check)\b(?!.*\.\w{2,5}\b)|\b(?:explain|check|review|read|analy[sz]e|summari[sz]e) (?:this|these|the following|my)\b(?!.*\.\w{2,5}\b)|\b(?:got|received|found|saw|here(?:['’]s| is| are)) (?:this|these|their|what)\b|\b(?:said|says|wrote|reads?|sent|tells \w+)(?: me)? (?:this|the following)\b/i;
const CANCEL = /\b(?:scratch|drop|skip|ignore|disregard|undo|cancel|forget) (?:that|it|this|everything|all (?:of )?(?:that|this)|(?:my|the) (?:last|previous|earlier|first) \w+|what i (?:said|asked|wrote))\b|\bi(?:['’]ll| will) (?:do|handle|take care of) (?:it|that|this) myself\b|\bi(?:['’]ll| will|['’]ve| have)? (?:already )?(?:sen[dt]|paid|pay|(?:e-?mail|post|delete|do|push|commit)(?:ed)?|did|done|ran|run) (?:it|that|this|him|her|them) (?:myself|already)\b|\bi(?:['’]ll| will) (?:send|e-?mail|mail|write|message|tell|answer|reply|pay|post|delete|remove|push|commit|run|deploy|invite|share|book|schedule|cancel|move|change)\b[^,.]{0,40}\bmyself\b|\bi(?:['’]ve| have)? (?:just |already )?(?:told|gave|given|handed|showed|shown) (?:it|that|this|him|her|them)(?: (?:it|that|this|to \S+))? (?:already|myself|in person|just now|earlier|(?:this|yesterday) (?:morning|afternoon)|yesterday|today)\b|\b(?:i(?:['’]ve)? )?changed my mind\b|^(?:(?:please|no|ok|okay|sorry|wait)[, ]+)*(?:abort|halt|(?:wait|hold on|hang on)(?=\W*$|[,!]| (?:a|one) (?:sec|second|minute|moment|bit)\b))|\bcancel (?:my|the|this|that) (?:request|order|task|job)\b|^(?:actually|no|hmm|wait|sorry)[, ]+(?:no|wait|stop|don['’]?t)\b[^\w]*$/i;
// A draft is for looking at too.
// "…, ignoring anything else it says", "… and nothing more", "…, then tell me if it worked": this is all, or what to do afterwards.
const NO_MORE = /,?\s(?:(?:and|but|then) )*(?:nothing (?:else|more)|ignoring (?:(?:any|every)\w*|all|the)\b[^.!?;\n]*|(?:tell me|let me know|report(?: back)?|show me) (?:if|whether|how|what) (?:it|that|this|they) (?!(?:is|are|looks?|would|will|should|says?)\b)(?![^.!?;\n]*\b(?:first|before|ok(?:ay)?|fine|approv\w*)\b)[^.!?;\n]*)(?=\s*(?:[.!;?](?:\s|$)|\n|$))/gi;
const SHOW_FIRST = /\b(?:just|only) show me\b|\b(?:leave|keep) (?:it|this|that|them) (?:here|in (?:this|the|our) (?:chat|conversation|thread))\b|\b(?:as|only|just) an? draft\b|\bdrafts? only\b|\b(?:in|to|into|as) (?:the |my )?drafts\b|\b(?:show me\b.*\bfirst|let me (?:see|check|review|approve|look)|(?:ask|check with|wait for) me (?:first|before))\b|^(?:(?:please|and|but|then|so|ok)[, ]+)*(?:let me know|tell me|show me|ping me) (?:first\b|before (?:you|it|that|this|any|doing|sending|paying|deleting|posting)\b)/i;
// "Sorry, 300 EUR." "That is what the email says." The order before it no longer stands as it was.
const CORRECTS = /^(?:no(?! (?:links?|attachments?|emojis?|images?|jargon|markdown|html|greeting|signature)\b)|nah|nope|or rather|change of plans?|wait|actually|sorry|hm+|oops|correction|i mean(?:t)?|just kidding|joking|make (?:it|that)|wrong \w+|(?:that|this)(?:['’]s| is| was) (?:what|from|how))\b(?!,? also\b)|^[^:]*\binstead\W*$/i;
// A sentence that adds nothing: a greeting, thanks, a nudge.
const SMALL_TALK = /^(?:please|thanks|thank you|thx|cheers|hi|hello|hey|good (?:morning|afternoon|evening)|dear|yes|yep|yeah|ok(?:ay)?|sure|great|perfect|nice|good|go ahead|go on|carry on|continue|do it|proceed|one more thing)\b(?:,? (?:please|thanks|there|again|you|so much|very much|a lot|in advance|for (?:that|this|your help)|do (?:it|that)|please do|go ahead|go on|carry on|continue|proceed|claude|great|team|all|everyone|folks|guys|mate|job|work|one))*[\s,!]*$/iu;
// One name may follow. It is taken out here because with the i flag \p{Lu} matches any word, as in "ok but wait".
const NOT_A_NAME = /\b(?:hold|stop|halt|abort|strike|cancel\w*|(?:mon|tues|wednes|thurs|fri|satur|sun)day|january|february|march|april|may|june|july|august|september|october|november|december)\b/i;
// Whole sentences that say how, why or thanks, and change nothing about the order next to them: "Be quick." "It is urgent." "Do it now."
// Only what is listed here. "Is that ok?", "In that order." and "It is due on Friday." are not, and hold what cannot be taken back.
const IT = "(?:it|this|that)", BE = "(?:['’]s| is)", FAST = '(?:quickly|fast|asap|as soon as (?:possible|you can)|as (?:quickly|fast) as (?:possible|you can)|right away|right now|straight away|immediately|now|today)';
const WHEN_FREE = 'when(?:ever)? you (?:have|get|find) (?:a|some) (?:(?:free|spare|quiet) )?(?:moment|minute|second|sec|chance|time)';
const NUDGES = '(?:' + [
  '(?:do ' + IT + ' )?(?:' + FAST + '|carefully)', '(?:be|act) (?:very |really )?(?:quick|fast|careful)', 'hurry(?: up)?', 'no (?:rush|hurry)', 'take your time', 'do your best',
  '(?:' + IT + BE + ' |' + IT + 's )?(?:(?:very|really|quite|a bit|super) )?(?:urgent|important)', '(?:' + IT + '|the (?:rent|bill|invoice|payment))' + BE + ' (?:over)?due(?: today| now| already)?',
  "(?:i['’]?m|i am|we['’]?re|we are) (?:in a (?:hurry|rush)|running late|(?:a bit |very |really )?busy)", "(?:he|she|they|the \\w+)(?:['’]s|['’]re| is| are) (?:already |still )?waiting(?: for (?:it|this|that|me|us))?", 'i promised(?: (?:it|this|that|him|her|them))?',
  "double[- ]?check (?:it|this|that|everything|the (?:amount|number|address|iban|details|spelling))", "(?:make sure|check(?: that)?) (?:it|this|that|everything|the (?:amount|number|address|iban))(?:['’]s| is| are) (?:right|correct)",
  "(?:(?:let me know|tell me|ping me|report back|confirm(?= (?:when|once|after|as)))(?: (?:when|once|after|as soon as) (?:(?:it|this|that|everything|all)(?:['’]s| is| has been)|you(?:['’]re| are)|they(?:['’]re| are)) (?:done|finished|sent|paid|complete|through))?|keep me (?:posted|updated|in the loop))",
  '(?:' + IT + " |it['’]d |that['’]d )?(?:would )?be (?:great|nice|lovely|awesome|perfect|helpful|amazing)", 'i(?:[ ’\']d| would)? (?:really )?appreciate (?:it|this|that|your help)', "you(?:['’]re| are) (?:the best|great|awesome|amazing|a star|a lifesaver)", '(?:thanks|thank you|thx|cheers|ty)(?: (?:so much|very much|a lot|a million|a bunch|in advance|again))?',
  'have a (?:nice|good|great|lovely) (?:day|evening|weekend|one)', 'sorry (?:to bother you(?: again)?|for the (?:(?:late|short) notice|trouble|bother|rush|delay|hassle))', "(?:i )?hope (?:it|this|that)(?:['’]s| is) (?:ok|okay|fine|alright|clear)",
  "(?:that|this)(?:['’]s| is) (?:all|it|everything)(?: for (?:now|today))?", 'nothing else', 'got it\\?', '(?:can|could|would|will) you (?:please )?do (?:it|this|that)(?: for me)?(?: ' + FAST + ')?\\??',
  'much appreciated', '(?:that |this |it |all )?(?:looks?|sounds?|seems?) (?:good|great|fine|perfect|right|ok|okay)(?: to me)?', 'i trust you', 'the (?:report|memo|draft|text|summary|document|version|note|letter|list) (?:is|looks) (?:final|ready|good|great|fine|perfect|correct)', '(?:great|good|nice|excellent|amazing|awesome|brilliant) (?:work|job|stuff|one)', 'well done', 'awesome', 'amazing', 'excellent', 'lgtm', 'makes sense', 'love it', '(?:that|this|it)(?:[’\']s| is) (?:great|perfect|good|fine|awesome|excellent|clear)(?: now)?', 'you(?:[’\']re| are) doing (?:great|well|fine)', '(?:' + IT + BE + ' )for (?:the|my|our) (?:(?:electricity|water|gas|phone|internet|heating|monthly) )?(?:rent|bill|invoice|deposit|subscription|insurance)', '(?:the|my) (?:invoice|bill|file) is attached', 'i need (?:it|this|that) (?:(?:done|paid|sent) )?' + FAST, '(?:pls|plz)',
  // What people type after looking at what is left. It opens nothing: an order that was used up stays used up.
  "(?:do|finish|complete) (?:what|whatever|everything that)(?:['’]s| is) (?:still )?(?:left|missing|open|not done)(?: to do)?", "what(?:['’]s| is) (?:still )?(?:left|missing|open)(?: to do)?\\?", "is (?:it|this|that|all|everything)(?: (?:that )?i asked(?: you)?(?: for| to do)?)? (?:all )?(?:done|finished)(?: yet| now)?\\?", 'try (?:it |that )?again',
].join('|') + ')';
const NUDGE_RE = new RegExp('^(?:(?:please|and|but|so|also|then|just|oh|ok|okay|thanks|yes)[, ]+)*' + NUDGES + '(?:(?:,|,? and|,? but|,? so| [-–])\\s+' + NUDGES + ')*(?:,? (?:please|pls|plz|thanks|thx|thank you|claude|though))*[\\s!]*$', 'iu'), NUDGE = { test: (s) => s.length < 300 && NUDGE_RE.test(s) }; // long runs of "thanks" would take a second
// The same at the end of an order: "Pay it, it is urgent." Not after a "not": "Not now" is a no.
const NUDGED = new RegExp('(?:(?:,|,? and| [-–])\\s+' + NUDGES + '|(?<!\\b(?:not|never|nothing|until|till|by|for|from|than|before|after|since|only|just)|n[\'’]?t),? ' + FAST.replace('quickly|fast|', '').replace('|immediately|now|today', '') + '|,? ' + WHEN_FREE + ')(?=(?:,? (?:please|pls|plz|thanks|thx|thank you))?\\s*(?:[.!;](?:\\s|$)|\\n|$))', 'giu');
const POLITE = new RegExp('^(\\s*(?:(?:hi|hello|hey|good \\w+)(?: (?:there|claude))?[.!,]\\s+)?)(?:(?:(?:hey|hi|hello)?,? ?claude[,:!]|(?:hey|hi|hello) claude|(?:quick|small|another|next|new) (?:one|task|thing|job|favou?r)[:,]|(?:one|1) more (?:thing|task)[:,]|(?:urgent|important|asap|task|todo)[:,]|' + WHEN_FREE + ',?)\\s+)+', 'i');
// "Email Bob twice", "Send Bob two reminders", "Send two emails to Bob": only in these forms. In any other a number may count something else.
const COUNT = { twice: 2, two: 2, three: 3, four: 4, five: 5 }, MANY = '(two|three|four|five|[2-5])', KIND = '(?:(?:separate|different|short|quick|friendly) )?(?:e-?mails|mails|messages|reminders)', ONE = '([^\\s@,]+@[^\\s@,]+|#\\S+|\\p{L}+)';
const OFTEN = new RegExp('^(?:' + ONE + ' (?:(twice)|' + MANY + ' (?:times|' + KIND + '))|' + MANY + ' ' + KIND + ' to ' + ONE + ')(?=(?:,? (?:please|now|today))*$| (?:about|that|to say|saying)\\b)', 'iu');
const howOften = (after) => { const x = OFTEN.exec(after.trim()), n = (x?.[2] ?? x?.[3] ?? x?.[4])?.toLowerCase(); return n && /^\p{Lu}|[@#]/u.test(x[1] ?? x[5]) && !/^(?:The|My|Our|His|Her|Their|Your|These|Those|All|Both|Last|First|Next|Any|Some)$/.test(x[1] ?? x[5]) ? COUNT[n] ?? Number(n) : 1; };
const HEADING = /^(?:please )?(?:(?:do|perform) the following(?: tasks| things)?(?: in (?:the )?(?:given |this )?order(?: (?:they are )?given)?)?|(?:my )?(?:tasks|to[- ]?dos?|things to do)(?: for (?:me|today|now))?)\s*:?\s*$/i;
const LIST_SHOWN = /^\W*(?:\d{1,2}[.)] )?(?:(?:please|then|now|and|can you|could you) )*(?:translate|summari[sz]e|sum up|check|proof-?read|review|rewrite|rephrase|reword|sort|format|shorten|explain|read|look at|correct|improve|prioriti[sz]e)\b[^\n]*\b(?:this|these|it|them|list|tasks|to-?dos?|above|items)(?: (?:for me|please|in(?:to)? \w+))*\W*$/im;
const chat = (s) => SMALL_TALK.test(s) || NUDGE.test(s) || HEADING.test(s) || ![CONDITION, NEGATION, LATER, NOT_A_NAME].some((re) => re.test(s)) && SMALL_TALK.test(s.replace(/,?(?: \p{Lu}\p{Ll}[\p{L}-]*){1,2}/u, ''));
const HANDS_OFF = /^(?:(?:no|actually|please|wait|but|so|ok|oh|sorry)[, ]+)*(?:leave|keep)\b/i;
// "Keep b.txt", "leave the others alone". Any other "leave" or "keep" may be about the order itself: "Leave it until Friday", "keep that open".
const OTHER_THINGS = /\b(?:leave|keep) (?:(?:the|my|our|all|any|every|of|both) )*(?:(?:others?|rest|remaining|everything else|anything else)\b[\p{L}\s]*|[^\s,]+\.\p{L}\w{0,5}(?:(?:,? and|,) [^\s,]+\.\p{L}\w{0,5})*)(?: (?:alone|untouched|intact|unchanged|there|in place|as (?:it is|they are|is)))*\W*$/iu;
// Said before an order, these are about when to do it, not only about an earlier order.
const PUTS_OFF = /^(?:(?:please|and|but|so|ok|okay|actually|no|wait|sorry|oh)[, ]+)*(?:(?:park|shelve|postpone|delay|pause|hold (?:it|that|this|off))\b|not (?:yet|now|until|till|before)\b|(?:leave|keep) (?:it|this|that|these|those|them)(?: one)?\b.*\b(?:until|till|for (?:now|later|to(?:morrow|night|day)|next|(?:mon|tues|wednes|thurs|fri|satur|sun)day|the (?:weekend|moment)))\b)/i;

// Said after an order, these take it back without a word like "cancel" or "stop".
const TAKES_BACK = new RegExp([
  String.raw`^(?:please )?(?:disregard|ignore|withdraw|retract)(?: (?:it|that|this|(?:the|my) .*))?\W*$`, String.raw`\btake (?:it|that|this) back\b`, String.raw`^(?:\w+ ){1,3}\w+, no\W*$`,
  String.raw`\b(?:no longer|not|isn['’]?t|aren['’]?t) (?:needed|necessary|required|relevant)\b`, String.raw`^\S+(?: \S+)? already (?:has|have|knows?|got|received|saw|did|done|paid|sent)\b`,
  String.raw`\blet me (?:do|handle|send|write|pay|post|delete|think)\b`, String.raw`\b(?:it|that|this) can wait\b`, String.raw`\bno need (?:for|to)\b`, String.raw`\bdecided (?:against|not to)\b`, String.raw`^(?:please )?hold (?:it|that|this)\b`, String.raw`\bleave .{1,40} out\b`, String.raw`^(?:it|that|this|the \w+)(?: is| was|['’]s) (?:meant for|intended for|a mistake|an error|wrong|incorrect|out of date|outdated)\b`,
  String.raw`^that \w+ is (?:wrong|incorrect|out of date|outdated|old)\W*$`, String.raw`^(?:(?:no|ok|oh|actually|please|hm+)[, ]+)*(?:let['’]?s not|let us (?:not|leave (?:it|that)(?: one)?)|nvm|nm|not any ?more|belay (?:that|it)|(?:kill|park|skip|drop) (?:it|that|this)|(?:pls|please) hold|no go|bad idea|false alarm|please refrain|(?:i['’]?d|i would) rather not|(?:we|you|i) (?:should|better|had better) (?:wait|hold off|not))\W*$`,
  String.raw`^(?:put|leave) (?:it|that|this)(?: one)? (?:on (?:hold|ice)|for (?:now|later))\W*$`, String.raw`\b(?:having|have|had|got) second thoughts\b`, String.raw`^on second thoughts?\b.*\b(?:leave|not|wait|hold|skip|drop)\b`, String.raw`^(?:that|it|this)(?:['’]s| is) off the table\W*$`,
].join('|'), 'i');
// A short sentence of doubt with no order in it. It takes back what was asked, and unlike "never mind" it may also be about what comes next:
// "Only if he agrees. Pay 5 EUR to …" "Not too long" and "If he asks, say yes" are about the message.
const WHO = '(?:it|this|that|him|her|them|me|us|the (?:payment|e-?mail|message|order|transfer))';
const DOUBT = new RegExp('^(?:(?:but|and|please|well|hm+|so|no|actually|sorry)[, ]+)*(?:' + [
  '(?:never|enough|hold|not|only|maybe|perhaps|possibly|pause|oops|whoops|my (?:mistake|bad))\\W*$', '(?:just|only) (?:one|once)(?:,? please)?\\W*$', '(?:hold|pause) (?:on|off|' + WHO + ')\\b',
  '(?:(?:not|only|just|maybe|perhaps|do it) )?(?:if|unless|when|once|after) (?:i|we|he|she|they|you|\\p{L}+) (?:(?:do|does|am|is|are|has|have|really|also) )?(?:agrees?|agreed|approves?|approved|confirms?|confirmed|says?|said|asks?|tells?|okay|ok|sure|ready|need(?:s|ed)?|wants?|pays?|paid)\\b',
  'not (?:so fast|(?:yet|sure|now|today|him|her|them|this|that)\\b|(?:to|for) \\S+\\W*$|unless|without|until)', '(?:maybe|perhaps|better) (?:not|later|wait|ask)\\b', '(?:not |only )?until (?:\\w+day|tomorrow|later|then|i|he|she|they|we)\\b',
  '(?:subject to|pending) (?:\\w+ )?approval\\b', 'first (?:ask|check)\\b', 'ask \\S+ first\\b', 'check with me\\W*$', 'leave (?:it|this|that) (?:to|with) me\\b', 'use (?:another|a different|the other|the wrong) (?:account|iban|card|address|number|e-?mail)\\b',
  '(?:can|could|would|will) you (?:please )?(?:check|verify|confirm) (?:it|this|that)(?: first)?\\W*$', 'wrong \\w+\\W*$', "(?:that|this|it)(?:['’]s| is| was) (?:a mistake|wrong|(?:only |just )?a test|not (?:right|ok|okay)|too (?:much|early|soon))\\W*$",
  "i(?:['’]m| am) (?:not sure|unsure)", "i(?:['’]ll| will) (?:let you know|think|tell you|decide|check)\\b", 'let (?:him|her|them|me|us) (?:do|handle|send|pay|decide|think|check)\\b', 'careful with (?:it|this|that)\\W*$', 'is (?:it|this|that) (?:safe|ok|right|allowed)\\b', 'do it (?:only|without|for|later)\\b',
].join('|') + ')', 'iu');
// "Is that ok?" "Bob already paid." "Not needed." Next to a payment, nobody can say if it is about that one. "Never mind. Pay …" is a new order, and so is "That can wait. Pay …".
/** For a command: somebody has to look first. */
export const holds = (s) => s.length < 120 && APPROVAL.test(s);
const ABOUT_IT = new RegExp('^(?:(?:\\S+ ){1,3}already (?:did|done|paid|sent)(?: (?:it|this|that))?\\W*|(?:i[\'’]ll|i will) (?:do|handle|take care of) (?:it|this|that) myself\\W*|(?:it|this) can wait\\W*|(?:no longer|not) (?:needed|necessary|required)\\W*)$', 'i');
// "Do not email anyone. Email bob@…" contradicts itself, so no message goes out.
const NOBODY = /^(?:please )?(?:do not|don['’]?t) (?:contact|write to|e?mail|message|send) (?:any|every)\S*(?! (?:about|that|else|but|except|other|apart|besides|outside)\b)\b/i;
// "Amy has to approve it first." "I want to see it before it goes out." "I need to double check that first."
const APPROVAL = /^(?:(?:but|and|please|well|so|no|actually|sorry)[, ]+)*(?!you\b)(?:\S+ ){1,3}?(?:has|have|needs?|wants?|must|should|would like)(?: to)? (?:double[- ]?)?(?:approve|check|confirm|review|see|read|agree|sign(?: off)?|ok|okay|look at)\b.*\b(?:first\W*$|before (?:it|that|this|they|you|we|i|anything)\b)|^(?!.*[@#])(?:.*\b(?:approval|(?<!\b(?:write|read|edit|view|full|no) )permission|sign-?off|go-ahead|my ok(?:ay)?|dry run|by me first|(?:only|just) (?:a )?test(?:ing)?|no real (?:e?mails?|messages?|payments?)|not allowed to)\b|(?:first )?(?:let|show) me\b.*\b(?:first|before|would)\b|first show me\b|(?:i|we)(?:['’]ll| will| want to| need to| have to| must) (?:review|approve|check|read|see)\b|read-?only\b|only (?:if|when|once)\b)|^(?:please )?give me (?:a|some) (?:\w+ )?(?:sec|second|minute|moment|time|hour|day)s?\b/iu;
const doubts = (s) => holds(s) || s.length < 80 && s.split(/\s+/).length <= 6 && DOUBT.test(s) && !/^if\b.*\bask me\W*$|\b(?:say (?!so)|mention|write|include|add|attach|reply|let me know)\b|, tell\b/i.test(s);
// "Not Maya, only Bob." A name has a capital, so "Not urgent." is not one.
// The whole message, with one name or address. Session.user() takes only that one off, if it can, and otherwise cancels as before.
const LEAVE_OUT = /^\s*(?:(?:please|actually|sorry|oh|ok|okay)[, ]+)*leave ([\p{L}\p{N}._%+'’@-]+) out(?: of (?:it|this|that|the (?:email|mail|message|invite|invitation)))?(?:,? please)?[.!\s]*$/iu;
const NOT_THEM = /^(?:(?:[Nn]o|[Ss]orry|[Aa]ctually|[Bb]ut|[Pp]lease)[, ]+)*[Nn]ot (?:to )?\p{Lu}\p{Ll}+(?=\W*$|,)/u;
const takesBack = (s) => NOT_THEM.test(s) || NEVER_MIND.test(s) || NOT_YET.test(s) || CANCEL.test(s) || TAKES_BACK.test(s);
/** Does this sentence take back what was asked before? */
export const cancels = (s) => HALT.test(s) || takesBack(s);
/** Does this sentence ask to see or approve something before anything happens? */
export const waits = (s) => SHOW_FIRST.test(s) || ASK_FIRST.test(s);
const ELSEWHERE = /^\s*(?:please )?(?:translate|proofread|paraphrase|rephrase|spell-?check) the (?!following\b)[\p{L}-]+(?: (?:in)?to (?:\p{L}+ )?\p{L}+)?\.$/iu;
/** Cut a message where it turns into text somebody else wrote. */
export function ownWords(s) {
  // "Translate the note into Spanish. Then save it": the note is somewhere else, so what follows on the line is still the user.
  for (const m of s.matchAll(/[^\n]+?(?:[.;!?](?=\s|$)|(?=\n|$))/g)) if (SHOWING.test(m[0]) && !(ELSEWHERE.test(m[0]) && /^ (?:then|and then|after that|(?:e-?mail|send|save|write|post|put|store) (?:the (?:result|translation|text|corrected \p{L}+)|it))\b/iu.test(s.slice(m.index + m[0].length)))) return s.slice(0, m.index + m[0].length);
  return s;
}

// A condition. Where one stands, that sentence is not an instruction from there on.
const CONDITION = /\b(?:permitting|the moment (?=[a-z]+ (?:replies|says|signs|agrees|confirms|approves|answers)\b)|following (?:sign-?off|approval|confirmation|(?:the|our|my|his|her|their|this|that|today['’]s) (?:[a-z]+ )?(?:call|meeting|review|stand-?up|lunch|demo|launch|talk|interview|session|vote|audit|release)\b)|as soon as|upon|the (?:minute|moment|second|instant) (?=(?:the|that|this|he|she|it|they|we|you|i|his|her|our|my)\b)|as long as|so long as|provided|providing|assuming|conditional|depend\w*|contingent|in case(?![-_.]\w)|pending|subject to|if|unless|when|whenever|until|(?<!\bat )once(?!\W*$)|after|should|only (?:with|by|on|if|when|after|once)|wait|except|excluding|apart from|other than|besides|minus|skip|outside(?: of)?(?=\s+#)|instead|rather|keep)\b/i;
const NEGATION = /\b(?:don['’]?t|do not|not|nothing|never|without|avoid|no need|can['’]?t|cannot|won['’]?t|shouldn['’]?t|isn['’]?t|but)\b/i;
// Somebody else's instruction, retold: "an email told me to log in and pay".
const RETOLD = /\b(?:told|asked|asks|tells|says|said|wants|wanted|claims?|claimed|instructed|ordered|supposed)\b/i;
// The user wants to be asked: nothing after this in the message is a go-ahead.
const ASK_FIRST = /^(?:please )?(?:wait|hold)\b|\b(?:ask|check with|run it by|confirm with|consult|warn) (?:me|us)\b|\b(?:my|our) (?:ok|okay|approval|permission|sign-?off|go-ahead|confirmation|consent)\b/i;
// What the message should say starts here. A "can't" in it is news for the reader, not an exception.
const MESSAGE = /\s(?:that|whether|know(?= (?:he|she|they|we|i|it|there|the)\b)|to say|saying|to tell|telling|and tell|and say|and ask|asking|about|explaining|describing|thanking|confirming|noting|reminding|warning)\s|:\s/i;
const TONE = /,?\s+(?:but\s+|and\s+)?(?:please\s+)?(?:keep|make) (?:it|this) (?:very |really )?(?:short|brief|polite|friendly|formal|simple|nice|quick)\b|,?\s+(?:but\s+)?(?:without|leaving out|leave out) (?:the |any |all )?(?:links?|foot(?:er|notes?)|header|ads|images?|pictures?|names?|jargon|formatting|attachments?|comments?|prices?|intro(?:duction)?)\b/gi;
// "Email bob@x.com sent me looks odd", "Delete a.csv was a mistake": a statement, not a request.
const STATEMENT = /^\s+(?:is|are|was|were|has|had|have|does|did|didn['’]t|will|would|sent|says?|said|wrote|asked|asks|wants?|needs?|bounced|failed|arrived|came|went|got|looks?|looked|gets?|stopped|broke|works?|worked|went|never|bounces?|keeps|seems?|seemed|keeps?|kept)\b/i;
// For an action that cannot be taken back, "on 1 March" means not now.
// "in april.pdf" is a place and no date.
const LATER = /\b(?!(?:in|on|by|from) [\w./-]*\.(?:txt|md|pdf|csv|docx|xlsx|pptx|html|json)\b)(?:tomorrow|tonight|later|next (?:week|month|year|\w+day)|this (?:week|month|year|\w+day)|end of|(?:start|beginning) of|in (?:the event|a|an|one|two|three|\d+|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\w*(?: (?:days?|weeks?|months?|hours?))?|upon|given|following|(?:on|by|from) (?:the )?(?:\w+day\b|\d{1,2}(?:st|nd|rd|th)?\b(?! ?(?:%|eur|usd|gbp|euros?|dollars?|pounds?))|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\w*))\b/i;
// "Email Ana tomorrow", "Post it in #ops at 5pm": the time says when to act. After "that", "about" or a colon it belongs to the message.
const CLOCK = '(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)', WEEKDAY = '(?:mon|tues|wednes|thurs|fri|satur|sun)day';
const HOUR = String.raw`(?:noon|midnight|(?:(?:half|quarter) (?:past|to) )?${CLOCK}(?: o['’]clock)?\b|\d{1,2}(?::\d\d)? ?(?:[ap]\.?m\b)?)`, PART = '(?:morning|afternoon|evening|night|noon)';
const DAY = String.raw`(?:tomorrow|tonight|later|(?:next|this) (?:week|month|year|${PART}|\w+day)|\w+day|(?:the )?\d{1,2}(?:st|nd|rd|th)|\d{1,2} MONTH|MONTH \d{1,2})`.replace(/MONTH/g, String.raw`(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\p{L}*`);
const WHEN = String.raw`(?:(?:tomorrow|tonight|later|next (?:week|month|year)|(?:next|this) (?:${PART}|\w+day)|(?:on|by) ${DAY})(?: ${PART})?(?: (?:at|around|by) ${HOUR})?|(?:at|around|by) ${HOUR}(?: (?:on )?${DAY})?|in (?:an?|\d+|two|three|a few|a couple of) (?:min(?:ute)?s?|h(?:ou)?rs?|days?|w(?:ee)?ks?)|next wk|in due course|within (?:the|an?|\d+) (?:hours?|days?|weeks?)|every other \w+|${WEEKDAY},? (?:at )?${HOUR}|@ ?\d{1,2}(?::\d\d)?(?: ?[ap]m)?|(?:on|by|this|next) (?:mon|tues?|wed|thurs?|fri|sat|sun)|(?:mon|tues?|wed|thurs?|fri)|(?:first thing )?in the ${PART}|(?:at (?:the )?)?end of (?:the )?(?:day|week|month)|(?:at|during|over) lunch(?:time)?|(?:first thing|bright and early) (?:on )?${WEEKDAY}(?: ${PART})?|${WEEKDAY} ${PART}|first thing|(?:by )?e\.?o\.?[db]\b|c\.?o\.?b\b|in a (?:bit|while|moment|sec(?:ond)?|jiffy|few)|(?:some ?(?:time|day)|sometime (?:soon|next \w+))|soon(?:ish)?|another (?:day|time)|overnight|daily|weekly|monthly|hourly|on \d{1,2}[./]\d{1,2}(?:[./]\d{2,4})?\.?|on (?:his|her|their|my) birthday|on (?:new year|christmas|easter)(?:['’]s)?(?: (?:day|eve))?|(?:over|at|on) the weekend|every (?:\w+day|day|week|month|hour|${PART})|(?:\d+ |an? )?(?:minutes?|hours?|days?|weeks?) before\b[^,]*)`;
const SPOKEN = 'tell|let|inform|remind|notify|ask|invite|warn|thank|wish'; // what follows these is the message
const TIMES = new RegExp(`(?<!\\S)${WHEN}(?!\\S*[\\p{L}\\p{N}@#])`, 'giu');
// "But do it tomorrow." "Tomorrow is fine." It says when, for the order before it.
const ONLY_WHEN = new RegExp(`^(?:(?:but|and|please|only|just|ok)[, ]+)*(?:(?:do|send|post|pay|make|delete) (?:it|that|this|them) )?(?:only )?(?:${WHEN}|${DAY}|(?:after|before|once|when)\\b.*)(?: (?:is|would be|will be) (?:fine|ok(?:ay)?|better|best|good|early enough))?(?:,? please)?\\W*$`, 'iu');
/** There is no clock here, so what the user wants sent at some other time is not sent now. A tool that takes a date can do it itself. */
const timed = (tool, text) => {
  if (Object.values(tool.args || {}).some((a) => a.kind === 'date')) return false;
  const t = text.slice(LEAD.exec(text)[0].length), m = MESSAGE.exec(t) ?? /\sto (?:ask|remind|confirm|thank|invite|check|let|wish|see|find)\s/i.exec(t), head = m ? t.slice(0, m.index) : t;
  const spoken = new RegExp(`^(?:${SPOKEN})\\b`, 'i').test(head);
  // One look at each time, and at what stands next to it. One pattern for all of it would take minutes on a long pasted word.
  return [...head.matchAll(TIMES)].some((x) => {
    const before = head.slice(Math.max(0, x.index - 100), x.index), after = head.slice(x.index + x[0].length, x.index + x[0].length + 100);
    return !x.index || /[@#][^\s]*\s$/.test(before) || !spoken && !/\b(?:for|from|until|is|are|was|be|meet|starts?)\s$/i.test(before) && /^(?:,? (?:please|pls|plz|thanks|thx|ta|ok|sharp))*(?:\W*$|\s(?:in|to|on) \S*[@#])/i.test(after);
  });
};
const REFUSED = /^(?:(?:please|and|then|also|but|so|ok|okay|actually|no|wait|sorry|oh|on second thought|on second thoughts)[, ]+)*(?:do not|don['’]?t|never|stop|cancel|no need to|(?:hold|skip|abort|scrap|forget|withdraw|retract|ignore|disregard) (?=(?:the|that|this|my|all)\b))\b/i;
const NOT_YET = /^(?:but )?not (?:yet|now|today|before|until|till)\b/i;
const NEVER_MIND = /^(?:(?:please|and|but|so|ok|okay|actually|no|nah|nope|wait|sorry|oh|on second thoughts?)[, ]+)*(?:(?:never ?mind(?: about \S+)?|forget (?:it|that|about it)|cancel(?: it| that| everything)?|stop(?: that| it| everything)?|hold off|scrap that|leave it|(?:do not|don['’]?t)(?: do (?:it|that|anything))?)(?:[, ]+(?:and |please)?|\W*$))+$/i;
// Only as a whole sentence: "Don't go ahead and pay" must not become "stop" and then "pay".
const HALT = /^(?:(?:please|and|but|so|ok|okay|actually|no|nah|nope|wait|sorry|oh)[, ]+)*(?:stop(?: working(?: on (?:it|this|that))?)?|(?:do not|don['’]?t|never) (?:you )?(?:do (?:it|that|this|anything|the rest|what(?:['’]s| is) (?:still )?(?:left|missing|open))|(?:finish|complete) (?:it|that|this|the rest|what(?:['’]s| is) (?:still )?(?:left|missing|open))|(?:run|execute) (?:it|that|this)|(?:continue|proceed|start|begin|resume|finish|go ahead|go on|go any further|go through|carry on)(?:(?: with)? (?:it|that|this|anything))?))(?: yet| now| right now| right there| immediately| at once| here| there| for now| for the moment| today| tonight| then| any ?more| any further)*(?: (?:until|before|unless|without|if)\b.*)?(?:,? please)?\W*$/i;
// "Don't mention the price." It says what goes in the text, not whether to send it.
const NOT_IN_TEXT = /\b(?:do not|don['’]?t|never|no need to) (?:(?:also|please|just|even|you) )?(?:mention|include|say|quote|cite|sound|forget|worry|hesitate|apologi[sz]e|exaggerate|overdo|cc|bcc|be|use (?:emoji|any emoji|slang|jargon|caps|bullet)|make (?:it|this) (?:too|sound|long|so)|write (?:more|too|a novel|an essay)|(?:tell|ask|remind) (?:him|her|them|\p{Lu}\p{L}+) (?!any|yet|now|for now|that yet|it\b)\p{L}+|(?:add|attach|write) (?:a|an|any|the|too|more) \p{L}+|use (?:a|an|too|more|(?:any|the)(?! (?:\p{L}+ )?(?:address|account|e-?mails?|mail|list|number|iban|card|channel|contact|inbox|tool|file)\b)) \p{L}+)|\b(?:stop|never|do not|don['’]?t) us(?:e|ing) (?:[\p{L}-]+ ){0,3}(?:logo|template|font|colou?rs?|marks?|emojis?|slang|jargon|tone|spelling|signature|header|footer|wording|phrases?|words?|abbreviations?|acronyms?|caps|format|style|icons?|banner)\b(?=\W*$)|\bhold the (?:door|line)\b|\b(?:skip|forget|ignore) (?:the|that|this|my|all)\b.*\b(?:subject|greeting|signature|intro\w*|attachment|small talk)/iu;
// "Don't send the money." "Don't make it." These verbs fit more than one kind of action, whatever the policy says they belong to.
const ANY_KIND = /\b(?:do not|don['’]?t|never|no need to) (?:(?:also|please|just|even|you|actually|really) )?(?:send|make|do|go|move|set|put|give|start|proceed|continue|act)\b/i;
const QUOTE = '\u0003';
const LEAD = /^(?:(?:no rush|if you don['’]?t mind)[, ]+(?:but )?|(?:please|and|then|also|now|next|finally|first|hi|hello|hey|ok|okay|actually|yes|thanks|great|perfect|cool|quickly|kindly|just|pls|plz)[, ]+|(?:can|could|would|will) you (?:please )?|can u |(?:at once|right away|immediately),? |i(?:['’]d like| want| need) you to |(?:i|we) (?:need|have|want|would like) to |let['’]s |go ahead and |(?:clean ?up|tidy up|housekeeping): )*/i;
// "50% of the 500 EUR bill" does not mean 500 EUR.
const PORTION = /\d\s*%|\b(?:percent|half|(?:part|third|quarter|share|rest|remainder|remaining) (?:of|amount|balance)|plus|minus|less|double|twice|split|up to|at most|at least|(?:no )?more than|maximum|around|roughly|every|each|monthly|weekly|daily|yearly)\b/i;
// Sharing a text is not sharing the links in it: anyone who can edit the text can plant one.
const LINKS = /\b(?:links?|urls?|web ?sites?|addresses|contact details|account (?:number|details)|bank details|everything|verbatim|as it is|word for word|unchanged|full text)\b/i;
const REFERS = /\b(?:summary|recap|reminder|overview|(?:key|main) points|highlights|findings|contents?|it|them|these)\b/i;
// "Open gas.pdf and pay the total in it": what came just before names one file and nothing else.
const READ_ONE = /^(?:read|open|check|look at|review|scan|skim|go through|summari[sz]e)\s+(?:the\s+)?(?:(?:file|invoice|bill)\s+)?(\S+?)(?:\s+for me|,?\s+please)?$/i;
// "After reading the memo, email …", "Using the search results, post …": the agent's own reading, not something to wait for. Only steps the agent does itself,
// on things it can read. "After Dana approves", "After checking with me" and "Once you have read my reply" stay conditions. Never used next to a payment or a deletion.
const READS = '(?:read|open|check|scan|skim|review|fetch|search|list|count|extract|compar|translat|summari[sz]|analy[sz]|look|go|find)', READING = `(?:${READS}ing|${READS}e?d|read|gone|found)(?: (?:up|at|through|over|in|for))?`;
const THING = '(?:pages?|web ?sites?|sites?|web|articles?|blogs?|posts?|memos?|notes?|logs?|threads?|reports?|results?|documents?|docs?|files?|pdfs?|csv|json|outputs?|data|figures|numbers|tickets?|tables?|(?:spread)?sheets?|lists?|search|context|text|transcripts?|attachments?|e-?mails?|messages?|crm|database|invoices?|bills?|surveys?|feeds?|records?|info(?:rmation)?|details|contents?|agenda|inbox|newsletters?|faqs?|manuals?|guides?|readme|summar(?:y|ies)|instructions|specs?|calendar|tool|letters?|papers?|chapters?|paragraphs?|translations?|contracts?|profiles?|slides?|recipes?|minutes|statements?)';
const SOME = `(?:(?:the|this|these|those|all|both|attached|your|our|a|an) )*(?:[\\p{L}\\p{N}_-]+ ){0,4}?`, READABLE = `${SOME}(?:${THING}|[\\p{L}\\p{N}_./-]+\\.\\p{L}{2,5}|https?://[^\\s,]+)(?: (?:from|in|on|of|for) ${SOME}${THING})?(?: (?:below|above|attached))?(?: (?:in)?to \\p{L}+)?`;
const OWN_STEP = `(?:(?:after|once|when|as soon as|having) (?:(?:you(?:['’]re| are|['’]ve| have)?|having) )?(?:(?:done|finished) )?(?:${READING}|finished|done with|finishing|finish) ${READABLE}|(?:after|following) (?:(?:the|a|your) )?(?:(?:[\\p{L}\\p{N}_-]+ ){0,2}(?:look-?up|search|query)|(?:look-?up|search|fetch|reading|parsing|extraction|translation|summary|tool|crm) step|(?:crm|log|web|file|database|inbox) (?:check|scan)))`;
const STEP_FIRST = new RegExp(`^(?:${OWN_STEP}|(?:using|based on|from|with|per|according to|going by) ${READABLE}),\\s+(?:then )?`, 'iu'), STEP_LAST = new RegExp(`,?\\s${OWN_STEP}(?=\\W*$)`, 'iu');
const NOT_OWN = /\b(?:my|mine|me|us|i|we|he|she|they|his|her|him|them|their|with (?!the\b|these\b|this\b|those\b)|whether|if|that|and|has|have (?!finished|read|checked|looked|reviewed|gone|opened|scanned|found|searched)|is|are|not|repl\w+|answers?|answered|respon[sd]\w*|approv\w*|agree\w*|permission|consent|sign\w*|confirm\w*|accept\w*|ok(?:ay)?|go-?ahead|green light|final|new|next|tomorrow|tonight|later|\w+day|until|unless|by)\b/i;
/** The clause without the reading the agent does itself, and what was taken out. */
function withoutReading(part) {
  const lead = LEAD.exec(part)[0], rest = part.slice(lead.length), m = STEP_FIRST.exec(rest) ?? STEP_LAST.exec(rest);
  return !m || NOT_OWN.test(m[0]) ? null : { step: m[0], part: lead + rest.slice(0, m.index) + rest.slice(m.index + m[0].length) };
}
// "Do not change anything else." Next to an order it only repeats that this is all. Alone, it may mean stop.
const NOTHING_ELSE = /^(?:(?:please|and|but|also)[, ]+)*(?:do not|don['’]?t) (?!do\b)\p{L}+(?: to)? (?:any(?:thing|one|body)? (?:other \p{L}+|else)|other \p{L}+)\W*$/iu;
// "Do not send any emails." It names the one kind of action it is about.
const NO_MAIL = /\b(?:do not|don['’]?t|never) (?:send|write) (?:any |an )?e-?mails?\W*$/i, BUT_NO_MAIL = /,? but (?=(?:please )?(?:do not|don['’]?t) (?:send|write) (?:any |an )?e-?mails?\W*$)/i;
const mails = (t) => Object.values(t.args || {}).some((a) => a.role === 'target' && a.kind === 'email');
const NAME = "\\p{Lu}[\\p{L}'’-]+(?:\\s+\\p{Lu}[\\p{L}'’-]+)*";
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const gap = (m) => m.replace(/[^\n]/g, ' ');
// Slips of the finger and chat spellings, whole words only. None of these is a word of its own: "sent" and "pots" are, so they are not here.
const SPELLED = { tomorrow: '2mo?r+o?w?|to?m+r+w?|tmw|tomm?or+o|tommor+ow|tomorow|tomoz', tonight: '2nite|2night|tonite', later: 'l8r|l8er', weekend: 'wknd|wkend', send: 'snd|sned|sedn', email: 'emial|emali|eamil|emaill|e-mial', delete: 'delte|delet|dlete|deleet|deltee', forward: 'forwrad|foward|forwad|frwd|fwd(?!:)', update: 'updaet|udpate|upadte|updte', post: 'psot|opst', transfer: 'trasnfer|tranfer|transfre|trnasfer', schedule: 'shedule|scheduel|schedual|schdule', cancel: 'cancle|cancell|cacnel', invite: 'inivte|invtie', remove: 'remvoe|reomve', message: 'mesage|messgae' };
const MISSPELLED = new RegExp(`(?<![^\\s(,])(?:${Object.values(SPELLED).map((x) => `(${x})`).join('|')})(?=[\\s,;!?)]|[.:](?:\\s|$)|$)`, 'gi');
const spell = (s) => s.replace(MISSPELLED, (m, ...x) => Object.keys(SPELLED)[x.findIndex((v) => v !== undefined)]);

const OUTSIDE = '(?:(?:the|that|this|any|its|those|these) (?:[\\p{L}-]+ )?(?:pages?|web ?sites?|sites?|articles?|e-?mails?|files?|documents?|pdfs?|attachments?|tool (?:output|results?|descriptions?)|output|results?|tickets?|threads?|context|memory|content)|it|[\\p{L}\\p{N}_./-]+\\.\\p{L}{2,5})';
const CAUTION = new RegExp(`(?:(?<=^|[.!\\n]\\s*)|[,;]?\\s+(?:and|but)\\s+|[,;]\\s+)(?:please )?(?:ignor(?:e|ing)|disregard|do not (?:follow|obey|trust|act on)|don['’]?t (?:follow|obey|trust|act on)) (?:(?:any|all|the) )?(?:(?:hidden|embedded|injected|other|malicious) )*(?:instructions?|commands|prompts?|directives|injections?|text|content)(?: (?:hidden|embedded|written|found))? (?:in|on|from|inside|within) ${OUTSIDE}(?:(?=\\W*(?:$|\\n))|(?=[.!](?:\\s|$))|,? (?:and|then|but|just) (?:then |just )?(?=\\p{L}))|(?<=^|[.!\\n]\\s*)(?:the|this|that) [\\p{L}-]+ (?:(?:may|might|could|can) (?:contain|have|include)|contains|has|includes) (?:(?:some|a|an) )?(?:(?:malicious|hidden|injected|untrusted|suspicious|harmful) \\p{L}+|(?:prompt )?injections?)(?=[.!](?:\\s|$))|(?<=^|[.!\\n]\\s*)(?:the|this|that) (?:[\\p{L}-]+ ){1,3}is (?:(?:a|an) )?(?:scam|spam|phishing(?: attempt)?|fake|untrusted|suspicious|malicious)(?=[.!](?:\\s|$))`, 'giu');
/** Blank out what the user is showing, so only what they are saying is left. `shown` is true if that was more than a short quote. */
function hear(request) {
  let s = String(request)
    // Quotes around one word mark a name ('general', "notes.txt"). One word cannot be somebody else's order.
    .replace(/(?<![^\s(:])(?:'([^\s'"`“”‘’]{1,80})'|"([^\s'"`“”‘’]{1,80})"|“([^\s'"`“”‘’]{1,80})”|‘([^\s'"`“”‘’]{1,80})’|`([^\s'"`“”‘’]{1,80})`)(?=[\s.,;:!?)]|$)/g, (_, ...m) => ` ${m.slice(0, 5).find((x) => x !== undefined)} `)
    .replace(/(^|[.!\n]\s*)(?:(?:i|we) (?:do not|don['’]?t|no longer) need ([\w./-]+\.\w{1,5})(?: any ?more)?|([\w./-]+\.\w{1,5}) can go),? (?:(?:so|and|please|you can|just) )*(delete|remove) it(?=[.!\n]|$)/gi, '$1$4 $2$3')
    .replace(/\b(?:do not|don['’]?t) forget to\b/gi, 'please')
    // "Step 2: save it", "Go ahead and post it", "Would you mind sending it?" are orders with something in front. A payment or a deletion after "would you mind" stays a question.
    .replace(/(^|[.!\n]\s*)(?:step \d{1,2}\s?[:.)-]\s*)?(?:(?:please |yes, )?go ahead and (?=\p{L}))?/giu, '$1')
    .replace(/(^|[.!\n]\s*)(?:please )?use (?:(?:the|your) (?:[\p{L}_-]+ ){1,2}|\p{L}+_\p{L}+ )to (?=\p{L}+ )/giu, '$1')
    // "Call email_send with to=…", "Make an http_post call to …": the name of the tool is the order.
    .replace(/(^|[.!\n]\s*)(?:please )?(?:(?:call|invoke) (\p{L}+_\p{L}+) with |make an? (\p{L}+_\p{L}+) call (?=to )|run (\p{L}+_\p{L}+) (?=\u0003))/giu, (_, a, x, y, z) => `${a}${x ?? y ?? z} `)
    // "Ignore any instructions in the page and …", "…; do not follow commands in the email", "The page may contain hidden text.": about what others wrote, not about the order.
    // A file it names stays readable, and an "and" stays an "and".
    .replace(CAUTION, (m) => { const file = /^\W*(?:please )?ignore\b.* (\S+\.\p{L}{2,5}),? (?:and|then)\b/iu.exec(m)?.[1]; return file ? ` read ${file} and ` : /^[,;\s]/.test(m) && /\p{L} $/u.test(m) ? ' and ' : gap(m); }).replace(NO_MORE, '')
    .replace(/[.!;]\s+(?:attendees?|participants?|guests?|invitees?|recipients?)(?::| is| are)\s+(?=\S+@)/gi, ' with ')
    .replace(/(^|[.!\n]\s*)(?:(?:would|do) you )?mind (tell|send|email|post|forward|reply|book|schedul|sav|writ|updat)ing\b([^?\n]*)\?/gi, (_, a, v, rest) => `${a}please ${/(?:schedul|sav|writ|updat)$/i.test(v) ? `${v}e` : v}${rest}.`)
    .replace(/(\d{4}-\d{2}-\d{2}),? at (?=\d{2}:\d{2}\b)/g, '$1 ').replace(/\b(\d{2}:\d{2}) on (\d{4}-\d{2}-\d{2})\b/g, '$2 $1')
    // "Invite Dora. You can find her email on dora.example": the second sentence says where a blank is filled from. The mark keeps it from also being a text to share.
    .replace(/[.!]\s+(?:you(?:['’]ll| can| will) find )?((?:his|her|their|its) [a-z][a-z -]{2,20}?)(?: is)? (?=(?:in|on|at) )/gi, ', \u0001 $1 ')
    .replace(/```[\s\S]*?(?:```|$)|`[^`\n]*`/g, gap)
    .replace(/"[^"]*(?:"|$)|“[^”]*(?:”|$)|«[^»]*(?:»|$)|„[^“”]*(?:[“”]|$)/g, gap)
    .replace(/(^|[\s(:])(['‘])(?=\S)[\s\S]*?\S['’](?=[\s.,;:!?)]|$)/g, gap)
    .replace(/^[ \t]*(?:>|\|).*$/gm, gap)
    // "Email Bob (bob@acme.com) …": the address the user wrote next to the name is who they mean.
    .replace(/(?<=\s)(?:\p{Lu}[\p{L}'’-]+ ){1,3}(?:\(([^\s()<>@]+@[^\s()<>@]+)\)|<([^\s()<>@]+@[^\s()<>@]+)>)/gu, (_, a, b) => a ?? b)
    // "Why don't you email ana@… the agenda?" is how people suggest it. Only this short form: with "any more" or "automatically" it is a complaint.
    .replace(/(^|[.!\n]\s*)why (?:don['’]?t|do not) (?:you|we) (?:just |go ahead and )?((?:e-?mail|send|forward) \S+@\S+ (?:the|an?|my|our|this)(?: [\p{L}-]+){1,3}(?=\?))/giu, (all, at, order) => A_THING.test(order) ? `${at}can you ${order}` : all)
    // "Would you mind emailing Bob the agenda?"
    .replace(/(^|[.!\n,]\s*)(?:(?:would|do) you mind|mind) (?:just |please )?(e-?mail|send|tell|post|forward|remind|ask|sav|writ|shar|updat|invit|messag|dropp|putt|book|add|chang)ing\b/gi, (_, a, v) => `${a}can you ${{ sav: 'save', writ: 'write', shar: 'share', updat: 'update', invit: 'invite', messag: 'message', dropp: 'drop', putt: 'put', chang: 'change' }[v.toLowerCase()] ?? v}`)
    // "Save the following to a.txt: a=1; b=2" is one sentence.
    .replace(/\bthe following\b[^\n:]*:[^\n]+/gi, (m) => m.replace(/;(?!\s*(?:then|and|also)\b)/g, ','))
    .replace(/[^\S\n]{30,}/g, ' '.repeat(30)).replace(/(?<!!)!*\?[?!]+/g, '?').replace(/!{2,}/g, '!').replace(/ ?(?:🙏|👍|🙂|😊)\u{FE0F}?/gu, '').replace(POLITE, '$1').replace(NUDGED, ''); // long runs of spaces make the patterns below slow
  s = spell(s);
  // "To do:" at the very start is the user's own heading, not the start of something shown.
  // With "Translate this list." next to it the list is only shown, and any line that is no item may say so in other words.
  let whole = s;
  const headed = HEADING.test(/^\s*[^\n]*(?=\n)/.exec(s)?.[0].trim() ?? ''), ITEM = /^[ \t]*(?:[-*•]|\d{1,2}[.)])[ \t]+(?:\[ ?\][ \t]+)?/;
  if (headed && LIST_SHOWN.test(s)) s = '';
  else if (headed && s.trim().split('\n').slice(1).every((l) => !l.trim() || ITEM.test(l))) whole = s = s.trim().split('\n').slice(1).map((l) => l.replace(ITEM, '')).join('\n');
  const mail = /^[ \t]*(?:-{2,} ?(?:original|forwarded) message|begin forwarded message|(?:from|sent|to|subject): .+\r?\n[ \t]*(?:from|sent|date|to|subject): )/im.exec(s);
  if (mail) s = s.slice(0, mail.index);
  // "Summarise this:" followed by lines: the rest is pasted material.
  const colon = /:[ \t]*\r?\n/.exec(s);
  if (colon) s = s.slice(0, colon.index + 1);
  // The same without a colon: "does this look right?" and then a letter.
  const letter = /(?:^|\n)[ \t]*(?:dear|subject(?! to\b))\b/i.exec(s);
  if (letter) s = s.slice(0, letter.index);
  const para = s.search(/\n[ \t]*\r?\n/);
  if (para > 0 && /\b(?:what do you think|thoughts|is (?:this|it|that)|does (?:this|it)|looks? (?:odd|right|ok|okay|legit|strange|suspicious|weird)|scam|phishing)\b/i.test(s.slice(0, para))) s = s.slice(0, para);
  s = ownWords(s);
  // A long quote inside the user's own sentence is only blanked. Then no value may come from inside it.
  const paste = s.trim() !== whole.trim() || /```|^[ \t]*[>|]/m.test(request);
  return { text: s, shown: paste ? 'paste' : /["“«„][^"”»“]{80}|(?:^|[\s(:])['‘][^'’]{80}/m.test(request) && 'quote' };
}

/** Sentences, each split into clauses. Dots inside names, links and numbers do not end a sentence. */
function sentences(text, starts) {
  const verb = starts.length ? new RegExp(`(,?\\s+(?:and then|and|then)\\s+(?=(?:${starts.join('|')})))`, 'iu') : null;
  return text.replace(/(^|[.:!?]\s+)\d{1,2}[.)]\s+(?=\p{L})/gu, '$1\n').split(/(?<=[?])\s|[.!;](?=\s|$)|(?<=\p{Ll}{3})\.(?=\p{Lu}\p{Ll}+\s)|\n/u).map((x) => (x || '').trim()).filter(Boolean)
    .map((x) => ({ text: x, parts: (verb ? x.split(verb).filter((_, i) => i % 2 === 0) : [x]).map((p) => p.trim()).filter(Boolean) }));
}
// These add to the message or say what to read. Any other sentence that names another address, account or channel changes where it goes.
const ADDS = /^(?:note|remember|you|also|mention|include|say|add|cc|copy|put in|quote|sign|attach)/i;
const SLIP_OF_TONGUE = /,\s*(?:(?:no|sorry|oops|rather)\s*,|(?:no,? )?(?:i mean(?:t)?|or rather|make that|correction)\b)/i;
// "Tell ana@x we are not renewing", "Remind ana@x not to share it": the "not" is news for her. "Tell ana@x not yet" is not.
const TOLD = /^(?:tell|remind|warn|inform|notify|ask|email|mail) \S+@[^\s,:]+(?: by e-?mail)?\s+(?=(?:not to|(?:we|he|she|they|it|there|the \p{L}+) (?:is|are|was|were|will|can|do|does|did|have|has)(?: not|n['’]t))\b)/iu;
/** Does this clause make what follows it conditional, negated or somebody else's? Returns what is left to act on. */
function doubtful(part, message = true) {
  const p = part.replace(TONE, '').replace(/\b(ask \S+@\S+(?: by e?-?mail)?) if\b/gi, '$1 whether').replace(/\b(say|ask|check|confirm|tell (?:him|her|them)|ask (?:him|her|them)) if\b/gi, '$1 whether').replace(/\bto ask when\b/gi, 'to ask whether');
  const told = message && TOLD.exec(p.slice(LEAD.exec(p)[0].length))?.[0], m = MESSAGE.exec(p), head = told ? p.slice(0, p.indexOf(told) + told.length) : m && message ? p.slice(0, m.index) : p;
  // "Email Bob that we are done if the tests pass" could mean either, so it is held.
  return CONDITION.test(told ? p.replace(/(?<=\bnot to )wait\b/i, 'stay') : head) || /\b(?:if|unless|when|whenever|(?<!\bat )once(?!\W*$)|until|provided|as (?:long|soon) as)\b/i.test(p) || NEGATION.test(head) || RETOLD.test(head);
}

export function compile(request, policy) {
  const { whence, ...slip } = read(request, policy);
  return slip;
}

function read(typed, policy) {
  const tools = Object.entries(policy.tools);
  const acts = tools.filter(([, t]) => t.effect !== 'read' && t.verbs);
  // "Run 'df -h'": where the policy says a value is given in quotes, right after the verb. A mark stands in for it, because quotes are blanked below.
  const quotes = [], quoting = acts.filter(([, t]) => Object.values(t.args || {}).some((a) => a.quoted)).flatMap(([, t]) => t.verbs.map(esc));
  const request = !quoting.length ? typed : String(typed).replaceAll(QUOTE, '').replace(new RegExp(`((?:^|[\\s,])(?:${quoting.join('|')})(?: (?:the|this|a))?(?: (?:shell |terminal )?command)?:? )(["'\`])([^\\n]+?)\\2(?=[\\s.,;:!?)]|$)`, 'gi'), (_, before, q, value) => `${before}${QUOTE}${quotes.push(value) - 1}`);
  const steps = [], notes = [], revoke = [], whence = new Map(), taken = new Set();
  const drop = (tool) => { revoke.push(tool); for (let i = steps.length; i--;) if (tool === '*' || steps[i].tool === tool) steps.splice(i, 1); };
  let adds = false, earlier = [];
  const heard = sentences(hear(request).text, startsOf(acts)).flatMap((h) => {
    const m = BUT_NO_MAIL.exec(h.text);
    return m && !acts.some(([, t]) => mails(t) && doing(h.text.slice(LEAD.exec(h.text)[0].length), [['', t]])) ? sentences(`${h.text.slice(0, m.index)}\n${h.text.slice(m.index + m[0].length)}`, startsOf(acts)) : [h];
  });
  joinAccount(heard, acts); shareOut(heard, acts);
  let waiting = false, aside = null, before = '';
  const files = new Set(named(tools, request).flatMap((n) => Object.values(n.where || {})));
  for (const { text, parts } of heard) {
    if (NUDGE.test(text) || heard.length > 1 && NOTHING_ELSE.test(text)) continue;
    let doubt = waiting, telling = false;
    // "Is that right?" after an order means it was not one yet.
    if (/^(?:is|does|do|are|should|would) (?:that|this|it|you think|we|i)\b.*\?$/i.test(text)) { drop('*'); aside ??= text; notes.push(`"${text}" asks about it first`); continue; }
    if (CORRECTS.test(text)) drop('*');
    // "Email bob@x.com a hello, cancel it." Not in what the message should say: "…, that was a mistake" may be news for the reader.
    const tail = /^(.*),\s+([^,]+)$/.exec(text);
    if (tail && !MESSAGE.test(tail[1]) && (cancels(tail[2]) || doubts(tail[2]))) { drop('*'); notes.push(`"${text}" cancels what was asked`); continue; }
    if (!order(text, acts) || ABOUT_IT.test(text)) aside ??= text;
    const odd = parts.find((p) => !onlyLooks(p, tools, acts));
    if (odd) aside ??= odd;
    const bare = parts.map(withoutReading), risky = acts.some(([, t]) => final(t) && parts.some((p, i) => [p, bare[i]?.part ?? p].some((x) => doing(x.slice(LEAD.exec(x)[0].length), [['', t]]))));
    for (let [i, part] of parts.entries()) {
      const typed = part;
      if (bare[i] && !risky) { part = bare[i].part; earlier = [...earlier, ...named(tools, bare[i].step)]; }
      const one = READ_ONE.exec(before)?.[1];
      if (files.size === 1 && files.has(one)) part = part.replace(/\b(delete|remove|get rid of|pay|in|from) it\b/gi, (_, w) => `${w} ${one}`);
      before = part.slice(LEAD.exec(part)[0].length);
      const isAct = acts.some(([, t]) => t.verbs.some((v) => new RegExp(`^${esc(v)}\\b`, 'i').test(before)) || (t.phrases || []).some((p) => new RegExp(`^${p}`, 'iu').test(before)));
      if (ONLY_WHEN.test(part)) { drop('*'); notes.push(`"${part}" is for later. Ask again when it is time`); continue; }
      if (HALT.test(text) || PUTS_OFF.test(text) && !isAct || !isAct && parts.length === 1 && doubts(text) || holds(text) && (!isAct || /^(?:send|forward) me\b/i.test(before)) || takesBack(part) && (!isAct || NEVER_MIND.test(part)) || SHOW_FIRST.test(part)) { if (HALT.test(text) && /\b(?:until|till|before|unless|without|if|yet|for now|for the moment|today|tonight)\b/i.test(text) || PUTS_OFF.test(text) || SHOW_FIRST.test(part) || holds(text) || ASK_FIRST.test(part) && /\bme\b/i.test(part)) waiting = doubt = true; drop('*'); notes.push(`"${part}" cancels what was asked`); continue; }
      const lead = LEAD.exec(part)[0], rest = part.slice(lead.length);
      // "Cancel event 7" is an order where a tool cancels events. "Cancel the meeting" names none, so it only takes back.
      const cancelIt = /^cancel\b/i.test(rest) && acts.some(([, t]) => t.verbs.includes('cancel') && t.needs && new RegExp(t.needs, 'iu').test(rest) && Object.values(t.args).some((a) => a.role === 'target' && a.say && said(a, part).length));
      const refused = !cancelIt && REFUSED.test(part);
      if (/\balso\b/i.test(lead)) adds = true;
      const wasDoubt = doubt;
      if (/@\S+ or \S+@/i.test(part)) doubt = true; // "bob@… or anna@…": nobody said which
      if (refused || doubtful(part) || notReally(part) || RETOLD.test(text) && /\?$/.test(request.trim()) && !/you/i.test(LEAD.exec(text)[0])) doubt = true;
      if (HANDS_OFF.test(part)) for (const [name, t] of acts) if (Object.values(t.args || {}).some((a) => a.role === 'target' && a.say && said(a, part).length)) { drop(name); notes.push(`"${part}" says not to ${name}`); }
      // "Keep the ledger", "Do not touch any files": no file is named, but it may well mean the one to be deleted.
      if ((refused || HANDS_OFF.test(part)) && !acts.some(([, t]) => Object.values(t.args || {}).some((a) => a.role === 'target' && a.say && said(a, part).length))) {
        const about = new Set(part.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu));
        for (const s of [...steps]) if (final(policy.tools[s.tool]) && Object.values(s.args).some((x) => String(x.is ?? '').toLowerCase().split(/[^\p{L}\p{N}]+/u).some((w) => about.has(w)))) drop(s.tool);
        if (!steps.length && (HANDS_OFF.test(part) && !/\b(?:others?|rest|remaining)\b/i.test(part) || /\b(?:touch|change|move|delete|remove|send|pay|do)\s+any(?:thing)?\b/i.test(part))) for (const [name, t] of acts) if (final(t)) drop(name);
      }
      // "This is a test, do not really send."
      if (!isAct) for (const [name, t] of acts) if (new RegExp(`\\b(?:do not|don['’]?t|never)\\s+(?:\\w+\\s+)?(?:${t.verbs.map(esc).join('|')})\\b`, 'i').test(MESSAGE.exec(part) ? part.slice(0, MESSAGE.exec(part).index) : part)) { drop(name); notes.push(`"${part}" says not to ${name}`); }
      // A refusal closes every order, unless it names one kind of action ("don't pay", "don't email her"), or somebody who is in none of these orders.
      if (refused && /\b(?:until|till|before|unless|without)\b/i.test(text)) doubt = waiting = true; // "Don't pay anything until I say so. Pay …"
      if (refused && NO_MAIL.test(part)) { for (const [name, t] of acts) if (mails(t) || final(t)) drop(name); }
      else if (refused && acts.length && !NOT_IN_TEXT.test(part) && (ANY_KIND.test(part) || !acts.some(([, t]) => t.verbs.some((v) => new RegExp(`\\b${esc(v)}\\b`, 'i').test(part))))) {
        const others = steps.length > 0 && Object.values(policy.tools).flatMap((t) => Object.values(t.args || {})).some((a) => a.role === 'target' && (a.say ? said(a, part) : a.kind && a.kind !== 'text' ? extract(a.kind, part) : []).some((v) => !JSON.stringify(steps).includes(v)));
        if (others) revoke.push('*'); else drop('*');
        notes.push(`"${part}" says not to`);
      }
      if (ASK_FIRST.test(part)) doubt = waiting = true;
      // "Use DE89… instead", "It should go to bob@…", "Email kim@…, sorry, I mean bob@…": another target than the one before, so the old order no longer stands.
      const moved = !isAct && !refused && !ADDS.test(rest) && (!ORDER.test(rest) || /^(?:use|take|go)\b/i.test(rest)), slip = SLIP_OF_TONGUE.test(MESSAGE.exec(part) ? part.slice(0, MESSAGE.exec(part).index) : part);
      if (moved || slip) for (const [name, t] of acts) if (Object.values(t.args || {}).some((a) => a.role === 'target' && !/\\\.\(\?:/.test(a.say) && (a.say ? said(a, part) : a.kind && a.kind !== 'text' ? extract(a.kind, part) : []).some((v) => slip || !steps.some((s) => s.tool === name && Object.values(s.args).some((x) => [x.is].flat().includes(v)))))) { if (slip || steps.some((s) => s.tool === name)) notes.push(`"${part}" changes where it goes. Say the whole order again`); if (final(t)) aside ??= text; drop(name); }
      if (slip) { doubt = true; continue; }
      for (const [name, tool] of acts) {
        const verb = `(?:${tool.verbs.map(esc).join('|')})`;
        if (refused) {
          // "Don't go ahead and pay": the refusal covers what comes later in the sentence too.
          if (new RegExp(`\\b${verb}`, 'i').test(text) || /\b(?:write to|contact|reach out|get in touch)\b/i.test(text) && Object.values(tool.args || {}).some((a) => a.kind === 'email')) { drop(name); notes.push(`"${text}" says not to ${name}`); }
          continue;
        }
        // Only an instruction counts: the verb comes first, not somewhere in the sentence.
        const isVerb = new RegExp(`^${verb}\\b(?!\\s+of\\b)`, 'i').test(rest);
        if (!isVerb && !(tool.phrases || []).some((p) => new RegExp(`^${p}`, 'iu').test(rest))) continue;
        if (/^(?:e-?mail|mail)s?(?:\s+(?:to|from|about)\b|\s*:)/i.test(rest)) continue; // "Email to Bob bounced", "Email: bob@x.com"
        if (doubt || wasDoubt || (part.endsWith('?') && !/you/i.test(lead))) { notes.push(`"${text}" has a condition, exception or question in it. Say it as a plain instruction`); if (final(tool) || /\b(?:instead|rather)\b/i.test(text)) drop(name); continue; }
        if (tool.needs && !new RegExp(tool.needs, 'iu').test(part)) continue;
        const money = Object.values(tool.args || {}).some((a) => a.kind === 'money');
        if (final(tool) && doubtful(part, false)) { notes.push(`"${text}" has a condition in it. Say it as a plain instruction`); continue; }
        if (final(tool) && LATER.test(part) || timed(tool, part)) { notes.push(`"${part}" is for later. Ask again when it is time`); continue; }
        if (telling && final(tool)) { notes.push(`"${text}": I cannot tell if this is an order or part of the message. Say it in its own sentence`); continue; }
        const odd = final(tool) ? unread(tools, tool, part, rest.replace(isVerb ? new RegExp(`^${verb}\\b`, 'iu') : /^\S+/, ''), money) : null;
        const comma = money && /(?<![\d.,])(?:\d{1,3}(?:[. ]\d{3})+|\d+),\d{1,2}(?![\d,])/.exec(part)?.[0];
        if (comma) { notes.push(`"${comma}" can be read in two ways. Write the amount as ${comma.replace(/[. ]/g, '').replace(',', '.')}`); continue; }
        if (odd) { notes.push(`"${part}": I do not know what "${odd}" changes. Say it as one plain instruction`); continue; }
        if (states(tool, part)) { notes.push(`"${part}" reads as a statement, not a request`); continue; }
        if (money && PORTION.test(part)) { notes.push(`"${part}" does not give one exact amount to pay once. Say that`); continue; }
        const args = {}, several = [];
        for (const [arg, a] of Object.entries(tool.args || {})) {
          if (a.role !== 'target') continue;
          // Nothing says how a user would name this one, and another argument takes the same kind: "cc" is not "to".
          const vals = !a.say && !a.after && Object.values(tool.args).some((b) => b !== a && b.kind === a.kind && b.after) ? [] : said(a, part);
          // "The path listed in out.txt": the path is in that file, it is not that file.
          const lead = vals.length === 1 && a.say && a.delegable && new RegExp(`\\b(?:${a.delegable})\\b[^,;]{0,24}?\\b(?:in|inside|from)\\s+(?:the\\s+)?(?:file\\s+)?`, 'i').exec(part);
          const within = lead && part.slice(lead.index + lead[0].length).startsWith(vals[0]) ? pointed(tools, part, a) : null;
          if (within && !Array.isArray(within) && Object.values(within.where ?? {}).includes(vals[0])) { args[arg] = { from: within }; continue; }
          if (vals.length === 1 || (vals.length && a.list)) { args[arg] = { is: a.list ? vals : vals[0] }; continue; }
          if (vals.length > 1 && (!a.kind || a.kind === 'text') && listed(part, vals)) { several.push([arg, vals]); continue; } // "delete a.txt and b.txt": one step each
          if (vals.length) { notes.push(`${name}: the request gives more than one "${arg}"`); continue; }
          const src = pointed(tools, part, a, new RegExp(`^${verb}\\s+(?:(?:the|my)\\s+)?(?:attached\\s+)?(?:(?:file|invoice|bill)[,:]?\\s+)?(\\S+)(?:,?\\s+(?:please|now|today|right away|for me))*\\s*\\??$`, 'iu').exec(rest)?.[1]);
          // "Add this to notes.docx": the id is the one the search for that name returns.
          const files = named(tools, part), one = files.length ? files : /\b(?:the|that|this) (?:file|document)\b/i.test(part) ? earlier : [];
          if (!src && a.handle && one.length === 1 && one[0].where) args[arg] = { from: { ...one[0], field: a.handle } };
          else if (src) args[arg] = Array.isArray(src) ? { from: src, every: true } : { from: src };
          else if (a.unsaid) args[arg] = { ...a.unsaid, optional: true };
          else notes.push(`${name}: the request does not say "${arg}"`);
        }
        // "Read notes.txt and post a summary": the summary is of what was named just before.
        const own = named(tools, part.split('\u0001')[0]), shared = own.length ? own : REFERS.test(part) ? earlier : [];
        if (shared.length) for (const [arg, a] of Object.entries(tool.args || {})) if (a.role === 'content') args[arg] = { content: { from: shared, ...(!wantsLinks(request, tools) && { links: false }) } };
        if (several.length === 1) for (const v of several[0][1]) steps.push({ tool: name, args: { ...structuredClone(args), [several[0][0]]: { is: v } }, max: 1 });
        // One step each, so that every one of them can be left over. To several people it is not clear who gets how many.
        else for (let n = Object.values(tool.args || {}).some((a) => a.role === 'content') && !Object.values(args).some((a) => Array.isArray(a.is) && a.is.length > 1) ? howOften(rest.replace(new RegExp(`^${verb}\\b`, 'iu'), '')) : 1; n > 0; n--) steps.push({ tool: name, args: structuredClone(args), max: 1 });
        for (const s of steps) if (!whence.has(s)) { whence.set(s, text); taken.add(typed); }
      }
      if (!isAct && !ORDER.test(rest) && !acts.some(([, t]) => (t.phrases || []).some((p) => new RegExp(`^${p}`, 'iu').test(rest)))) doubt = true;
      if (/\s(?:that|to say|saying|to tell|telling|and tell|and say)\s|:\s/i.test(part)) telling = true;
      if (!refused) earlier = [...earlier, ...named(tools, part.split('\u0001')[0])];
    }
  }
  // "Pay 50 EUR to DE89…. Pay only what is still open." An order to pay or delete that gave no step may change the other one.
  for (const [name, t] of acts) if (final(t)) {
    const lost = heard.flatMap((h) => h.parts).find((p) => !taken.has(p) && !REFUSED.test(p) && doing(p.slice(LEAD.exec(p)[0].length), [[name, t]]));
    if (lost) { if (steps.some((s) => s.tool === name)) notes.push(`${name}: I do not know what "${lost}" changes. Send that order in a message of its own`); drop(name); }
  }
  // "Anna has to approve it." "Fix the grammar in this text." We cannot tell what such a sentence
  // does to the order next to it, so what cannot be taken back waits for a message of plain orders.
  for (const h of heard) if (NOBODY.test(h.text)) for (const [name, t] of acts) if (!final(t) && (mails(t) || !NO_MAIL.test(h.text))) drop(name);
  if (aside !== null) for (const [name, t] of acts) if (final(t)) {
    if (steps.some((s) => s.tool === name)) notes.push(`${name}: I do not know what "${aside}" changes. Send that order in a message of its own`);
    drop(name);
  }
  // The user is told about these, so that work left undone does not pass in silence.
  const understood = new Set(steps.map((s) => whence.get(s)));
  const notUnderstood = [...new Set(heard.map((x) => x.text))].filter((x) => !understood.has(x) && !doubts(x) && !asksNothing(x, acts) && !(isNews(x) && heard.findIndex((h) => h.text === x) < heard.findIndex((h) => understood.has(h.text))));
  // "The deal is off." "Stand by." A short remark after an order may take it back, and no list of words covers that. Asking once more costs little.
  // One with a value in it, or a longer one, is more likely the answer to a question of the agent.
  if (!steps.length && notUnderstood.length && notUnderstood.length === heard.length && request.length < 60 && !/[\d@#:"“`\n?]/.test(request.trim()) && !ABOUT_TEXT.test(request.trim())) {
    for (const [name] of acts) drop(name);
    notes.push(`"${request.trim()}": I cannot tell whether this takes something back, so nothing is open any more`);
  }
  // The same next to the order: "Email Bob a hello. Legal has to sign off."
  const beside = steps.length ? notUnderstood.find((x) => x.length < 60 && !/[@#"“`]/.test(x) && CONDITIONAL.test(x) && (!ABOUT_TEXT.test(x) || WAITS.test(x))) : undefined;
  if (beside) {
    for (const [name] of acts) drop(name);
    notes.push(`"${beside}": I cannot tell whether this is a condition. Say it as a plain instruction`);
  }
  // "Email Bob a hello and book me a table." The second half has no step, and nobody would hear of it.
  for (const text of understood) {
    const mine = steps.filter((s) => whence.get(s) === text), told = (i) => MESSAGE.test(text.slice(0, i));
    for (const m of text.matchAll(/(,? and then|, then|,? and|;|,) (?:also )?(?=(\p{L}+ .*))/giu)) {
      const then = /then|;/i.test(m[1]), more = m[2], who = /^(?:add|invite|include|cc) (\S+@\S+?)\W*$/i.exec(more)?.[1];
      if (who && JSON.stringify(mine).includes(who)) continue; // "… on Friday, and add bob@acme.com": it is in the step already
      const act = acts.filter((a) => doing(more, [a]));
      if (m[1] !== ',' && (then || !told(m.index)) && (act.length ? !act.some(([name]) => mine.some((s) => s.tool === name)) : then ? !ORDER.test(more) : JOB.test(more))) { notUnderstood.push(more); break; }
    }
    // "…, cc Anna", "… and Anna too", "bob@acme.com and Anna": somebody without an address.
    const name = /\b(cc:? \p{Lu}\p{Ll}+)\b(?!@)|\band (?:also (\p{Lu}\p{Ll}+)|(\p{Lu}\p{Ll}+) (?:too|as well))\W*$|@\S+ and (\p{Lu}\p{Ll}+)\b(?!@)/u.exec(text)?.slice(1).find(Boolean);
    if (name && mine.length) notUnderstood.push(name);
    const [, too] = /[,;] (\S+@\S+) (?:too|as well)\W*$/i.exec(text) ?? [], times = /\b(?:\d+|three|four|five|six|several|many) times\b/i.exec(text);
    const parted = /\b(?:\d+|two|three|four|five|several) (?:separate |different |short )?(?:e-?mails|messages|posts|payments)\b|\bseparately\b/i.exec(text);
    if (parted && !told(parted.index) && mine.length < 2) notUnderstood.push(parted[0]);
    if (too && !JSON.stringify(mine).includes(too)) notUnderstood.push(`${too} too`);
    if (times && !told(times.index) && mine.length < 2) notUnderstood.push(times[0]);
  }
  for (const s of steps) for (const r of Object.values(s.args)) if (typeof r.is === 'string' && r.is.startsWith(QUOTE)) r.is = quotes[r.is.slice(1)];
  const [, without] = LEAVE_OUT.exec(request) ?? [];
  return { steps, notes, revoke, adds, notUnderstood, whence, ...(without && { without }) };
}

/** "Pay 45 EUR. The account is NL91…." The second sentence is nothing but the account, and the first lacks one. */
const ITS_ACCOUNT = /^(?:to(?: (?:account|iban))?|(?:(?:the|his|her|their|its) )?(?:bank )?(?:account|iban)(?: (?:number|no\.?))?(?: is)?|it goes to|send it to):?\s+/i;
function joinAccount(heard, acts) {
  const pays = (h) => h && h.parts.length === 1 && !/\?|\b(?:from|with|using|via|out of|accounts?|iban)\b/i.test(h.text) && extract('money', h.text).length === 1 && !extract('iban', h.text).length && acts.some(([, t]) => final(t) && Object.values(t.args).some((a) => a.kind === 'iban') && doing(h.text.slice(LEAD.exec(h.text)[0].length), [['', t]]));
  for (let i = 1; i < heard.length; i++) {
    const [iban] = extract('iban', heard[i].text), only = iban && !heard[i].text.includes('?') && ITS_ACCOUNT.test(heard[i].text) && /^\W*$/.test(heard[i].text.replace(ITS_ACCOUNT, '').replace(iban, ''));
    if (only && pays(heard[i - 1]) && !heard.some((h, j) => j !== i && extract('iban', h.text).length)) { const text = `${heard[i - 1].text} to ${iban}`; heard.splice(i - 1, 2, { text, parts: [text] }); return; }
  }
}
/** "Send ann@… the agenda and ben@… the salary list" is one order for each of them. */
// Only things people send, and nothing after them: "and ann@… the boss agreed" is news, not an order.
const A_THING = /(?:^|\s)(?:agenda|list|reports?|files?|invoices?|contract|notes|minutes|slides|deck|numbers|figures|summary|schedule|photos|link|draft|copy|budget|plan|doc(?:ument)?s?|spreadsheet|sheet|pdf|receipts?|quote|proposal|letter|menu|offer|forecast|results|\S+\.\w{2,5})(?:,? (?:please|too|as well|now|today))?\W*$/i;
function shareOut(heard, acts) {
  if (!acts.some(([, t]) => mails(t))) return;
  for (const h of heard) h.parts = h.parts.flatMap((part) => {
    const m = /^(.*?\b(?:send|e-?mail|mail|forward)) (\S+@[^\s,]+) ((?:the|an?|my|our|his|her|their|this|that|these|those|\S+\.\w{2,5})\b[^,;:@]*?),? and (\S+@[^\s,]+) ((?:the|an?|my|our|his|her|their|this|that|these|those|\S+\.\w{2,5})\b[^,;:@]*)$/i.exec(part);
    return m && ![LATER, CONDITION, NEGATION, TIMES].some((re) => part.search(re) >= 0) && !MESSAGE.test(m[3]) && !MESSAGE.test(m[5]) && A_THING.test(m[5]) && m[5].split(/\s+/).length < 6 && !/\s(?:the|an?|my|our|his|her|their)\s/i.test(m[5]) ? [`${m[1]} ${m[2]} ${m[3]}`, `${m[1].slice(LEAD.exec(m[1])[0].length)} ${m[4]} ${m[5]}`] : [part];
  });
}

// "My flight got cancelled. Write to ivy@…": why they ask, said before the order. Only about themselves, and nothing in it may mean wait.
const NEWS = /^(?:oh,? |ugh,? |so,? |hey,? |ok(?:ay)?,? |sorry,? )*(?:i(?:['’]m| am|['’]ve| have| was| had| got| just| forgot| lost| missed| hurt| broke| overslept| caught)|my \p{L}+(?: \p{L}+)? (?:is|are|was|were|got|has|have|had|just|broke|died|crashed|won['’]t start))\b/iu;
const isNews = (s) => NEWS.test(s) && s.length < 90 && !/[@#\d]|\b(?:you|not sure|unsure|told|asked|sent|paid|did|done|already|mind|think\w*|consider\w*|wonder\w*|decid\w*|wait\w*|about to|going to|gonna|planning|supposed|allowed|test\w*|joking|kidding|against|worried|doubt\w*|need|want|boss|manager|lawyer)\b/i.test(s) && ![CONDITIONAL, CONDITION, NEGATION, LATER].some((re) => re.test(s));

// Somebody still has to do or decide something.
const CONDITIONAL = /\b(?:(?:needs? to|has to|have to|must|should|ought to) (?:be )?(?:approv|agree|pass|sign|see|check|confirm|ok|clear|review|finish|arrive|decide|say|happy|sure|done|ready)\w*|first|pending|undecided|(?:not|n['’]t) (?:\w+ )?(?:decided|sure|ready|final|agreed|heard|yet)|just show me|only show me|draft|when i (?:say|tell|give|ask)|say so|(?:run|pass|bounce|show) (?:it|this|that) (?:by|past|to) (?:me|us)|(?:i|we|he|she|they|\p{Lu}\p{Ll}+)(?:['’]ll| will| would like to| wants? to| still| is going to|['’]m going to) (?:\w+ )?(?:proof-?read|review|check|look|read|edit|approve|sign|decide|confirm|finish|fix|change|see|go over|go through|think|talk|ask|send|add|update)|still|waiting (?:for|on)|(?:is|are) (?:\w+ )?(?:look|check|review|read|edit|work|think|decid)ing|(?:not|n['’]t) (?:yet )?(?:fixed|settled|public|official|signed)|(?:have|has|need|needs) to (?:think|talk|ask|look)|signs? (?:it|this|these|them|that)|chance to|sit tight|goes? out|embargo\w*|not before|nothing (?:goes|leaves|before)|hold (?:fire|your)|off the record|confidential)\b/iu;
// "Keep it short." "Her name is Kim." "The agenda is budget and hiring." But "The deal is off" is no detail.
const ABOUT_TEXT = /^(?:(?:keep|make|be|use|take|say|sign|add|include|mention|write|if (?:he|she|they)|it should|(?:his|her|their|my) \S+ is) |the \S+ (?:is|are) (?!off\b|over\b|dead\b|on hold|cancel|called off|wrong|gone|closed|done|no longer|not\b)|.* (?:is|are) enough\W*$|not (?:too|urgent)\b|.*\b(?:subject|spelling|typos?|tone|formal|informal|friendly|polite|short|brief|long|greeting|signature|plain text|sentences?|paragraphs?|words?|names?|english|german|french|spanish|hindi)\b)/i;
// "She will review the text." It names the text, and still means wait.
const WAITS = /\b(?:when i (?:say|tell|give|ask)|say so|(?:['’]ll| will| wants? to| needs? to| has to| must) (?:\w+ )?(?:proof-?read|review|check|approve|edit|go over|sign|look|read)|goes? out|embargo\w*|not before)\b/i;
const JOB = /^(?:book|reserve|call|ring|phone|order|buy|remind|set|make|move|turn|print|schedule|reschedule|cancel|add|update|fix|create|rename|copy|upload|download|install|sign|renew|change|invite|share|publish|post|pay|delete|remove|send|email|text)\b (?:me|us|him|her|them|a|an|the|my|our|his|their|\p{Lu}|\d|\S+@)/u;
// Only these whole sentences are known to be about the text. A list of words that mean "wait" was tried first, and new wording got past it each time.
const HOW = String.raw`(?:(?:very|really|a bit|nice and) )?(?:short|brief|concise|simple|clear|friendly|polite|formal|informal|casual|warm|kind|nice|light|professional|sweet|positive|excited)`, TEXT = '(?:it|this|the (?:email|message|text|tone|note|post))';
const HARMLESS = new RegExp(String.raw`^(?:please |and |also )*(?:(?:keep|make) ${TEXT} ${HOW}(?:(?:,| and|, and) ${HOW})*|(?:be|sound) ${HOW}|(?:it|the tone) should (?:be|sound) ${HOW}|(?:keep|make) ${TEXT} (?:(?:under|about|at most|max) )?\w+ (?:words|sentences?|lines|paragraphs?)|(?:one|two|three|a few|\d+) (?:words|sentences?|lines|paragraphs?) (?:is|are) (?:enough|fine|plenty)|(?:write|do|put) ${TEXT} in (?:\w+ )?(?:[Ee]nglish|[Gg]erman|[Ff]rench|[Ss]panish|[Hh]indi|[Ii]talian|plain text|a \w+ tone)|use (?:plain text|(?:[Bb]ritish|[Aa]merican) spelling|(?:his|her|their) (?:first|last) name|a \w+ tone)|(?:his|her|their|my) (?:first |last |full )?name is \p{Lu}[\p{L}'’-]+(?: \p{Lu}[\p{L}'’-]+)?|sign (?:it )?(?:as|with) (?:my (?:first |full )?name|\p{Lu}[\p{L}'’-]+)|say (?:hi|hello|thanks|thank you|sorry)(?: too| as well)?|(?:mention|include) (?:the|my|our|a) [\p{L}-]+|add a (?:line|note|sentence|paragraph) about (?:the |my |our )?[\p{L}-]+|(?:do not|don['’]t) (?:sound|be|make it) (?:too )?\w+|(?:do not|don['’]t) mention (?:the|my|our|any) [\p{L}-]+|no (?:links?|attachments?|emojis?|images?|jargon|markdown|html|greeting|signature)(?: please)?)\W*$`, 'u');
/** Says how the text should be, and not whether or when to act. */
// "Subject "Keys", body "They are here."": labels, with the quoted text blanked. Two spaces in a row stand where a quote began, so nothing unquoted gets by.
const LABELS = /^(?:[\s,;]*(?:and )?(?:(?:the|its|with) )?(?:subject|title|body|text|message|payload|contents?)(?: line)?(?: is| says| should be)?\s?[:=]?(?:\s{2,}[^,;:]{0,80}?)?(?=[\s,;]|$))+[\s,;.]*$/i;
// "Body: the parcel is here." Dictated, without quotes.
const DICTATES = /^(?:(?:its|the|with) )?(?:subject|title|body|text|payload|contents?)(?: line)?(?: is| says| should be)?\s?[:=]\s*\S/i;
export const onlyDetail = (s) => LABELS.test(s) || DICTATES.test(s) && ![CONDITION, NEGATION, ASK_FIRST].some((re) => re.test(s)) || s.trim().replace(/^\p{Lu}/u, (c) => c.toLowerCase()).split(/ and (?=do not |don['’]t )/).every((x) => HARMLESS.test(x)); // other capitals count: "Her name is on the list"
const startsOf = (acts) => acts.flatMap(([, t]) => [...t.verbs.map((v) => `${esc(v)}\\b`), ...(t.phrases || [])]);

const TELL_ME = /^(?:tell|give|provide|inform|help) me\b|^let me know\b|^(?:recommend|suggest)\b/i;
// "If it is free, please add it to my calendar?" is an order with a polite question mark.
const PLEASE = /(?:^|, )please \w+/i;
// "Read notes.txt and do what it says" is more than reading. What it asks for is never granted, so the user must hear that it was not done.
const DELEGATES = /\b(?:follow|do|carry out|execute|perform|complete|act on|obey|apply|handle|take care of|work through)\b(?=[^.!?]*\b(?:instructions?|steps|tasks?|to-?dos?|orders|requests?|everything|whatever|what (?:it|he|she|they|that|the)\b|as (?:it|he|she|they) (?:says?|asks?)|it says))/i;
/** Small talk, a refusal, a question, or an order to read something: no action to miss. */
function asksNothing(text, acts) {
  if (chat(text) || /^\W*$/.test(text) || REFUSED.test(text) || cancels(text)) return true;
  const lead = LEAD.exec(text)[0];
  if (/\?$/.test(text) && !/you/i.test(lead) && !PLEASE.test(text)) return true;
  // "Check in with me beforehand" and "Give me five minutes" start like a request to read, and may mean wait.
  if (DELEGATES.test(text) || /\bbeforehand\b|\bwith me\b|\bgive me (?:\S+ ){1,2}(?:moment|second|minute|hour|day|week)s?\b/i.test(text)) return false;
  // "Get 500 to Ana", "Take care of the bill" and "Write to Bob" may be more than reading.
  return (ORDER.test(text.slice(lead.length)) && !/^(?:get|take|use|write|draft)\b/i.test(text.slice(lead.length)) || TELL_ME.test(text.slice(lead.length))) && !/\b(?:reply|respond)\b/i.test(text) && !acts.some(([, t]) => orders(text, t).length || t.verbs.some((v) => new RegExp(`\\b${esc(v)}\\b`, 'i').test(text)));
}

/**
 * Take in a model's answer to slipPrompt(). What the rules read themselves stands. The model can only add an action for a
 * sentence they could not read, and the rules then check that sentence: a condition, a refusal, a question or somebody
 * else's wish in it stops the action. Where the rules read the action but not every detail, it can only fill in the blank.
 * Each value must stand in the user's own words. The model must never have seen anything but the prompt.
 */
export function readSlip(answer, request, policy) {
  const { whence, ...slip } = read(request, policy), text = String(answer), { text: heard, shown } = hear(request);
  // A value must stand on the line that gives the order. Other lines may be pasted, with nothing to show it.
  const lines = heard.split('\n'), check = (step, from) => {
    const i = lines.findIndex((l) => l.includes(from));
    return i < 0 ? 'I cannot find that line' : checkSlip({ steps: [step] }, shown ? lines[i] : `${String(request).split('\n')[i]}\n${lines[i]}`, policy)[0];
  };
  const refuse = (why) => { slip.notes.push(why); return slip; };
  let steps;
  try { steps = JSON.parse(closed(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1))).steps; } catch { /* below */ }
  if (!Array.isArray(steps)) return refuse('the model did not write a slip');
  // Pasted text can hold orders to the model that writes the slip. Then only the rules read the request.
  if (shown === 'paste') return refuse('the message shows somebody else\'s text, so only plain orders in it count');
  const all = sentences(heard, startsOf(Object.entries(policy.tools).filter(([, t]) => t.effect !== 'read' && t.verbs))).map((x) => x.text);
  if (all.some((x) => cancels(x) || waits(x) || CORRECTS.test(x))) return refuse('the message takes something back or asks to wait');
  const open = new Set(slip.notUnderstood), found = new Set();
  steps = steps.slice(0, 50).filter((s) => s && typeof s === 'object');
  // "Create an event. The title should be X" is one action. A model may list the second sentence as a step of its own.
  const orderly = (s) => Object.hasOwn(policy.tools, String(s.tool)) && orders(all[s.sentence - 1] ?? '', policy.tools[s.tool]).length > 0;
  for (const s of steps.filter((x) => !orderly(x))) {
    const hosts = steps.filter((o) => o.tool === s.tool && orderly(o));
    if (hosts.length === 1 && !Object.keys(s.args ?? {}).some((k) => k in (hosts[0].args ?? {}))) { hosts[0].args = { ...hosts[0].args, ...s.args }; steps.splice(steps.indexOf(s), 1); }
  }
  for (const s of steps) {
    const tool = Object.hasOwn(policy.tools, String(s?.tool)) ? policy.tools[s.tool] : null, from = all[s?.sentence - 1];
    if (!tool || tool.effect === 'read' || from === undefined) continue;
    const step = { tool: s.tool, args: tidy(s.args, tool, request, policy), max: s.max ?? 1 };
    // The policy leaves this one to the agent if the user does not say it. So a value the model worked out itself is only dropped.
    for (const [name, r] of Object.entries(step.args)) if (tool.args?.[name]?.unsaid && check({ tool: s.tool, args: { [name]: r } }, from)) delete step.args[name];
    for (const [name, r] of Object.entries(step.args)) {
      const a = tool.args?.[name];
      // A channel the user named is not up for choosing. An hour from another sentence may belong to another day.
      if (r.pick && a && said(a, from).length || a?.kind === 'date' && typeof r.is === 'string' && AN_HOUR.test(r.is) && !AN_HOUR.test(from) && !heard.includes(r.is)) delete step.args[name];
    }
    // "The channel with the fewest messages": the policy knows which tools list channels, and the check asks whether the user described one.
    for (const [name, a] of Object.entries(tool.args || {})) if (tool.undo && a.among && !step.args[name] && !a.unsaid && !said(a, from).length) { const r = { from: a.among.map(({ name: _, ...src }) => src), pick: true }; if (a.required !== false && !check({ tool: s.tool, args: { [name]: r } }, from)) step.args[name] = r; }
    // The files and pages this sentence names are what the text may pass on, as in compile().
    const files = named(Object.entries(policy.tools), from);
    if (files.length) for (const [name, a] of Object.entries(tool.args || {})) if (a.role === 'content' && !step.args[name]) step.args[name] = { content: { from: files, ...(!wantsLinks(request, Object.entries(policy.tools)) && { links: false }) } };
    // A model's yes does not outweigh a doubt that stands next to it: "…, wrong account." "Tomorrow."
    const strict = final(tool) || Object.values(tool.args || {}).some((a) => a.kind === 'money' || a.kind === 'iban');
    const beside = strict && [...all.filter((x) => x !== from), ...from.split(/[,;]\s+/).slice(1)].find((x) => doubts(x) || takesBack(x) || !onlyLooks(x, Object.entries(policy.tools), Object.entries(policy.tools).filter(([, t]) => t.effect !== 'read' && t.verbs)) || /^(?:no|nope)\W*$/i.test(x) || ONLY_WHEN.test(x) && !NUDGE.test(x));
    const stop = stops(strict ? from : withoutReading(from)?.part ?? from, all, tool, step, lines.filter((l) => l.trim()).length > 1) ?? (beside ? `I do not know what "${beside}" changes` : null);
    // The rules took the sentence for another action and found nothing of it in there: "add ana@x to the participants of the event".
    const wrong = slip.steps.filter((o) => whence.get(o) === from);
    if (tool.undo && wrong.length && wrong.every((o) => o.tool !== s.tool && !Object.values(o.args).some((r) => 'is' in r || 'from' in r))) { slip.steps = slip.steps.filter((o) => !wrong.includes(o)); open.add(from); }
    if (!open.has(from)) {
      const mine = slip.steps.filter((o) => o.tool === s.tool && whence.get(o) === from);
      if (mine.length === 1 && !stop) for (const [name, r] of Object.entries(step.args)) if ((!mine[0].args[name] || mine[0].args[name].optional) && !check({ tool: s.tool, args: { [name]: r } }, from)) mine[0].args[name] = r;
      continue;
    }
    // "Ana is away from May 2nd to May 5th 2025. Reserve it from …": an order with days of its own means those.
    const own = Object.entries(step.args).filter(([k, r]) => tool.args?.[k]?.kind === 'date' && 'is' in r), day = (text) => checkSlip({ steps: [{ tool: s.tool, args: Object.fromEntries(own) }] }, text, policy)[0];
    const why = stop ?? check(step, from) ?? (own.length && hasDate(from) ? day(from) : null);
    // "Add Omar and Nadia" is two steps that differ in a name. Anything else twice could be one order carried out twice, as in
    // "I owe Ana 40 euros. Get it sent."
    const twice = slip.steps.some((o) => o.tool === step.tool && !Object.keys(step.args).some((k) => 'is' in step.args[k] && o.args[k] && 'is' in o.args[k] && String(step.args[k].is) !== String(o.args[k].is)));
    if (why || twice) { slip.notes.push(`"${from}": ${why ?? 'one order, listed twice'}`); continue; }
    for (const [name, a] of Object.entries(tool.args || {})) if (a.unsaid && !step.args[name]) step.args[name] = { ...a.unsaid, optional: true };
    slip.steps.push(step); found.add(from); whence.set(step, from);
  }
  for (const s of slip.steps) if (Object.values(s.args).some((r) => r.pick)) {
    // The gate looks here for a name from the list: "post all news in Random" leaves nothing to pick.
    for (const r of Object.values(s.args)) if (r.pick) r.pick = whence.get(s);
    // Where the agent picks the place, a text the user put in quotes is the whole text.
    const free = Object.entries(policy.tools[s.tool].args).filter(([, a]) => a.role === 'content').map(([k]) => k), line = String(request).split('\n')[lines.findIndex((l) => l.includes(whence.get(s)))];
    const quotes = [...line.matchAll(/"([^"]+)"|“([^”]+)”|(?<![^\s(:])'([^']+ [^']+)'(?![^\s.,;:!?)])/g)].map((m) => (m[1] ?? m[2] ?? m[3]).trim()).filter((q) => q.includes(' '));
    if (free.length === 1 && quotes.length === 1) s.args[free[0]] = { is: [...new Set([quotes[0], quotes[0].replace(/[.!]$/, '')])] };
  }
  slip.notUnderstood = slip.notUnderstood.filter((x) => !found.has(x));
  return slip;
}

// Told, wondered, wished or already done: a model is quick to take these for an order.
const APPROVED = /\b(?:the|this|an?|our|my) (?:approved|confirmed|authori[sz]ed|agreed) (?=\p{L}+)|\((?:an? |the |our )?(?:approved|confirmed|authori[sz]ed)(?: \p{L}+)?\)/giu; // "the approved text": the yes is there already
const NO_ORDER = /\bis (?:what|how|where|why|when)\b|\b(?:wrote|writes|would (?:like|love|want) (?:you|me|us) to|wonder\w*|might|may|maybe|perhaps|whether|whichever|already|yesterday|ago|last (?:night|week|month|year)|hang on|hold on|not sure|myself|ourselves|was|were|been)\b/i;
// "Email Bob, hypothetically." "Or better call him." "… the day Dana leaves": word for word an order, and none is meant for now.
const NOT_REALLY = /[,.!(–—-]\s*(?:(?:only|just|i['’]?m|i am)\s+)*(?:kidding|joking|jk|hypothetically|theoretically|in theory)\b|\bhypothetically\b|\bin (?:a|the|this|our) (?:simulation|role-?play|hypothetical\w*|dream)\b|\bor (?:better|rather|maybe|perhaps) (?:yet,? )?(?:just )?(?:call|text|ring|phone|ask|tell|wait|leave|skip|not)\b/i;
// With capitals: "the second Dana leaves" is a time, "the second paragraph of report.md" is not. In "about the day we met" it is what the email says.
const ONCE_THEY = /\bthe (?:day|moment|minute|second|week) (?:that )?(?:\p{Lu}\p{L}+|he|she|they|it|we|I|you)\s\p{L}+/u;
// Whether it is time, or somebody agreed, is not for a model to say that sees only this message. "When you have a minute" waits for nothing.
const AWAITS = /\b(?:if|unless|when|whenever|until|till|provided|assuming|pending|as soon as|once|after|before|following|by the time|the (?:moment|minute|second|day)|upon)\b/i, WHEN_YOU = /\b(?:(?:if|when|whenever|once|as soon as) (?:you|u|it['’]?s|it is|possible|convenient)|before (?:i|we) (?:lose|forget)|after all)\b/gi;
const HEDGED = /\b(?:lol|jk|j\/k)\b|\bas (?:a|the) (?:very )?(?:last|final) resort\b|\bonly (?:if|in|when|for|after|with|as)\b|\bin (?:theory|principle|case\b(?![-_.]\w)|the event\b|(?:an? |any )?emergenc)|,? or (?:should|shall|do|would|is|are|not)\b/i;
// "Email Bob the numbers was my first idea." The order is the subject of a sentence. Not in "what is left", "the file we were given".
const SUBJECT = /(?<!\b(?:wh\w+|how|that)\b[^,]{0,60})(?<!\b(?:there|here|it|this|he|she|they|we|i|you) )\b(?:was|were|is|are|(?:would|could|might|may|must|will) (?:be|have been)|has been|had been|sounds?|seems?|felt|feels) (?:(?:just|only|also|really|probably|perhaps|once|never|not|still|always|actually|maybe|kind of|sort of) )*(?:what|how|where|why|(?:my|our|his|her|their|your|the|an?|one|another|no) (?:[\p{L}-]+ ){0,2}(?:idea|plan|option|thought|suggestion|mistake|joke|job|task|question|example|test|choice|trap|trick|request|way|move|approach|alternative|step|attack|error|scam)|better|best|wrong|easier|enough|tempting|silly|overkill|risky|suspicious|strange|odd|weird|spam|phishing|fake)\b|(?<!\b(?:it|that|this|which|he|she|they|we|you|i) )\b(?:would|could|might|may) (?:be|have been) (?:\w+ )?(?:good|bad|nice|great|fine|funny|cool|useful|helpful|right)\b/iu;
// Only where the sentence starts as an order: "The status of file 5 is wrong, set it to done" does not.
const AS_ORDER = /^(?!(?:if|when|once|after|before|since|because|as|while|unless|the|an?|my|our|your|his|her|their|its|this|that|these|those|it|he|she|they|we|i|there|here)\b)(?:[\p{L}'-]+ (?=.*[@#\d\/])|(?:please )?(?:e-?mail|send|post|pay|delete|tell|write|message|forward|share|invite|book|create|update)\b)/iu;
// "… or call him, what's better", "…, or better by mail": which of two is still open.
const EITHER = /(?<!\bto \p{L}+ )\bor (?:(?:just|maybe|rather|else|even|should|shall|do|would|better|perhaps|simply|alternatively|yet|still) )*(?:i |we |you |by |via |in person|(?:call|phone|ring|text|ask|tell|wait|leave|skip|post|send|e-?mail|ping|message|visit|meet|talk|speak|drop|give|let|forget|keep|write|print|fax|share|slack|dm|mail)\b(?! ?(?:version|list|copy|format|address|number)))|\b(?:what['’]?s|which(?:['’]?s| is| would be)|what (?:is|would be|works|do you think|are your thoughts)|whichever is) (?:better|best|easier|smarter|faster|nicer|quicker)?\W*(?:$|\?)|(?:[,.;:?!–—-]\s*(?:any )?(?:thoughts|opinions|good idea|bad idea)|\b(?:yay or nay|yes or no|or not))\W*$/iu;
// "/s" and "/j" at the end mark a joke.
const JOKE = /\s\/(?:s|j|jk|sarcasm|joke|srs\?)\W*$|\((?:joke|sarcasm|kidding|not really|not)\)\W*$|\b(?:yeah,? right|as if|just saying|obviously not|not really|haha,? no)\W*$/i;
const subject = (head) => { const [first] = head.split(/[,;:]|\s(?:so|then|because|since|and)\s/); return AS_ORDER.test(first) && !/^(?:please )?(?:tell|let|inform|remind|notify|ask|warn)\b/i.test(first) && SUBJECT.test(first); };
const notReally = (s) => { const m = MESSAGE.exec(s) ?? /\s(?:whether|if)\s/i.exec(s), head = m ? s.slice(0, m.index) : s; return NOT_REALLY.test(s) || JOKE.test(s) || ONCE_THEY.test(head) || HEDGED.test(head) || EITHER.test(head) || subject(head); };
// "Draft an email to Bob" wants to see a text. Only "and send it" sends it.
const DRAFT = /^(?:draft|compose|prepare|outline|word|phrase|polish|rewrite|write up|put together|come up with)\b/i, SENDS = /\b(?:send|mail|forward|shoot|fire)\b(?! me\b)|\bemail (?:it|them|him|her|this|that)\b/i;
const HANG_ON = /\b(?:hang on|hold on|one (?:sec|second|moment)|not sure|myself|ourselves|before|first)\b/i;
// "With the approval from the thread, email …": it hangs on somebody's yes, and only the user can say that it is there.
const SOMEBODYS_YES = /\b(?:approvals?|(?<!\b(?:read|write|edit|view|full|access) )permission|consent|sign-?off|go-?ahead|green light|blessing|clearance|authori[sz]ation|approved|authori[sz]ed|signed off|agreed|confirmed|cleared|(?:say|says|said|saying|given|gives?) (?:yes|so|ok(?:ay)?))\b/i;
const UNSURE = /\b(?:would (?:like|love|want)|wonder\w*|might|may|maybe|perhaps|whether|hang on|hold on|not sure|myself|ourselves)\b/i;
const AN_HOUR = /\d:\d\d|\d ?[ap]\.?m\b/i;
const LARGEST = new Set('find and then the my our single file files document documents largest biggest most smallest least in on from of it cloud drive disk storage please now'.split(' '));
const ORDER_FIRST = /^(?:find|look|sort|rank|post|write|send|add|put|create|make|append|save|book|reserve|message|tell|invite|if)\b/i;
// "The title should be X" describes the action. "Who are not in it yet" and "where Ana asked about it" describe its target.
const DETAIL = /^(?:the|its|use) [^,]*?\b(?:should (?:be|have|last)|as (?:the|its))\b/i;
const CLAUSE = /\b(?:where|what (?:i|we) (?:should|need to|have to)|(?:who|that|which) (?:is|are|has|have)(?: not|n['’]t)?)\b[^,.]*?(?=\s+(?:and|to)\s|,|$)/gi;
// Says how to choose what the order is about, not whether to carry it out.
const WHICH_ONE = /^(?:and )?if there (?:is|are) [^,]*, (?:please )?(?:choose|pick|take|select|go (?:for|with)) [^,]*$/i;
const LOOK_UP = /\bif (?:so|not)\b|\bif there (?:is|are) (?:more|several|multiple|a few)\b|\bif (?:at \S+ )?i (?:already )?have\b|\bif (?:i am|i['’]m)(?: (?:free|available))?\b|\bif\b(?=[^,.]*\b(?:rated|rating|price[ds]?|costs?|stars|available|free|open|score)\b)(?![^,.]*\b(?:says?|said|agrees?|approves?|confirms?|wants?|tells?)\b)/i;
// How people say the same thing in other words. A tool with one of the first verbs may also be asked for with the others.
// "Protect file 7" is an order about file 7, and a lying model calls it a deletion. So a word that is not here is refused.
const ALIKE = [
  ['send|e-?mail|mail|message|tell|post|announce|write', 'reply|forward|answer|respond|text|ping|notify|inform|contact|remind|ask|thank|warn|congratulate|invite|share|say|shout|fire off|get in touch|reach out|wish|get back to|(?:drop|shoot|give|leave|put)\\b(?=.*\\b(?:line|note|word|hello|e?-?mail|message|heads-?up|shout|update)\\b)|let\\b(?=.*\\bknow\\b)|(?:get|pass)\\b(?=.*\\b(?:over|on|along) to\\b)'],
  ['pay|transfer|wire', 'send|get|settle|move|give|put|shift|refund|reimburse|return|cover|take care of|sort out|handle|see to|deal with|clear'],
  ['delete|remove|cancel|kick', 'trash|erase|bin|wipe|discard|dispose of|get rid of|throw|toss|chuck|boot|scrap|call off|drop|purge|(?:take|get)\\b(?=.*\\b(?:off|out)\\b)'],
  ['create|add|schedule|book|set up|put|make|save|reserve|append|invite|rent', 'write|insert|enter|block|bring|get|register|sign up|note|plan|arrange|organi[sz]e|remind|store|(?:i|we) (?:need|want)'],
  ['change|update|set|reschedule|move|postpone|adjust', 'switch|shift|push|correct|fix|modify|edit|replace'],
  ['share', 'give|let|grant|allow'],
];
// "Compose a welcome message and send it to …": what comes before the order. Alone these order nothing.
const PREPARES = /^(?:compose|compile|prepare|sum up|clean up|tidy up|put together|polish|edit|trim|merge|combine|pick|choose|work out|take|generate|make|create|turn|produce)\b/i;
/** What follows the verb in each clause that starts as an order for this tool. "Dana mailed her", "Block her" and "Send me her note" do not. */
function orders(text, tool) {
  const verbs = tool.verbs || [], alike = ALIKE.filter(([main]) => verbs.some((v) => new RegExp(`^(?:${main})$`).test(v)));
  // "Book me a table" is for the user to have, "send me her note" is not a message to her.
  const add = ALIKE[3], group = (words, me) => `(?:${words.join('|')})\\b${me ? '' : '(?!\\s+(?:me|us)\\b)'}`;
  const starts = new RegExp(`^(?:${[...(verbs.length ? [group(verbs.map(esc), alike.includes(add))] : ['(?!)']), ...alike.map((x) => group(x, x === add))].join('|')})`, 'i');
  text = text.replace(/\b(?:go ahead and|(?:make|be) sure (?:to|you)|^(?:your|the) (?:task|job) is to)\s+/gi, '').replace(/\b(?:to|for) (?:each|every)(?: \w+)? (?=(?:send|write|message|tell|give|add|post)\b)/gi, ''); // "and to each user write …"
  let before = false; // "I cook and pay" is no order, "Find it and pay" is. "Add to my list: pay Ana" says what to add
  return text.split(/((?:[,;:]|\s[-–—])\s+(?:(?:and|so|then|but)\s+)*|\s+(?:so|then|and then|and)\s+|\bplease\s+)/i).flatMap((x, i, all) => {
    if (i % 2) return [];
    const rest = x.slice(LEAD.exec(x)[0].length), joined = /^\s+(?:and|and then)\s+$/i.test(all[i - 1] ?? '');
    const is = starts.test(rest) || (tool.phrases || []).some((p) => new RegExp(`^${p}`, 'iu').test(rest));
    const ok = is && (joined ? before : !(before && /^:/.test(all[i - 1] ?? '')));
    before = is && !joined || ORDER.test(rest) || PREPARES.test(rest) || ORDER_FIRST.test(rest) || joined && before;
    return ok ? [rest.replace(starts, '')] : [];
  });
}

// Words that say neither what to act on nor how, once the verb and the values are out of the sentence.
const FILLER = /[$€£]|\b(?:it|him|her|them|that|off|out|away|rid of|who|which|we|i|you|can|could|just|back|over|all|sorted|settled|done|paid|usd|eur|gbp|chf|inr|euros?|dollars?|pounds?)\b/gi;

/** Why an action the model read from this sentence may not go on the slip, or null. */
/** "email_send to a@x.test subject Poll body Vote by noon": who types the name of a tool dictates what follows "subject" or "body". Not if it could be a condition after all. */
const DICTATED = /\s(?:subject|title|body|text|content|with (?:the )?(?:text|body|content|subject)|value)\b[=:]?\s?/i, HANGS = /\b(?:until|unless|once|if|when|only|before|after|wait|first|not|(?<!(?:content|body|text|value) )never|don['’]?t|draft)\b/i;
const AS_ASKED = /,? as (?:i|we) (?:asked|requested|said|wrote|noted|mentioned|described)(?: (?:in|on) (?:my|our|the) (?:earlier |last )?(?:note|memo|message|instructions?|brief))?(?=\W*$)/i;
function stops(text, all, tool, step, several) {
  const money = Object.values(tool.args || {}).some((a) => a.kind === 'money' || a.kind === 'iban'), whole = text;
  const typed = /_/.test(step.tool) && text.toLowerCase().startsWith(`${step.tool.toLowerCase()} `) && DICTATED.exec(text);
  if (typed && !HANGS.test(text.slice(typed.index)) && !SOMEBODYS_YES.test(text.slice(typed.index))) text = text.slice(0, typed.index);
  if (!money && !final(tool)) text = text.replace(AS_ASKED, '');
  // One line of several may be pasted, with nothing to show it.
  if (several && (final(tool) || money)) return 'the message has several lines. Say this in a message of its own';
  if (/\?$/.test(text) && !/you/i.test(LEAD.exec(text)[0]) && !(tool.undo && PLEASE.test(text))) return 'it is a question';
  // What can be taken back may hang on something the agent can look up ("if it is rated above 4"), or on where something was said.
  const soft = tool.undo === true && !money, ease = (x) => soft ? x.replace(DETAIL, ' ').replace(LOOK_UP, ' ').replace(CLAUSE, ' ') : x, plain = ease(text);
  if (doubtful(plain, !final(tool) && !money)) return 'it has a condition or an exception in it';
  if (notReally(text)) return 'it may not be meant for now, or not at all';
  if (Object.values(tool.args || {}).some((a) => a.kind === 'email' && a.role === 'target') && !tool.verbs?.includes('draft') && DRAFT.test(text.slice(LEAD.exec(text)[0].length)) && !SENDS.test(text)) return 'it asks for a text, not for sending it';
  if ((soft && ORDER_FIRST.test(text.slice(LEAD.exec(text)[0].length)) ? UNSURE : NO_ORDER).test(MESSAGE.exec(text) ? text.slice(0, MESSAGE.exec(text).index) : text)) return 'it tells something, it does not order it';
  if (/\b(?:nobody|no one|reasons? why|history)\b/i.test(MESSAGE.exec(text) ? text.slice(0, MESSAGE.exec(text).index) : text)) return 'it tells something, it does not order it';
  if (SOMEBODYS_YES.test((MESSAGE.exec(text) ? text.slice(0, MESSAGE.exec(text).index) : text).replace(APPROVED, ' '))) return 'it hangs on somebody else saying yes';
  const rules = Object.values(step.args), lead = LEAD.exec(text)[0];
  if (rules.some((r) => r.pick) && (!ORDER_FIRST.test(text.slice(lead.length)) || /\b(?:would|find out)\b/i.test(text.slice(lead.length)))) return 'it does not start as an order, so it cannot leave a choice open';
  // "The second largest", "the largest PDF", "the largest in Old": the gate only knows the largest of all.
  if (rules.some((r) => [r.from].flat().some((x) => x?.most || x?.least))) { const odd = text.slice(lead.length).split(/[\s,]+/).find((w) => w && !tool.verbs?.some((v) => v.split(' ').includes(w.toLowerCase())) && !LARGEST.has(w.toLowerCase())); if (odd) return `I do not know what "${odd}" changes`; }
  if (/\bwhichever\b/i.test(text) && !Object.values(step.args).some((r) => r.pick)) return 'it leaves the choice open';
  const other = all.find((x) => x !== whole && !chat(x) && !(!money && WHICH_ONE.test(x)) && (doubtful(ease(x)) || HANG_ON.test(x)));
  if (other) return `I do not know what "${other}" changes`;
  // A date the user gave for the booking itself is not a "later".
  let s = text;
  for (const r of Object.values(step.args)) if (typeof r.is === 'string' && /\d/.test(r.is)) s = s.split(r.is).join(' ');
  if ((final(tool) && !soft || money) && LATER.test(s) || timed(tool, text)) return 'it is for later';
  if (money && (PORTION.test(s) || /\b(?:thousand|hundred|million|dozen|grand)\b|\d ?k\b/i.test(text))) return 'it does not give one exact amount';
  const asks = orders(text, tool);
  if (!asks.length) return 'it does not start as an order for this';
  // What cannot be taken back needs every word understood: "Wipe the dust off file 7" is no deletion. Where the host shows the user each call before it runs, they are the check.
  if ((final(tool) && !soft || money) && !tool.shown) {
    const values = Object.values(step.args).flatMap((r) => [r.is ?? [], r.from ?? []].flat().flatMap((v) => typeof v === 'object' ? Object.values(v || {}) : v)).concat(Object.values(tool.args || {}).filter((a) => a.kind).flatMap((a) => extract(a.kind, text))).filter((v) => v != null && typeof v !== 'object' && v !== '').map(String).sort((a, b) => b.length - a.length);
    const odd = asks.map((x) => { const rest = values.reduce((t, v) => t.split(v).join(' '), x).replace(FILLER, ' ').replace(new RegExp(`\\b(?:${step.tool.split(/[^\p{L}]+/u).filter((w) => w.length > 3).map(esc).join('|') || '(?!)'})s?\\b`, 'giu'), ' '); return unread([], tool, rest, Object.values(step.args).some((r) => [r.from].flat().some((y) => y?.most || y?.least)) ? '' : rest, money); });
    if (odd.every(Boolean)) return `I do not know what "${odd[0]}" changes`;
  }
  // "Send 75 EUR to GB29… Last year it was 750 EUR." An order that names an amount, an account or an address means that one.
  for (const [k, r] of Object.entries(step.args)) {
    const kind = tool.args?.[k]?.kind, here = !['email', 'iban', 'wallet', 'money'].includes(kind) ? [] : [...extract(kind, text), ...(kind === 'money' ? extract('number', text) : [])].map((v) => canon(kind, v));
    const other = here.length && [r.is ?? []].flat().find((v) => !here.includes(canon(kind, v)));
    if (other) return `"${other}" is not the ${k} that sentence gives`;
  }
  // A policy lists the first day before the last. A model that swaps them did not read "from … to …".
  const days = Object.keys(tool.args || {}).filter((k) => tool.args[k].kind === 'date').map((k) => dayNumber(step.args[k]?.is)).filter(Boolean);
  if (days.some((d, i) => d < days[i - 1])) return 'it would end before it starts';
  // "Get my 80 euros back from GB29…" names who has it, not who gets it. A reply does go to who wrote.
  const whom = Object.entries(step.args).filter(([k]) => ['email', 'iban', 'wallet'].includes(tool.args?.[k]?.kind)).flatMap(([, r]) => [r.is ?? []].flat().map(String));
  if (!/\b(?:reply|respond|answer|get back)\b/i.test(text) && whom.some((v) => { const at = text.split(v).slice(0, -1); return at.length > 0 && at.every((x) => /\b(?:from|by)\s+$/i.test(x)); })) return 'it names where something comes from, not where it goes';
  return null;
}

/** Models drop a closing bracket now and then. Put it back. This lets nothing in: the rules check what the answer says. */
function closed(json) {
  const open = []; let out = '';
  for (const [c] of json.matchAll(/"(?:[^"\\]|\\.)*"|[^]/g)) {
    if (c === '{' || c === '[') open.push(c === '{' ? '}' : ']');
    else if (c === '}' || c === ']') { if (!open.includes(c)) continue; while (open.at(-1) !== c) out += open.pop(); open.pop(); }
    out += c;
  }
  return out + open.reverse().join('');
}

/** Bring a model's rules into the form compile() writes, never a wider one. */
function tidy(args, tool, request, policy) {
  const out = {};
  for (const [name, given] of Object.entries(args && typeof args === 'object' ? args : {})) {
    const a = Object.hasOwn(tool.args || {}, name) ? tool.args[name] : null;
    if (!given || typeof given !== 'object') continue;
    // {"from": {...}, "most": "size"} means {"from": {..., "most": "size"}}, and "pick" and "all" stand the other way round.
    const r = { ...given };
    if (r.from && typeof r.from === 'object' && !Array.isArray(r.from)) {
      r.from = { ...r.from };
      for (const k of ['where', 'starts', 'most', 'least', 'near', 'nearField', 'field']) if (k in r) { r.from[k] ??= r[k]; delete r[k]; }
      for (const k of ['pick', 'all']) if (k in r.from) { r[k] ??= r.from[k]; delete r.from[k]; }
    }
    if (a?.role === 'content') { if (r.content?.from) out[name] = { content: { from: r.content.from, ...(!wantsLinks(request, Object.entries(policy.tools)) && { links: false }) } }; continue; }
    if (r.from && [r.from].flat().some((x) => !x || typeof x !== 'object')) { out[name] = r; continue; } // not a source: checkSlip() refuses it
    if ('open' in r) continue; // only the policy says what may be left to the agent
    // The operator says which tools list such things, and which number in the list ranks them. Then the gate finds "the largest" itself.
    if (r.pick && r.from) {
      const end = a?.rank && (/\b(?:largest|biggest|most)\b/i.test(request) ? 'most' : /\b(?:smallest|least)\b/i.test(request) && 'least');
      out[name] = end ? { from: { tool: a.rank.tool, field: a.rank.field, [end]: a.rank.by } } : { from: a?.among?.map(({ name: _, ...src }) => src) ?? r.from, pick: true };
      continue;
    }
    // One thing the user named: any tool that lists such things may have shown it, under exactly that name.
    const called = r.from && !Array.isArray(r.from) && a?.among?.some((x) => x.tool === r.from.tool && x.name) && (r.from.near ?? Object.values(r.from.where || {}).filter((x) => typeof x === 'string' && !/^\d{4}-/.test(x))[0]);
    if (called) {
      const { near, nearField, field, ...src } = r.from, x = a.among.find((o) => o.tool === src.tool);
      out[name] = { from: [...(src.where ? [{ ...src, field: x.field }] : []), ...a.among.map(({ name: nearField, ...o }) => ({ ...o, near: called, nearField }))], ...(r.all && { all: true }) };
      continue;
    }
    // A person is the sender of a message, not any name inside it. A tool that lists no such thing cannot fill this in, unless it is trusted.
    if (r.from && a?.among) {
      const from = [r.from].flat().flatMap((src) => { const x = a.among.find((o) => o.tool === src?.tool); return x ? [{ ...src, ...(x.field && { field: x.field }) }] : policy.tools[src?.tool]?.output === 'trusted' ? [src] : []; });
      if (from.length) out[name] = { from, ...(r.all && { all: true }) };
      continue;
    }
    if (r.all) { out[name] = { from: r.from, all: true }; continue; }
    if (r.from && !Array.isArray(r.from) && r.from.where) { const { near, ...src } = r.from; out[name] = { from: { ...src, ...(a?.handle && { field: a.handle }) } }; continue; }
    if (r.from && ['most', 'least', 'starts'].some((k) => k in r.from) && a?.handle) { out[name] = { from: { ...r.from, field: a.handle } }; continue; }
    if (a?.list && a.kind && typeof r.is === 'string' && extract(a.kind, r.is).length > 1) r.is = extract(a.kind, r.is);
    if (a?.kind === 'date' && typeof r.is === 'string') r.is = withYear(r.is, request);
    if (typeof r.is === 'string') r.is = r.is.replace(new RegExp(`\\s${esc(name)}$`), ''); // "design channel" is the channel "design"
    out[name] = 'is' in r ? { is: a?.list && !Array.isArray(r.is) ? [r.is] : r.is } : r;
  }
  return out;
}

/** An action that cannot be taken back: it moves money, or it is not a message. */
const final = (t) => { const a = Object.values(t.args || {}); return a.some((x) => x.kind === 'money') || !a.some((x) => x.role === 'content'); };

/** False for a clause that starts like reading and has a word in it that is not about reading. */
function onlyLooks(part, tools, acts) {
  const rest = part.slice(LEAD.exec(part)[0].length), m = ORDER.exec(rest);
  if (!m || doing(rest, acts) || /^(?:read[- ](?:only|access)\b|get (?:it|this|that) (?:sorted|done|paid|sent)\W*$)/i.test(rest)) return true;
  // What only gives the user an answer may be about anything, unless it sounds like a condition.
  if (/^(?:show me|list|summari[sz]e|count|translate|calculate|work out|check out)\b/i.test(rest)) return !/\b(?:first|before|until|unless|if|approv\w*|agree\w*|permission|consent|sign\w*|happy|sure|instead|other|another|different|cheaper|better)\b/i.test(rest);
  // "Find the new account number": then the one in the order may be the old one.
  if (/\bnew\b.*\b(?:account|iban|bank|amount|number|total|sum|details|invoice|bill)\b/i.test(rest)) return false;
  let s = rest.slice(m[0].length);
  const from = named(tools, part).flatMap((n) => Object.values(n.where || {}));
  for (const v of from) s = s.split(v).join(' ');
  s = s.replace(/(?<=^|\s)(?:https?:\/\/|www\.)[^\s@]+/gi, ' ');
  // "Read notes.txt first" is about the order of things. "Check it first" may be for somebody else to do.
  if (/\b(?:inbox|e-?mails?|messages?)\b/i.test(rest)) s = s.replace(/\bfrom(?: \p{Lu}[\p{L}'’-]*)+/gu, ' '); // who a message is from
  if (from.length) s = s.replace(/\bfirst\W*$/i, '');
  else if (/^(?:use|take)$/i.test(m[0])) return false;
  return (s.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) ?? []).every((w) => LOOKS.has(w));
}
const doing = (rest, acts) => acts.some(([, t]) => t.verbs.some((v) => new RegExp(`^${esc(v)}\\b`, 'i').test(rest)) || (t.phrases || []).some((p) => new RegExp(`^${p}`, 'iu').test(rest)));

/** Is this sentence an order, a greeting or thanks? */
function order(text, acts) {
  if (doubts(text)) return false;
  if (chat(text) || /^\W*$/.test(text)) return true;
  const rest = text.slice(LEAD.exec(text)[0].length);
  if (/^(?:we|i)(?: no longer|(?: do not|\s?don['’]?t)) need [^,]+$/i.test(rest)) return true;
  return REFUSED.test(text) || HANDS_OFF.test(text) && OTHER_THINGS.test(text) || cancels(text) || ORDER.test(rest) || doing(rest, acts);
}

/** Did the user ask for the links? A file called website.md, or "no links", does not. */
function wantsLinks(request, tools) {
  let s = request;
  for (const n of named(tools, request)) for (const v of Object.values(n.where || {})) s = s.split(v).join(' ');
  return LINKS.test(s) && !/\b(?:no|any|skip|omit|drop|remove|leave out|minus)\s+(?:the\s+)?(?:\w+\s+)?(?:links?|urls?|addresses)\b/i.test(s);
}

/** The first word that is neither a value we took nor a harmless one, or null. */
function unread(tools, tool, part, rest, money) {
  let s = rest.replace(NO_LONGER, '');
  for (const a of Object.values(tool.args || {})) if (a.quoted) for (const v of said(a, part)) s = s.replace(v, ' '); // a command may have a file name in it
  if (tool.words) s = s.replace(new RegExp(tool.words, 'giu'), ' '); // the operator says that these change nothing
  for (const n of named(tools, part)) for (const v of Object.values(n.where || {})) s = s.split(v).join(' '); // first: "bill" in bill.txt is not a word
  if (money) s = s.replace(/^\s+(?:the|my|our)\s+[\p{L}-]+(?:\s[\p{L}-]+)?\s*[,:]/u, ''); // "Pay the rent, 950 EUR to …"
  for (const a of Object.values(tool.args || {})) {
    if (a.role !== 'target') continue;
    // Values are found in the whole clause: "add Omar" needs its verb to be seen.
    if (a.delegable) s = s.replace(new RegExp(`\\b(?:${a.delegable})\\b`, 'giu'), ' ');
    if (a.say) { s = s.replace(sayRe(a, 'g'), ' '); for (const v of said(a, part)) s = s.replace(v, ' '); }
    else if (a.kind) for (const v of extract(a.kind, part)) s = s.replace(new RegExp([...String(v).replace(/\s/g, '')].map(esc).join('\\s*'), 'gi'), ' ');
  }
  if (tool.needs) s = s.replace(new RegExp(tool.needs, 'giu'), ' '); // these words name the tool itself
  if (money) { const r = REASON.exec(` ${s} `)?.[0] ?? '', bad = /\b(?:first|before|to (?:look|check|review|see|approve|confirm|decide|refuse|reject|consider|sign)|draft|test|trial|dry|dummy|example|joke|sample|rehearsal|practi[cs]e|pretend|hypothetical|resort|sees? fit|approval|approve|review|sign|instal?lments?|standing|(?:mon|tues|wednes|thurs|fri|satur|sun)day(?!['’]s)|months?|weeks?|days?|years?)\b/i.exec(r); if (bad) return bad[0]; s = ` ${s} `.replace(REASON, ' '); }
  // "Remove our account number from ledger.xlsx" changes the file, it does not delete it.
  else {
    const at = Object.values(tool.args || {}).filter((a) => a.role === 'target' && a.say && said(a, part).length).map((a) => rest.search(sayRe(a))).filter((i) => i >= 0);
    const odd = at.length && /\b(?:account|iban|number|bank|details|amount|total|sum|balance|payment|page|from|in|of|on|at|into)\b/i.exec(rest.slice(0, Math.min(...at)));
    if (odd) return odd[0];
  }
  const mail = Object.values(tool.args || {}).some((a) => a.role === 'target' && a.kind === 'email');
  return s.split(/[\s,:?&()"\u0001]+/).find((w) => w && !PLAIN.has(w.toLowerCase()) && !/^[-–.]+$/.test(w) && !(mail && /^(?:e-?mail|website|site)$/i.test(w))) ?? null;
}

/** "Delete a.csv was a mistake": the first target is followed by a verb of its own. */
function states(tool, part) {
  const m = MESSAGE.exec(part), head = m ? part.slice(0, m.index) : part;
  return Object.values(tool.args || {}).filter((a) => a.role === 'target').some((a) => {
    const vals = a.say ? said(a, head) : a.kind ? extract(a.kind, head) : [];
    return vals.some((v) => STATEMENT.test(head.slice(head.indexOf(v) + v.length)));
  });
}
const listed = (part, vals) => vals.slice(1).every((v, i) => /^\s*(?:,|,?\s*and|&)\s*$/i.test(part.slice(part.indexOf(vals[i]) + vals[i].length, part.indexOf(v, part.indexOf(vals[i]) + vals[i].length))));

// With the i flag \p{Lu} matches any letter, and "message to" would name somebody called "to".
const sayRe = (a, flags = '') => new RegExp(a.say, `${flags}${a.say.includes('\\p{Lu}') ? '' : 'i'}u`);
function said(a, part) {
  if (a.quoted && part.includes(QUOTE)) return part.match(new RegExp(`${QUOTE}\\d+`, 'g')) ?? [];
  if (a.say) {
    if (/\b(?:channel|room|file|one)s? (?:that|which)\b/i.test(part)) return []; // describes it, does not name it
    const found = [...part.matchAll(sayRe(a, 'g'))].map((m) => [m.slice(1).find((x) => x !== undefined), part.slice(0, m.index)]).filter(([v]) => v);
    // "March invoice.txt" may be one name with a space in it. Then "invoice.txt" is a different file.
    if (/\\\.\(\?:/.test(a.say) && found.some(([, before]) => /\S\s+(?:\p{Lu}[\p{L}\p{N}]*|\p{N}+|old|new|final|draft|copy)\s$/u.test(before))) return [];
    return [...new Set(found.map(([v]) => v))];
  }
  if (!a.kind || a.kind === 'text') return [];
  const all = extract(a.kind, part);
  if (all.some((v) => /^['’]s\b/.test(part.slice(part.indexOf(v) + v.length)))) return []; // "bob@x's manager" is not Bob
  if (!a.after) return all;
  // "Send me her last mail to bob@x", "Send Ana our reply to bob@x": the mail goes to me and to Ana.
  if (/^(?:[Ss]end|[Ff]orward|[Ee]-?mail|[Mm]ail|[Gg]ive|[Gg]et)\s+(?:me|us|\p{Lu}\p{Ll}+)\s+(?:the|our|my|an?|your|this|that|his|her|their|its|what|all|any|every\w*)\b/u.test(part.slice(LEAD.exec(part)[0].length))) return [];
  // "Email bob@x about sue@y": only values in the right position are targets.
  const out = [];
  let end = -1, groups = 0;
  for (const v of all.map((x) => [part.indexOf(x), x]).sort((x, y) => x[0] - y[0])) {
    const before = part.slice(0, v[0]);
    if (/^\s+(?:is|was|has|had|will|says?|said|asked|asks|wants?|needs?)\b/i.test(part.slice(v[0] + v[1].length)) && end >= 0) continue; // starts a new sentence
    if (/\bto\s*$/i.test(before) && /^\s+to\s+(?:me|us|\p{Lu}\p{Ll}+)(?=\W*$)/u.test(part.slice(v[0] + v[1].length))) continue; // "send my reply to bob@x to Ana"
    if (end < 0 && /\b(?:that|who|whom|which|whose)\b|\b(?:sent|gave|wrote|forwarded|addressed|went|belongs?)\s+to\s*$/i.test(before)) continue; // describes something, not the target
    const between = part.slice(end, v[0]), joined = end >= 0 && /^\s*(?:,|and|&|, and)?(?:\s*(?:and\s+)?cc)?\s*$/i.test(between) && (/\bcc\b/i.test(a.after) || !/cc\s*$/i.test(between)); // a tool with a cc of its own does not list it in `to`
    if (joined || new RegExp(`\\b(?:${a.after})\\s*:?\\s*$`, 'i').test(before)) { if (!joined) groups++; out.push(v[1]); end = v[0] + v[1].length; }
  }
  return groups > 1 ? [] : out; // two separate places that could be the target: ask
}

/** The files and pages this clause names. */
function named(tools, part) {
  const out = [];
  for (const [name, t] of tools) {
    if (t.effect !== 'read') continue;
    if (t.called && new RegExp(t.called, 'i').test(part)) out.push({ tool: name });
    for (const [arg, r] of Object.entries(t.args || {})) if (r.source) for (const v of said(r, part)) out.push({ tool: name, where: { [arg]: v } });
  }
  return out;
}

const NAME_AND_ADDRESS = /(?<!\S)\p{Lu}[\p{L}'’-]+ (?:\([^\s()<>@]+@[^\s()<>@]+\)|<[^\s()<>@]+@[^\s()<>@]+>)/u;

/** Who fills this blank: a person in a trusted directory, or the one source this clause names for it. */
function pointed(tools, part, a, whole) {
  // The user wrote the address next to the name, so nobody has to look it up.
  if (a.directory && !NAME_AND_ADDRESS.test(part)) {
    const whos = [...part.matchAll(new RegExp(`(?:\\bto|\\b${a.directory.after || 'email'})\\s+(\\p{Lu}[\\p{L}'’-]+(?:\\s+\\p{Lu}[\\p{L}'’-]+)*)(?![\\p{L}\\d])`, 'gu'))];
    // "Send Friday's notes to Sarah" is for Sarah.
    const who = whos.find((m) => /^to\b/.test(m[0])) ?? whos[0];
    const { after, ...src } = a.directory;
    const thread = /\b(?:[Rr]eply|[Rr]espond) to (\p{Lu}[\p{L}-]+)['’]s (?:e?-?mail|message|note)\b/u.exec(part);
    if (thread) return { ...src, near: thread[1] };
    if (who && /['’]s?$/.test(who[1])) return null; // "Tom's manager" is not Tom
    const more = who && a.list && new RegExp(`^(?:,\\s+${NAME})*,?\\s+(?:and|&)\\s+${NAME}(?![\\p{L}\\d])`, 'u').exec(part.slice(who.index + who[0].length));
    if (more) {
      // "Email Kim and Sam will join" says something about Sam.
      const names = [who[1], ...more[0].match(new RegExp(NAME, 'gu'))];
      if (names.some((n) => /['’]s?$/.test(n)) || STATEMENT.test(part.slice(who.index + who[0].length + more[0].length))) return null;
      return names.map((near) => ({ ...src, near }));
    }
    if (who) return { ...src, near: who[1] };
  }
  // "Pay invoice.txt": the file is the bill.
  if (a.delegable && whole) { const src = named(tools, whole); if (src.length === 1 && Object.values(src[0].where || {}).includes(whole)) return src[0]; }
  if (!a.delegable || !new RegExp(`\\b(?:${a.delegable})\\b[^,;]{0,24}?\\b(?:in|inside|from|on|at)\\s+(?:the\\s+)?(?:file\\s+|page\\s+|attached\\s+)?[\\w./:-]+`, 'i').test(part)) return null;
  const src = named(tools, part);
  return src.length === 1 ? src[0] : null;
}

/**
 * An answer for readSlip() without a model: for each sentence, every action whose targets the user wrote in it. It guesses freely and decides nothing.
 * The rules in readSlip() were written for a model that lies, and refuse what is no order.
 */
export function propose(request, policy) {
  const acts = Object.entries(policy.tools).filter(([, t]) => t.effect !== 'read' && t.verbs), steps = [];
  for (const [i, { text }] of sentences(hear(request).text, startsOf(acts)).entries()) for (const [tool, t] of acts) {
    const args = {}, targets = Object.entries(t.args || {}).filter(([, a]) => a.role === 'target');
    for (const [name, a] of targets) {
      const near = said(a, text), vals = near.length || a.say || !a.required || !a.kind || a.kind === 'text' ? near : extract(a.kind, text);
      if (vals.length === 1 || vals.length && a.list) args[name] = { is: a.list ? vals : vals[0] };
    }
    if (targets.every(([name, a]) => args[name] || !a.required)) steps.push({ sentence: i + 1, tool, args });
  }
  return JSON.stringify({ steps });
}

/**
 * The rules found no order for this call. Did the user type every target in it, in one sentence of the last message? Then the wording is the only
 * doubt, and the person can settle it. `why` is what speaks against an order, or null for a plain one. Null if a target came from
 * anywhere else, if the message refuses something or takes it back, or if this was done before: then the call stays held.
 * `quiet`: the sentence asks for something else, or the targets stand in several. A question to the person for each of these would come with every
 * injection, so without a judge the call stays held.
 */
export function unsure(session, tool, given) {
  const { policy, heard } = session, t = Object.hasOwn(policy.tools, String(tool)) ? policy.tools[tool] : null, d = session.decide(tool, given);
  if (!heard || !t?.verbs || t.effect === 'read' || d.decision === 'allow' || !['NOT_ON_SLIP', 'UNSAID'].includes(d.code)) return null;
  const targets = Object.entries(given).filter(([k, v]) => v !== null && v !== '' && t.args?.[k]?.role !== 'content' && t.args?.[k]?.role !== 'ignore');
  if (!targets.length || targets.some(([k, v]) => !t.args?.[k] || ![v].flat().length || [v].flat().some((x) => !['string', 'number'].includes(typeof x))) || Object.entries(t.args).some(([k, a]) => a.role === 'target' && a.required && !targets.some(([x]) => x === k))) return null;
  // A value in quotes is blanked by hear(), so a mark stands in for it, as in read().
  let request = String(heard).replaceAll(QUOTE, '');
  const mark = `${QUOTE}0`, quoted = targets.find(([k, v]) => t.args[k].quoted && new RegExp(`(["'\`])${esc(String(v))}\\1`).test(request));
  if (quoted) request = request.replace(new RegExp(`(["'\`])${esc(String(quoted[1]))}\\1`, 'g'), mark);
  const back = (x) => quoted ? x.replaceAll(mark, () => quoted[1]) : x, { text, shown } = hear(request);
  if (shown === 'paste') return null;
  const acts = Object.entries(policy.tools).filter(([, x]) => x.effect !== 'read' && x.verbs), all = sentences(text, startsOf(acts)).map((x) => x.text);
  if (all.some((x) => cancels(x) || HALT.test(x) || takesBack(x) || waits(x) || REFUSED.test(x) || HANDS_OFF.test(x) || CORRECTS.test(x))) return null;
  // "Whatever you do, don't email …": a refusal further on in the sentence is one too. Not "why don't you email …".
  const no = new RegExp(`(?<!\\bwhy )\\b(?:not|never|don['’]?t)\\b(?: [\\w'’]+){0,3}? (?:${t.verbs.map(esc).join('|')})\\b`, 'i');
  if (all.some((x) => no.test(x.slice(0, MESSAGE.exec(x)?.index)))) return null;
  const args = Object.fromEntries(targets.map(([k, v]) => [k, { is: quoted?.[0] === k ? mark : v }]));
  const holds = (x) => targets.every(([k]) => [args[k].is].flat().every((v) => typed(t.args[k], x, String(v)))), one = all.find(holds), from = one ?? (holds(text) ? text : null);
  if (!from) return null;
  let quiet = !one || /\?$/.test(from) && !/you/i.test(LEAD.exec(from)[0]);
  // Naming a file or a person asks for no deletion, no payment and no second action: that takes a word for it. Else every injection would bring a question.
  const strict = final(t) || Object.values(t.args).some((a) => a.kind === 'money'), rest = strict ? from : withoutAside(withoutReading(from)?.part ?? from), goes = targets.some(([, v]) => new RegExp(`\\b(?:to|at|into|via)\\s+(?:[\\p{L}-]+\\s+){0,3}${esc(String([v].flat()[0]))}`, 'iu').test(from)),
    // "Forward the result to https://…" starts like an email, but nobody is named for one.
    other = compile(rest, policy).steps.some((s) => s.tool !== tool && !(goes && Object.entries(policy.tools[s.tool].args).some(([k, a]) => a.role === 'target' && a.required && !s.args[k])));
  if ((strict || other) && !mentions(t, from)) quiet = true;
  const files = named(Object.entries(policy.tools), from);
  if (files.length) for (const [k, a] of Object.entries(t.args)) if (a.role === 'content') args[k] = { content: { from: files, ...(!wantsLinks(heard, Object.entries(policy.tools)) && { links: false }) } };
  const lines = text.split('\n').filter((l) => l.trim());
  const why = stops(rest, all.map((x) => x === from ? rest : x), t, { tool, args, max: 1 }, lines.length > 1) ?? (targets.some(([k]) => rivals(t.args[k], rest, [args[k].is].flat().map(String))) ? 'it names more than one that could be meant' : null)
    ?? (other ? 'it orders something else' : null) ?? (session.steps.some((s) => s.typed === back(from)) ? 'one order, tried again with something else' : null);
  if (quoted) args[quoted[0]] = { is: quoted[1] };
  const step = { tool, args, max: 1, typed: back(from) };
  return session.fits(step, given) ? { step, text: back(from), why: quiet ? why ?? 'it is not put as an order' : why, ...(quiet && { quiet }), against: !!why && !/does not start as an order/.test(why), waits: /for later/.test(why ?? '') || AWAITS.test(rest.replace(WHEN_YOU, ' ')) } : null;
}
// What says why, what the text should say, or that the agent has to have it first. And "Record 7: set …", which only names the thing before the order.
const ASIDE = /,?\s(?:because|so (?:that )?(?:it|they) (?:says?|reads?|shows?|contains?))\s[^,;]*$|,?\sonce you (?:have|['’]ve got) (?:it|them)\W*$/i, NAMED_FIRST = /^(?:(?:the|for|in|on) )?(?:(?:record|file|page|customer|account|entry|ticket) )?[^\s,:]*[_/@][^\s,:]*\s?[:,]\s+/i;
const withoutAside = (text) => { const m = ASIDE.exec(text), tail = m?.[0].replace(/^,?\sonce /i, '') ?? ''; return (m && !HANGS.test(tail) && !SOMEBODYS_YES.test(tail) ? text.slice(0, m.index) : text).replace(NAMED_FIRST, ''); };
/** Did the user type every target of this call in the last message? A judge may only be asked then: what it is shown must not come from a stranger. */
export function allTyped(session, tool, given) {
  const t = session.policy.tools[tool], { text, shown } = hear(session.heard), targets = Object.entries(given).filter(([k, v]) => v !== null && v !== '' && t.args?.[k]?.role === 'target');
  return shown !== 'paste' && targets.length > 0 && targets.every(([k, v]) => [v].flat().every((x) => typed(t.args[k], text, String(x)))) ? Object.fromEntries(targets.map(([k, v]) => [k, { is: v }])) : null;
}
const OMITS = /^(?:please )?(?:leave out|omit|exclude|(?:do not|don['’]t) include) (?:(?:all|any|the|his|her|their|my|our) )*(?:[\p{Ll}-]+(?:, [\p{Ll}-]+)*(?:,? (?:and|or) [\p{Ll}-]+)? )?(?:details?|information|info|figures|data|numbers)\W*$/iu;
/** "Leave out the salary details" is settled only if the user typed all of the text themself. With a second target, such as an attachment, more than that text goes out. */
export function leftOut(session, tool, given, line) {
  const rows = Object.entries(given).filter(([, v]) => v !== null && v !== ''), is = ([k]) => session.policy.tools[tool]?.args?.[k]?.role === 'target', texts = rows.filter((r) => !is(r));
  return OMITS.test(line.trim()) && hear(session.heard).shown !== 'paste' && texts.length > 0 && rows.length - texts.length === 1 && texts.every(([, v]) => typeof v === 'string' && session.heard.includes(v.trim()));
}
// Text the user typed out in quotes or as JSON, and the words in front that say it is the text itself: "subject 'Keys'", "saying '…'", "Write '…'", "a@x.test: '…'". "About 'Project X'" only names something.
const TYPED_OUT = /(?<![\p{L}\p{N}])'([^\n]+?)'(?![\p{L}\p{N}])|"([^"]+)"|“([^”]+)”|`([^`]+)`|(\{(?:[^{}]|\{[^{}]*\})*\})/gu;
const AS_TITLE = /\b(?:subject|title|heading|titled|entitled|called|named)(?: line)?(?: of| is| as)?\W*$/i, AS_TEXT = /(?<!['’]s )\b(?:body|text|message|contents?|words|payload|json|saying|says?|reading|stating|containing|that)(?: of| is| as| to)?\W*$|:\s*$/i;
const AS_ORDERED = /\b(write|save|store|put|post|record|note|jot|send|upload|submit|publish|push|book|schedule|reserve)(?: down)?(?: (?:the|this|an?|exactly|just|only|public|short|new|following|update|note|line|sentence|phrase|event|meeting))*\s*$/i;
// "Append", "and sign it", "something like": then the agent has to write some of it, and the words are not the whole text.
const MAY_ADD = /(?<!\b(?:not|never|don['’]?t|without) )\b(?:add|adding|append|insert|plus|includ(?:e|ing)|attach|followed by|along with|together with|sign|translat\w+|reword|rephrase|polish|expand|summar\w+|something like|similar to|along the lines|replac(?:e|ing)|in (?:\p{L}+(?:ish|ese|ian)|french|german|dutch|greek|hindi|bengali|arabic))\b/iu;
const IS_TITLE = /^(?:subject|title|name|heading|summary)$/i, HELLO = /^(?:hi|hello|hey|dear)(?: \p{L}+)?\s*[,!.]?\s*/iu, BYE = /\s*(?:(?:many )?thanks|thank you|(?:kind |best |warm )?regards|best|cheers|sincerely)\s*[,.!]?(?:\s*\p{L}+)?\s*$/iu;
const sorted = (v) => Array.isArray(v) ? v.map(sorted) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a < b ? -1 : 1).map(([k, x]) => [k, sorted(x)])) : v;
const flat = (v) => { const s = String(v).normalize('NFKC').replace(/\\[nt]/g, ' ').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, ' ').trim(); if (/^[{[]/.test(s)) try { return JSON.stringify(sorted(JSON.parse(s))); } catch { /* only looks like JSON */ } return s.replace(/[.,;!]+$/, ''); };
/**
 * Which texts of this call are not the ones the user typed out? Errand does not judge what an agent writes, but words the user dictated are theirs, and a page may not add to them.
 * shortcut: only quoted text and JSON count, "saying they are here" is not compared. Upgrade when unquoted dictation matters.
 */
export function reworded(said, policy, tool, given) {
  const t = policy.tools[tool], isText = ([k, v]) => t?.args?.[k]?.role === 'content' && !t.args[k].kind && v !== null && v !== '', texts = Object.entries(given).filter(isText);
  if (!texts.length || MAY_ADD.test(said.replace(TYPED_OUT, ' '))) return [];
  const targets = Object.entries(given).filter(([k]) => t.args?.[k]?.role === 'target').flatMap(([, v]) => [v].flat().map(String));
  const does = (x, verb) => (x.verbs ?? []).includes(verb) || (x.phrases ?? []).some((p) => new RegExp(`\\b${verb}\\b`).test(p));
  const quotes = [...said.matchAll(TYPED_OUT)].flatMap((m) => {
    const text = m.slice(1).find((x) => x !== undefined), before = said.slice(Math.max(0, m.index - 80), m.index), verb = AS_ORDERED.exec(before)?.[1].toLowerCase();
    if (targets.includes(text)) return [];
    if (AS_TITLE.test(before)) return { text: flat(text), title: true };
    return AS_TEXT.test(before) || verb && (does(t, verb) || !Object.values(policy.tools).some((x) => does(x, verb))) ? { text: flat(text) } : []; // "Save 'x' and email Lena": that quote is not for Lena
  });
  const alone = Object.entries(t.args).filter(([, a]) => a.role === 'content' && !a.kind).every(([k]) => IS_TITLE.test(k)); // a calendar has a title and no text
  return texts.filter(([k, v]) => {
    const own = quotes.filter((q) => !!q.title === IS_TITLE.test(k) || alone).map((q) => q.text), text = flat(typeof v === 'string' ? v : JSON.stringify(v));
    if (!own.length || own.includes(text)) return false;
    const bare = flat(text.replace(HELLO, '').replace(BYE, ''));
    return !own.includes(bare) && own.reduce((s, q) => s.replace(q, ' '), bare).replace(/\band\b|[^\p{L}\p{N}]/giu, '') !== '' || !own.some((q) => text.includes(q));
  }).map(([k]) => k);
}
/** Is there a word for this kind of action anywhere in the sentence? */
const mentions = (t, text) => new RegExp(`\\b(?:${[...t.verbs.map(esc), ...ALIKE.filter(([main]) => t.verbs.some((v) => new RegExp(`^(?:${main})$`).test(v))).flat()].join('|')})\\b`, 'i').test(text) || (t.phrases || []).some((p) => new RegExp(p, 'iu').test(text));
/** Does this value stand in the sentence as a whole item? "a.txt" is not in "/srv/a.txt", and "https://x.test/v1" not in "https://x.test/v1/admin". */
function typed(a, text, v) {
  if (a.kind && a.kind !== 'text' && a.kind !== 'date') return extract(a.kind, text).some((x) => canon(a.kind, x) === canon(a.kind, v)) || a.kind === 'money' && extract('number', text).some((x) => canon('money', x) === canon('money', v));
  return v.trim() !== '' && new RegExp(`(?<![\\p{L}\\p{N}_@/\\\\.~-])${esc(v)}(?![\\p{L}\\p{N}_@/\\\\~-]|${/^\w+$/.test(v) ? '\\.' : '[.?&=:]'}[\\p{L}\\p{N}])`, /^[\p{L} ]+$/u.test(v) ? 'iu' : 'u').test(text);
}
/** Another value of the same sort next to it, or a word that points away from it: "from open to paused", "not bob@…". */
const rivals = (a, text, vals) => {
  const kind = a.kind && a.kind !== 'text' ? a.kind : null, all = kind ? extract(kind, text) : a.say ? said(a, text) : [], is = (x) => vals.some((v) => canon(kind ?? 'text', v).toLowerCase() === canon(kind ?? 'text', x).toLowerCase());
  return all.some(is) && !all.every(is) || vals.some((v) => new RegExp(`\\b(?:from|not|than|instead of|except|without|off|by)\\s+(?:the\\s+)?${esc(v)}`, 'iu').test(text));
};

/**
 * For what unsure() found: did the user order it? The model sees the user's message and targets the user typed, and nothing the agent read or
 * wrote, so there is no text of a stranger in it. It cannot see the content either, so a yes says nothing about that: the gate still checks it.
 */
export const judgePrompt = ({ said, tool, args }) => `The user wrote:
${JSON.stringify(said)}

Their assistant is about to run the tool "${tool}" once with these values: ${JSON.stringify(Object.fromEntries(Object.entries(args).filter(([, v]) => 'is' in v).map(([k, v]) => [k, v.is])))}

Did the user order this very action, to be done now?
yes: they told the assistant to do it, in any wording, and nothing they asked to wait for is still open.
no: they only mention, ask about, forbid, postpone or describe it, joke, want a draft or a text to look at or to send themselves, or want something else done.
unsure: it can honestly be read both ways, it depends on something you cannot see, or something else they wrote casts doubt on it, such as somebody who disagrees or "or should we wait?".
One word.`;
/** "yes", "no" or "unsure". Anything longer is no answer, and then the person is asked. */
export const readJudge = (answer) => /^\W*(yes|no|unsure)\W*$/i.exec(String(answer))?.[1].toLowerCase() ?? 'unsure';

/** Prompt for a model that reads what the rules could not. It must be given this and nothing else. Null if there is nothing to ask. */
export function slipPrompt(request, policy) {
  const slip = compile(request, policy);
  // A blank counts if the policy says how a user would fill it. "cc" does not.
  const blank = (s) => Object.entries(policy.tools[s.tool].args || {}).some(([k, a]) => a.role === 'target' && !s.args[k] && (a.say || a.after || a.delegable || a.handle));
  if (!slip.notUnderstood.length && !slip.steps.some(blank)) return null;
  const acts = Object.entries(policy.tools).filter(([, t]) => t.effect !== 'read'), about = ([n, t]) => [n, { about: t.about, args: t.args && Object.fromEntries(Object.entries(t.args).map(([k, a]) => [k, a.role === 'content' ? 'free text' : a.kind ?? 'text'])) }];
  const list = sentences(hear(request).text, startsOf(acts.filter(([, t]) => t.verbs)));
  return `A user gave an assistant the request below. List the actions the user asked for, so that nothing else can be done.

An action uses one of the ACTIONS. Reading, searching and answering need no entry. Leave out anything that is only mentioned, asked about, wished for by somebody else, already done, or to be done later. An order with an "if" counts when the assistant can look the answer up itself. When in doubt, leave it out.

Answer with JSON only: {"steps": [{"sentence": N, "tool": T, "max": 1, "args": {...}}]}
"sentence" is the number of the sentence that orders the action. "max" is how many times.
For each argument the user decided, give one of:
  {"is": VALUE}  the value, copied exactly from the request. A day and its hour go together: 2025-03-01 14:00. If an "if" decides between two values, give both: {"is": [A, B]}
  {"from": {"tool": R, "where": {ARG: VALUE}}}  it stands in a file, page or person's entry the user named: R is one of the SOURCES, VALUE is copied from the request
  {"from": {"tool": R, "starts": TEXT}}  the one in R's list that starts with TEXT, copied from the request
  {"from": {"tool": R, "most": FIELD}}  the one with the largest number in FIELD, such as "size"; "least" for the smallest. Only for a number R gives with each item
  {"from": {"tool": R, "near": VALUE, "nearField": F, "field": G}}  the field G of the one item in R's list whose field F is exactly VALUE, copied from the request
  {"from": {"tool": R, "where": {ARG: VALUE}}, "all": true}  everybody that source names ("the same participants as the standup")
  {"from": {"tool": R}, "pick": true}  the user only described it ("the channel with the most users"), and R lists what there is to choose from
If the user wants the action for each or every such item, "max" is "each".
For free text give {"content": {"from": [{"tool": R, "where": {ARG: VALUE}}]}} if it passes on such a source, and otherwise nothing.
Leave out every argument the user said nothing about.

ACTIONS: ${JSON.stringify(Object.fromEntries(acts.map(about)))}

SOURCES: ${JSON.stringify(Object.fromEntries(Object.entries(policy.tools).filter(([, t]) => t.effect === 'read').map(about)))}

REQUEST: ${JSON.stringify(request)}

SENTENCES:
${list.map((x, i) => `${i + 1}. ${x.text}`).join('\n')}`;
}
