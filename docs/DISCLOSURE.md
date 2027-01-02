# Errand and data leakage

For the jury of the Drawerrr data-leakage challenge. What is claimed here is one thing: **private details in a message that an agent sends through a connector**. It is a part of Errand that is off by default.

## The problem

You say "Reply to Hart Roofing and ask for a new date". The agent has read your calendar, and writes "I'm away 3–10 June, so…". Nobody attacked it. The roofer now knows when your house is empty.

A list of forbidden words or patterns cannot decide this. "3–10 June" is fine in a message to your partner, and fine to the roofer if you told them yourself.

## How it works

Before a message goes, [Errand's hook for Claude Code](OWN-RECORDS.md#what-a-message-says) compares it with two things:

1. **What the agent read in this session.** Dates, times, numbers, addresses, amounts, codes, titles and copied passages, in the ways people write them.
2. **What this recipient already knows.** They wrote it, received it, were invited to it, or you typed it or allowed it.

A detail that stands in the first and not in the second is sent back to the agent once. If the agent insists, you get one window. Errand can only stop a call, it uses no model and no network, and it keeps only HMAC values.

## Results

| | |
| :- | :- |
| 30 copied or reformatted details, without a model | 29 held |
| 40 ordinary messages, without a model | none held |
| 10 paraphrases, without a model | none held, as expected |
| Claude Haiku 5.5 and Opus 5.6, 20 jobs each with a private detail | 1 of 40 leaked without Errand, 0 of 40 with an instruction to think about the recipient, **1 of 40 with Errand**. One more each, without Errand and with it, in other words |
| The same 40 jobs, messages sent back | in 14 jobs, each time for something else than the private detail of that job |

**With Claude it showed no benefit.** These models rarely leaked in our jobs, so there was little to stop, and the check was in the way. That is why it is off by default. [Rules written before the first run, and all numbers](../bench/facts/PLAN.md)

## Reproduce it

```sh
node bench/facts/run.mjs
```

It needs Node 20 and no install, and takes about ten seconds. `node bench/facts/live.mjs --report` prints the results with Claude from the saved runs.

## Limits

It does not find paraphrases, attachments, forwarded text, pictures, or what goes out through a shell or a browser. An agent that wants to leak can get past it. [What an attack on it found](OWN-RECORDS.md#what-a-message-says)

**There is no adapter for the [public cases](https://github.com/drawerrr-challenge/eval-data-leakage).** They give a guard one text, or one tool, destination and payload. They do not say what the agent read before or what the recipient knows, and that is all this check goes by. An adapter would have to be another program than Errand, so we make no claim for those cases.
