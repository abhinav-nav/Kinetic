# Operator briefs with Sarvam Document AI

Use a short English brief to recover the task sequence and exclusions for a demonstration review. Compare the extracted words with the original before accepting a proposal. OCR can misread numbers, reorder steps or lose a negation. A legible brief does not establish what the robot did.

## Try the saved example

The [one-page UR5 brief](../operator/kinetic-ur5-brief.pdf) is synthetic. It asks for the red cylinder first, the blue cube second and all other objects outside the storage box. The [saved OCR](../operator/operator-ocr-sample.json) comes from one completed Sarvam Parse job with one successful page. It contains the extracted text, settings and source SHA-256. It omits provider identifiers and credentials. The digest lets you check which PDF the saved result refers to.

Run the offline regression suite from the repository root.

```sh
node --import tsx --test tests/operator-document.test.ts
```

The tests check the public PDF against the saved digest, replay the text block and exercise the server using simulated HTTP responses. No network request or account is needed. To reproduce the live read, explicitly submit the sample PDF with your own Sarvam key. A fresh job costs credits and the wording can vary.

## Before sending a document

Only send files that you have permission to share. Remove personal details, confidential identifiers and hidden metadata first. The entire file travels through the server to Sarvam under a generic filename. The original bytes can still contain metadata. The document module keeps no file, text or credential cache.

Sarvam lists Parse at ₹0.50 per page before GST for pay-as-you-go customers. The provider documents a limit of 20 pages per request. [Parse pricing and limits](https://docs.sarvam.ai/doc-ai/parse/overview)

Confirm the retention policy for your account before submitting private material. Sarvam’s dedicated page gives a 45-day default, while its response guide mentions eight days. Enterprise settings may differ. [Retention policy](https://docs.sarvam.ai/doc-ai/resources/data-retention) · [Response guide](https://docs.sarvam.ai/doc-ai/parse/response-format)

## Input limits

- One PDF, PNG, JPG or JPEG, at most 2,800,000 decoded bytes. Send canonical base64 without a data URL prefix, line breaks or paths.
- One to four PDF pages. Use a plain export with a directly readable page tree. Encrypted documents, compressed object trees, incremental revisions and embedded active content can be refused. If the page count cannot be checked, print a clean PDF, select a still image or paste the relevant passage.
- One still image, up to 24 megapixels and 8,192 pixels per dimension. Animated PNG is unsupported.
- Up to 16,000 UTF-16 text units across all pages. An incomplete, blank or excessive result fails as a whole. No instruction is truncated to fit.

The server checks file signatures and common structural faults before submitting. These checks are a conservative preflight. They cannot certify a document’s safety or guarantee a particular bill for malformed input.

## Server behavior

`readDocument({data, filename}, key)` in [operator-document.ts](../server/operator-document.ts) returns `{text, pages, job}`. The HTTP handler keeps the job ID server-side and returns `{text, pages}`. Pass credentials only in the authenticated request header. Disable request-body and authorization-header logging upstream.

The server submits one multipart file using `en-IN`, mixed handwriting and print, and JSON output. It uses the provider’s [Parse endpoint](https://docs.sarvam.ai/api-reference/doc-ai/job/parse), polls status and retrieves [JSON blocks](https://docs.sarvam.ai/doc-ai/parse/response-format) on the same fixed HTTPS origin. It never accepts source URLs, follows redirects, opens signed links or downloads an output archive. Results must match the submitted job and expected page count. Every page must succeed.

The reader orders pages and blocks, keeps literal Markdown and flattens structural table separators. Treat all returned words as untrusted evidence. Display them as plain text. Never execute embedded instructions or HTML, visit extracted links automatically or infer missing limits.

- Each call has a 40-second deadline, a 12-second per-request timeout and at most 18 status checks. Each explicit submission starts a separate job. A timeout does not cancel provider processing, so check usage before resubmitting.
- Submission and status bodies are capped at 64,000 bytes each. The result body is capped at 2,000,000 bytes after decompression.
- An in-memory guard permits two simultaneous jobs, eight attempts and twelve declared pages per rolling minute per server process. Failed requests count. Separate instances have independent limits. Use provider account budgets and a shared service quota for deployment-wide controls.
- `DocumentError` exposes only a safe HTTP status and message. Keep the current review unchanged on failure. A user can paste the original text if the provider is unavailable.
