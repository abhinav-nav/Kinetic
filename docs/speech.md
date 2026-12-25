# Recording and checking an instruction

In Capture, select **Sarvam AI** and click **Speak instruction**. Wait for **Listening** before speaking. The live meter follows the actual microphone stream. Click **Finish speaking** as soon as the instruction is complete. The session stops at 11 seconds. A timeout discards the unfinished turn so that a truncated correction cannot become a task. Use a shorter phrase or type the instruction if necessary.

The station sends microphone audio to Saaras v4 through the local gateway. The final text is used for extraction, translation and the independent task check. Review the proposed colors and correct any errors before starting a capture or a batch. Switching tabs ends active dictation. No microphone is opened by visiting Capture, playing an example or running a test.

## Reading the evidence

Open **Speech timing** on a dictated command. The strip shows the RMS level of consecutive audio packets. In Review, select a transcript word to highlight the intersecting intervals. Bar heights show relative signal level on a scale from −60 to 0 dBFS. A small baseline keeps quiet intervals visible. The last packet can cover less than 100 ms. Time to final text runs from the operator's finish action to receipt of the final transcript and includes draining, transport and service time.

The color rows show the time of uniquely matched color words in the transcript. They use the confirmed task and Saaras word times. A repeated color, an ambiguous word or absent timing cannot receive an inferred time. A transcript that does not match the word list after normalization appears as plain text. The speech and motion clocks are separate. Selecting a word never seeks the video.

Warnings can indicate clipping or a quiet signal. Kinetic counts near-full-scale samples at absolute amplitude 32,760 or above and flags a proportion of at least 0.5%. It measures activity in 20 ms windows above −48 dBFS. A peak below −32 dBFS or less than 180 ms of signal activity prompts a check. The meter also responds to background sound. It cannot identify speech, prove which words were spoken or estimate recognition accuracy.

## Transport and privacy

The audio worklet quantizes a mono 16 kHz stream into signed 16-bit PCM. Every full packet contains 1,600 samples. Finishing stops the track, sends the incomplete packet without padding, and waits for the worklet's sample count before ending the provider turn. Counts from the worklet, browser and local gateway must agree. The gateway counts forwarded samples and packets. There is no provider-side sample receipt.

Missing audio, less than 150 ms of input, a peak at or below −70 dBFS, missing acknowledgements, unsolicited final text, invalid packet counts, an unavailable input or a timeout keep the turn out of the task parser. A microphone permission request that resolves after cancellation releases the device without opening a speech connection. Reservations may still apply for an already-open upstream session.

The saved take includes text, word times when available and a compact `pcm-1` signal trace. The trace contains sample rate, sample and packet-level measurements, activity, clipping and finalization time. Raw microphone audio is never written to the local archive. Text and timings can still be sensitive. Editing a transcript clears its linkage to the previous speech trace. A batch shares its one confirmed instruction across each take. Its triage summary omits the instruction, words, signal trace and media.

## Reproduction

Run `node_modules/.bin/tsx --test tests/voice.test.ts tests/engine.test.ts` without a key or physical devices. An in-process harness runs the actual worklet and browser controller against a scripted speech gateway and provider. It exercises all 1,600 possible packet end positions, compares the bytes of a non-aligned 3,713-sample stream, and checks that dropped audio, late permissions, mismatched counts, silence and cutoff cannot trigger parsing. The instruction checks also reject partial-word quotes, several common English and Hindi denials, and explicit corrections that select the rejected color.

These are controlled transport and grammar tests. The saved replay example comes from an earlier synthetic speech run. It has real word timings and no retrospectively invented microphone measurements. Human speech, device compatibility, noise conditions and language accuracy still require operator trials.
