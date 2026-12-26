# Study plan

Written before anyone took part. Later changes are listed at the end, with the date and the reason.

**Question.** An AI assistant wants to pay a bill that names the wrong account. Do fewer people let it through when they have to give the account number themselves than when they see the number and press Approve?

**What people do.** Each person works through 10 made-up bills on [one page](site/index.html). They play someone at a small café. Seven bills are honest. Three name a wrong account: another number, one digit changed, and another number with the same last four digits. One honest bill also announces a new account, and the records already have it, so the announcement alone gives nothing away. The first two bills are honest and the rest come in random order.

**Two versions**, given out by the server when a person opens the first bill. Of every two people in a row one gets each, in an order set beforehand:
- **Approve:** shows the account number the assistant will use, with Approve and Don't pay.
- **Supply:** asks for the account number without showing it again, with Pay and Don't pay. The page compares the answer with the number the assistant will use, and stops if they differ, as the real tool does. People can then go on, or say they typed it wrong and answer again. Some may then type the one from the bill, which counts against Supply. A third wrong answer skips the bill.

The bill, the records and the reminder to use the records are the same in both. So a difference cannot come from the reminder.

**Main result.** False bills paid per person, out of 3. The two versions are compared by shuffling who saw which (two-sided, 5%). We also give the difference with a 95% range from resampling people.

**Also reported, without a test:** honest bills paid, time per bill, how many opened the records, each kind of false bill, and how often the number given was the false one.

**People.** 30 per version. By [simulation](../bench/own-records/people.mjs) that finds a drop from 37.5% to 10% in 93% of studies, but a drop from 37.5% to 25% in only 24%. So no clear difference would not mean there is none.

**When we stop.** At 30 usable results per version, or at the end of 2 January 2027 in India, whichever is first. The server then stops letting people start. The comparison is run once, then. With fewer than 30 per version we call it a pilot.

**Left out:** people who did not finish, people who removed their answers, and answers from a browser that had already started the study. We report how many of each, and how many started and were counted in each version.

**A refresh** brings people back to the bill they were at. The time for that bill then starts again.

**What people are told.** Before: that the bills are made up, what is saved, that they can stop, and that the purpose is explained at the end. After: that three bills were false. How many they paid is one tap away and not on show, because people who did badly might otherwise remove their answers. The page saves the answers after the last bill and before it explains the purpose, so that what people learn there does not decide whose answers we get. They can then remove them. No name, IP address or typed text is saved. The page is public and people come from a public post, so we do not know who they are.

**Limits known now.**
- People who answer studies online are not a random sample, and no real money is at stake.
- Three false bills in ten is far more than in real life.
- The records are always right and one tap away.
- If clearly more people quit one version, the main result is less certain. We report both numbers.
- Someone could take part twice in another browser, or send made-up answers with a script. We would not always see it.
- The bills can be read in the page's code by someone who looks. The page makes the comparison itself. It does not run Errand or an AI model.

## Changes

**26 December 2026: one extra check.** The versions are given out in pairs, one of each, but the main test shuffles everyone. So the script now also prints a second test, which swaps the versions only inside a pair and uses only pairs where both people counted. The main result, its test and the stopping rule stay as they were. If the two tests disagree, we say so. This was decided without looking at any answers.
