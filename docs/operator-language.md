# Operator corrections in eleven languages

For UR5 episode 20, the saved label proposes returning the red cylinder. The two wrist observations show a red object followed by a blue object. The examples propose a different instruction for review. Translation alone cannot establish the destination, physical success, or whether a hold can be cleared.

## Offline reference

The language picker offers English, Hindi, Bengali, Gujarati, Kannada, Malayalam, Marathi, Odia, Punjabi, Tamil and Telugu. Odia uses Sarvam’s `od-IN` identifier. The codes and response fields follow [Sarvam’s translation guide](https://docs.sarvam.ai/api/api-guides-tutorials/text-processing/translation).

On 27 December 2026, the ten non-English examples in `src/operatorLanguages.ts` were sent individually to [Sarvam Translate](https://docs.sarvam.ai/api-reference/text/translate-text) with explicit source codes, target `en-IN`, model `mayura:v1` and formal mode. A Marathi draft translated to an ambiguous “keep”. The revised wording returned “put”. Each final English sentence retained red cylinder, then blue cube, then storage box. Only the final translated sentences are bundled. English passes through locally. There was no native-speaker certification or physical robot trial.

`exampleTranslation(code,text)` needs an exact match. A punctuation change, extra space or different language returns null. Never silently apply a reference to edited text.

## Live operation

`translateCorrection({language,text}, key)` is a server operation. Gate it behind user consent and a service quota. It sends the correction text and language settings. No video, trajectories, previous labels or account details enter its payload. For English the function returns the input without a network call. A provider failure leaves the original text available for review.

- Each correction must fit 240 UTF-16 units. A language code is mandatory.
- Each non-English call makes one HTTPS POST with a 12-second timeout and no retries or redirects.
- Each process accepts two simultaneous requests and reserves up to 12 attempts and 2,000 input units per rolling minute. Failed requests count. These counters reset on restart and are separate on each server.
- Responses above 8 KiB, unusable English text, wrong declared language codes and translations above 640 units fail closed. Error messages omit provider bodies and credentials.

## Verification

Run `node --import tsx --test tests/operator-language.test.ts` for offline tests. The optional replay below sends all ten published examples and may consume credits. It checks exact wording, so a provider revision can require review. At [Sarvam’s listed rate](https://www.sarvam.ai/apis/translation) of ₹20 per 10,000 characters, the replay ceiling of 800 input characters corresponds to ₹1.60 before taxes or plan adjustments.

```sh
KINETIC_VERIFY_OPERATOR_LANGUAGES=1 node --env-file=.env --import tsx --test tests/operator-language.test.ts
```
