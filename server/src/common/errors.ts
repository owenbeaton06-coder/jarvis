/** The visitor is not signed in, or their sign-in is no longer valid. */
export class AuthError extends Error {
  readonly statusCode = 401
}
