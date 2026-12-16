# Requirements guide

## The words

| Word | Means | Use it when |
| :--- | :--- | :--- |
| **MUST**, **MUST NOT** | No exceptions | Breaking it breaks correctness, safety, data, a contract, or the point of the product |
| **SHOULD**, **SHOULD NOT** | A strong default | There is a known good reason to do otherwise. Write that reason as the exception |
| **MAY** | Free to leave out | Nothing else may depend on it being there |

These words count only in capitals (RFC 8174). Inside a requirement, do not write them in lower case: use capitals if it is a rule, or "can", "is able to", "typically" if it is not. REQUIRED, SHALL, RECOMMENDED and OPTIONAL are allowed, but MUST, SHOULD and MAY read better.

Section 1 of every PRD carries the BCP 14 paragraph from the template, word for word.

## The shape

```markdown
- **REQ-001** [MUST]: The <actor> MUST <what one can observe> when <condition>.
  - *Rationale*: <why it exists. For SHOULD: when it may be skipped.>
  - *Acceptance Criteria*: Given <state>, when <event>, then <result with an exact value>.
```

`REQ-001` for behaviour, `REQ-NFR-001` for quality limits, `REQ-ERR-001` for failures.

1. **One ID, one rule.** "MUST check the file and MUST send it" is two requirements.
2. **Name the actor.** "The billing service MUST reject…", not "Invalid input MUST be rejected".
3. **Give the number.** Not "fast", but "95 of 100 requests finish in 150 ms, at 200 at once".
4. **No gaps.** TBD, "etc." and "as appropriate" are not requirements. Make the gap an open question, and write down what you assume until it is answered.
5. **IDs never move.** Not renumbered, not used twice, not even after one is withdrawn.

## The interview

Look things up first. A question the code answers costs the person time and trust.

The open decisions form a tree. Ask only those whose parents are settled, two to five at a time, each with a recommendation. Then ask what the answers opened up.

1. **Problem and measures.** Who has the problem? What does it cost them? Which number shows it is solved?
2. **Scope.** What is in the first version? What is left out, and why?
3. **Behaviour.** What must always hold? What is only a default?
4. **Quality limits.** Speed, privacy, security, repeated requests, what gets logged. With numbers.
5. **Failures and rollout.** What happens when something it needs is down? How is it switched on, and how is it undone? Where is it tested?

## Before you hand it over

- Section 1 has the BCP 14 paragraph, and every section of the template is there.
- Every ID is used once. Every requirement has a capital keyword in its sentence, and acceptance criteria.
- There is at least one behaviour requirement and one quality limit.
- No requirement holds a lower-case must, should or may, a placeholder, or a vague word.
- Every open question names an owner and says what it blocks, or "None".
- The table in section 10.2 has every requirement.
