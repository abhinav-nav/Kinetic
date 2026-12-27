# Kinetic hosted edition

The production site combines a public recording station, in-browser policy training, a Python fit service and a Node service for live Sarvam calls. The optional shared trial uses sensitive production variables and a private usage ledger. The public API does not serve the single-host workspace database.

## Studio and trial controls

[Project guide](../studio/PROJECTS.md) · [Live Studio](https://kinetic-policy-studio.vercel.app/studio). The shared trial is limited to the production alias. The server checks the request origin and an explicit trial header, selects only the configured agents, and reserves through conditional writes on a private Blob object before calling Sarvam. Usage includes tests and attempts that fail downstream. The ledger stores counts, a salted visitor identifier for cooldowns, and short-lived dubbing job mappings. It contains no recordings, transcripts, labels or provider keys. An absent or unreadable ledger disables shared access. It must never be automatically initialized or reset. The end is 2027-01-01 00:00 IST, exclusive. Remove server secrets after the event.

Use the maintenance command from a trusted local environment with the private Blob token injected. The pause command keeps the counters intact. Recheck status after a write conflict. Already-started provider actions may finish.

```sh
node --import tsx scripts/trial-admin.ts status
node --import tsx scripts/trial-admin.ts pause
```

For a separate deployment leave the trial unconfigured. Local training and personal connections work without a shared provider account. Do not expose BLOB_READ_WRITE_TOKEN or KINETIC_TRIAL to a browser or commit them.

## Try a review

1. Open [Operator review](https://kinetic-policy-studio.vercel.app/review). The wrist camera starts on episode 20. Use the two frame buttons and the earlier clip to inspect whether “return” is supported.
2. Open the [example operator brief](../operator/kinetic-ur5-brief.pdf). The default procedure is its saved Document AI transcription. Try any of ten saved Mayura translations, or type a new English correction. Other text needs shared availability or personal credentials for live translation.
3. Compare the proposed order with the two wrist observations. Correct the text if needed. Select the confirmation only if the procedure and footage support the corrected label. Save your decision.
4. Open **Train with my review**. Check how many episodes changed and download both checkpoints. The instructions and reviewer decisions have their own files and checksums. **Undo** restores the original choice in the browser.

The example validator covers the UR5 red cylinder, blue cube, box destination and supported returns. It requires a previously handled, displaced object before allowing a return. It flags unfamiliar text for manual review. It cannot confirm contact safety, placement success, force limits or arbitrary operating instructions. The text and camera evidence help a person decide which data to keep. The trained model consumes state history only.

## Bring your own data

[Cloud fit](https://kinetic-policy-studio.vercel.app/cloud) trains on a public Hugging Face ID or a small LeRobot ZIP. Expand **Review training episodes and refit** below the results. Choose a training episode, inspect its original task and verify the recording. For the pinned UR5 reference, switch between wrist and overhead cameras. For other data, review the matching MP4 or WebM on your device. Save a correction in the original language or invoke Mayura for English. A Document AI scan can provide a procedure line to cite. Select **Keep and relabel** or **Hold episode** and refit. Kinetic checks the dataset revision or archive digest and rejects validation IDs. The curated run excludes holds. Relabeling alone changes annotations. The same unfiltered fit and validation groups make effects comparable.

For CSV and JSONL, use [browser training](https://kinetic-policy-studio.vercel.app/train) to keep files on the device. For a larger LeRobot archive with raw video, durable shared workspaces, asynchronous jobs and batch camera mining, run the [single-host service](../studio/README.md). The Vercel worker only processes small telemetry snapshots. [Cloud limits](cloud.md) · [Production results and replay](hosted-results.md)

## Spoken review and policy comparison

[Try Dictate, Voice Agents, Content Studio and Cowork](review-tools.md). The hosted edition enables same-origin microphone access on request. The training worker never needs a Sarvam credential. The operator endpoint strips SDK console logs during bundling. Deploy the packaged handler, since an unbundled Voice Agents SDK can log signed URLs. The browser bundle contains no shared credentials.

## Live inference and privacy

Use **Connect Sarvam** in Operator review or the live settings in Cloud fit. API calls are explicit. The browser sends the visitor key to the same-origin endpoint as a bearer credential. The service forwards it to Sarvam for that request only. The key is never embedded in the build, local storage, exported weights or an application database. Disconnect or close the page when finished. Upload only authorized files. Hosting and provider retention policies still apply. Do not put a shared provider credential in a public build.

- **Read with Document AI** sends one [short English PDF or image](operator-document.md). It never follows instructions, links or scripts embedded in the OCR output.
- **Translate live** sends one [operator correction](operator-language.md) of up to 240 characters.
- **Recheck live** sends the selected public wrist crops to Clef, requests an instruction from 105B with an optional Conversations repair, and asks Prism about the operator correction. A disagreement blocks inclusion pending review. A response is evidence for the reviewer, never an instruction to a physical robot.

Cloud results may include task labels and excerpts. Only explicitly saved cloud runs persist in the browser. Saved UR5 choices use a dataset-specific local key. Keep exports private when the underlying work is sensitive. The single worker semaphore and burst guards are per instance. Apply host-level rate limits, authentication and budget controls before offering an unbounded multi-tenant service.

## Build and verify

Use Node 22.13 or later, npm, FFmpeg, Python 3.12 and a current Chrome. Build from the project root.

```sh
npm ci
npm run package:web
node studio/build.mjs
sh studio/offline/bootstrap.sh
npm run package:vercel
node scripts/test-project.mjs
node scripts/test-operator.mjs
node studio/offline/review.test.mjs .runtime/Kinetic-Train.html
npm test
uv run --python 3.12 --with-requirements studio/requirements.txt python -B -m unittest discover -s studio/tests
```

The build uses the approved reference assets and regenerates wrist crops with FFmpeg as necessary. It writes an isolated Vercel root at `.runtime/kinetic-vercel` with a public directory, two functions and their bounded dependencies. Link that directory to your own Vercel project, then deploy from inside it. Keep framework detection off and do not publish the source tree as static files. The Python function uses ASGI, Python 3.12 and pinned NumPy and PyArrow. Both functions have a 60-second limit. The public training and review pages work without a service credential.
