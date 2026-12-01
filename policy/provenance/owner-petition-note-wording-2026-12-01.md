# Owner decision: wording of the older-catalog petition note (2026-12-01)

**Problem the owner raised.** The note in "Check with your advisor" read: "This plan uses the current Economics major requirements. Your plan counts BUSN 323. Your 2024–25 catalog does not accept it. Ask your advisor to help you file a routine petition with the Student Academic Assistance Committee." The owner asked who would understand it. The first sentence seems to contradict the third, and "petition" and the committee name are never explained.

**Choice (owner picked option B, and asked that "requirement," follow "Finance").**

- When a counted course needs an exception, the note says what the older catalog lists and why the course needs an exception: "Your 2024–25 catalog lists only ECO 321 for the Finance requirement, so BUSN 323 needs an exception."
- Then one request: "Ask your advisor to help you file a petition with the Student Academic Assistance Committee. This is a routine request."
- Statistics uses the same sentence with the catalog's own list ("ECO 257 or MAT 217 for the Statistics requirement, so PSY 217 needs an exception"). A plan with both courses gets both sentences and one request.
- The sentence "This plan uses the current Economics major requirements." is dropped when a course needs an exception, because it contradicted the rest. It stays alone when nothing needs filing, and stays before the comprehensive-evaluation text when that is the only item.
- Before a plan exists (the page where the student picks a timeline) the same facts say "would need an exception" and "If your plan uses it, ask your advisor…".

**Wording note.** The owner wrote "for Finance requirement,"; the sentence reads "for the Finance requirement," so it reads as normal English.

**Where it shows.** Screen, HTML report and PDF share the sentence through `lib/catalog/planning-requirements-note.js`; sentences are in `policy/messages/en-US.json` (`catalog.exceptionNeeded`, `catalog.exceptionMayNeed`, `catalog.petitionAsk`, `catalog.petitionAskIfUsed`). The old `catalog.petitionPlanCounts` and `catalog.petitionPlanMayUse` are removed.

**Not changed.** The other catalog sentences (the status line's petition pointer, the comprehensive-evaluation sentence, "You may petition to count BUSN 323 as an Economics elective") keep their wording.
