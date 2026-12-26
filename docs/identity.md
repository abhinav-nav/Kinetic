# Station team access

Each station database has a single team. A local owner sets up the station, enrolls operators and reviewers, and can revoke their access. Accounts need a display name and password. No email, external identity service or device enrollment is required.

## First run

1. Start the station on a trusted machine. Complete setup yourself before letting anyone else use it. The first successful setup creates the only owner. Simultaneous attempts cannot create a second owner.
2. Use a unique name of 2–48 characters. Start with a letter or digit. Spaces, dots, hyphens and underscores are allowed. The station normalizes Unicode compatibility forms, trims outer spaces, collapses repeated spaces and uses lowercase for name lookup.
3. Choose a unique password of 12–128 characters. The password is case-sensitive. Leading and trailing spaces are significant. Keep the owner credential in a password manager. This local version has no email recovery, password reset or owner transfer.
4. As owner, create an invitation for one operator or reviewer. Deliver the code privately to that person. Anyone who holds it can claim that role until it is used or expires. Do not place it in screenshots, logs or public project updates.
5. The member enters the invitation code and a new name and password. A successful claim consumes the invitation. A name collision leaves the code available until its original expiry.
6. Sign out before handing a shared station to the next person. Logout invalidates that session only. Revoking a member invalidates all their sessions and prevents future logins. Revoked names remain reserved for historical attribution. The owner cannot be revoked.

Invitations expire 15 minutes after creation. Sessions expire 12 hours after issue, without sliding refresh. Signing in a ninth time retires the oldest of the eight outstanding sessions. The server uses the station clock for both expiry checks. Revocation applies when access is next checked. The host must check active permissions before sensitive operations, including long-lived connections.

## Service contract

Create one `Identity` with the application's `node:sqlite` DatabaseSync connection. The service owns only the tables prefixed `identity_`. It does not close the shared connection. The constructor creates missing tables and indexes. `initialized()` reports whether an owner exists. `user(token)` returns the current public profile or null. `require(token, ...roles)` permits those roles only and throws an IdentityError for missing or insufficient access. Without an explicit role list it accepts any active team member. Include owner explicitly when permitting it on restricted operations.

Pass the action name, JSON object and raw bearer token to `await identity.handle(action, body, token)`. Pass an empty token for unauthenticated requests. The HTTP adapter should extract the credential from the Authorization header. It must never put the token in a URL or log the body.

| Action | Required input fields | Who may call | Successful result |
|---|---|---|---|
| setup | name, password | First owner only | token, user |
| login | name, password | Anyone with valid credentials | token, user |
| logout | Empty object | Current session, idempotent | ok |
| invite | role, either operator or reviewer | Owner | code, expires as an ISO timestamp |
| join | name, password, code | Holder of an active invitation | token, user |
| members | Empty object | Owner | members, each containing id, name, role, revoked |
| revoke | id of the member | Owner | ok |

A public user contains only `id`, `name` and `role`. The role comes from the database. Ignore any role asserted by a browser. Credentials and invitations belong in the request body. The client receives a bearer token after successful setup, login or enrollment. Store it only in memory or the current tab’s session storage. Clear it on logout or an expired session. Responses containing credentials need a no-store cache policy.

Use the safe `IdentityError.status` and `IdentityError.message` fields when returning failures. Status 400 means invalid input or invitation, 401 requests sign-in, 403 denies the operation, 404 identifies an unknown action or member, 409 indicates setup or name conflict, 429 requests a pause and 503 denotes storage or sign-in failure. Unknown, revoked and incorrect login credentials share the same sign-in failure message.

## Operational boundaries

- Password verifiers use asynchronous scrypt with a random 16-byte per-account salt, a 32-byte derived key and versioned parameters N = 65,536, r = 8, p = 2. Two simultaneous derivations are allowed per process. Additional concurrent requests receive 429. A credential comparison uses the built-in constant-time comparison.
- Session secrets use 32 random bytes and invitation secrets use 24. SQLite stores SHA-256 digests of these opaque values. Expiry checks happen during use. Cleanup removes stale records as more sessions or invites are created.
- The first request opens a fixed rate window. Per minute the station allows 40 login attempts total, six validly shaped attempts per normalized account until a successful login, 24 enrollment attempts and six initial setup attempts. The owner can create 12 invitations per 15 minutes. Limits persist in the database and are shared across users on this station.
- Password derivation happens outside transactions. Owner setup, invitation consumption plus enrollment, session issuance and revocation use short write transactions. Call the identity service outside any unrelated open transaction on the same connection.
- This design assumes a trusted local host. Protect the database, backups and operating-system account. A person with filesystem control can modify the data. Tokens can be stolen by injected scripts. A station role alone cannot protect a network deployment. Remote operation needs a separate review of transport protection, origin checks, host controls, credential recovery and audit requirements.

## Isolated verification

Run `node_modules/.bin/tsx --test tests/identity.test.ts` from the project root after dependency installation. The tests use independent in-memory databases, generated passwords and a controllable clock. They exercise first-owner contention, one-use enrollment, simultaneous claims, expiry, name normalization, role restrictions, logout, revocation during login, persisted limits, invalid bodies and service failures. They do not require a Sarvam key or touch station data.
