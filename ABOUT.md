# Why this role

I like building AI products where the hard part is not just calling a model, but deciding what the system is allowed to trust. AgentCollect feels interesting for that reason: in collections, a wrong contact is not just bad data, it can create compliance and customer-trust problems.

That is close to how I think about product engineering: useful automation should move fast, but still know when to stop and ask for human review.

## How I work with AI tools

I use AI tools for planning, implementation, and review, but I do not treat the first answer as final. I usually ask models to find weak assumptions, produce counterexamples, and check whether the implementation matches the plan.

For this challenge, the most useful AI feedback was a concrete failure case: the code could pass tests while still merging one person's name with another person's contact channel. I changed the grouping logic and added regression tests because of that.

## Your last project

- **One ambiguity** you faced and how you resolved it: In HeroKid, AI-generated children's stories had to be creative, but also safe and parent-friendly. I handled that by keeping the generation flow narrow, adding product-level safety checks, and building `story-eval-harness` to evaluate story quality and catch risky outputs instead of relying on prompts alone.
- **One tradeoff** you made and why: I chose a pragmatic mobile-first product stack over trying to build a broad AI platform. React Native, Expo, Next.js, TypeScript, Supabase, and Gemini let me ship the real user experience faster, while keeping the AI pieces focused on the product workflow.
- **One mistake** you made and what you changed: Earlier, I underestimated how many edge cases appear once AI output enters a real product flow. I changed my process to add more explicit checks around model output, user-facing states, and failure handling instead of assuming a good prompt is enough.
- **One review comment** that made you change your mind: During this challenge, Codex pointed out that my green test suite still missed a fabrication path: a weakly linked email or phone could be attached to the wrong named person. That changed my approach from "merge likely related evidence, then score" to "only merge when the person/contact link is defensible, otherwise abstain."

## Anything you'd improve about THIS challenge or your CLAUDE.md

I liked that the challenge rewards planning before coding. One thing I would add is a tiny example output row for both a usable contact and a cannot-verify case. That would make the output contract clearer without making the task easier.
