import argon2 from 'argon2'

// OWASP-style Argon2id parameters: memory 19 MiB, iterations 2, parallelism 1.
const ARGON2_OPTIONS = {
  type: argon2.argon2id,
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
} as const

export const PASSWORD_MIN_LENGTH = 10
export const PASSWORD_MAX_LENGTH = 128

// Small offline denylist of very common passwords. No network call is made.
// Passwords are lowercased before the check.
const COMMON_PASSWORDS = new Set([
  'password123',
  'password1234',
  'passwordpassword',
  '1234567890',
  '12345678910',
  'qwertyuiop',
  'qwerty12345',
  'letmein12345',
  'welcome12345',
  'admin12345',
  'adminadmin',
  'iloveyou123',
  'abc1234567',
  'blooddonor',
  'donateblood',
  'pulseconnect',
])

/** Returns a user-safe message when the password fails policy, otherwise null. */
export function checkPasswordPolicy(password: string): string | null {
  if (password.length < PASSWORD_MIN_LENGTH) {
    return `Password must be at least ${PASSWORD_MIN_LENGTH} characters long.`
  }
  if (password.length > PASSWORD_MAX_LENGTH) {
    return `Password must be at most ${PASSWORD_MAX_LENGTH} characters long.`
  }
  if (!/\S/.test(password)) return 'Password must not be blank.'
  if (!/[a-zA-Z]/.test(password) || !/[0-9]/.test(password)) {
    return 'Password must contain at least one letter and one number.'
  }
  if (COMMON_PASSWORDS.has(password.toLowerCase())) {
    return 'Password is too common. Choose a less predictable password.'
  }
  return null
}

export function hashPassword(password: string): Promise<string> {
  return argon2.hash(password, ARGON2_OPTIONS)
}

export async function verifyPassword(hash: string, password: string): Promise<boolean> {
  try {
    return await argon2.verify(hash, password)
  } catch {
    // Malformed or foreign hash: treat as a failed check, never throw details.
    return false
  }
}
