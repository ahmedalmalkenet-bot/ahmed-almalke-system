import type { AuthSession } from './types.ts';

declare global {
  namespace Express {
    interface Request {
      authSession?: AuthSession;
      apiKeyInfo?: { id: number; name: string; scopes: string[] };
    }
  }
}

export {};
