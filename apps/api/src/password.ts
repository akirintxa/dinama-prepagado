import { hash, verify } from '@node-rs/argon2';

// argon2id (algoritmo 2 en la API de @node-rs/argon2).
const options = { algorithm: 2 as const, memoryCost: 19456, timeCost: 2, parallelism: 1 };

export const hashPassword = (plain: string): Promise<string> => hash(plain, options);

export async function verifyPassword(hashed: string, plain: string): Promise<boolean> {
  try {
    return await verify(hashed, plain);
  } catch {
    return false;
  }
}

/** Mínimo 10 caracteres, con letras y números. */
export function passwordProblem(plain: string): string | null {
  if (plain.length < 10) return 'La contraseña debe tener al menos 10 caracteres';
  if (!/[A-Za-z]/.test(plain) || !/\d/.test(plain))
    return 'La contraseña debe tener letras y números';
  return null;
}
