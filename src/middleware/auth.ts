import type { FastifyReply, FastifyRequest } from 'fastify';

export interface VerifiedToken {
  uid: string;
  email?: string;
  email_verified?: boolean;
  phone_number?: string;
  name?: string;
  picture?: string;
  firebase?: {
    sign_in_provider?: string;
  };
}

export interface TokenVerifier {
  verifyIdToken(token: string): Promise<VerifiedToken>;
}

export interface AuthUser {
  uid: string;
  email?: string;
  emailVerified?: boolean;
  phoneNumber?: string;
  name?: string;
  picture?: string;
  signInProvider?: string;
}

declare module 'fastify' {
  interface FastifyRequest {
    authUser?: AuthUser;
  }
}

function extractBearerToken(header: string | undefined): string | null {
  if (!header) return null;

  const [scheme, token, ...rest] = header.trim().split(/\s+/);
  if (scheme?.toLowerCase() !== 'bearer' || !token || rest.length > 0) {
    return null;
  }
  return token;
}

function sendUnauthorized(reply: FastifyReply): void {
  reply.code(401).send({
    status: 'error',
    message: 'Unauthorized',
  });
}

export function createAuthMiddleware(verifier: TokenVerifier) {
  return async function authenticate(
    request: FastifyRequest,
    reply: FastifyReply,
  ): Promise<void> {
    const token = extractBearerToken(request.headers.authorization);
    if (!token) {
      // Never log the raw Authorization header or token.
      sendUnauthorized(reply);
      return;
    }

    try {
      const decoded = await verifier.verifyIdToken(token);
      request.authUser = {
        uid: decoded.uid,
        ...(decoded.email !== undefined && { email: decoded.email }),
        ...(decoded.email_verified !== undefined && { emailVerified: decoded.email_verified }),
        ...(decoded.phone_number !== undefined && { phoneNumber: decoded.phone_number }),
        ...(decoded.name !== undefined && { name: decoded.name }),
        ...(decoded.picture !== undefined && { picture: decoded.picture }),
        ...(decoded.firebase?.sign_in_provider !== undefined && {
          signInProvider: decoded.firebase.sign_in_provider,
        }),
      };
    } catch {
      sendUnauthorized(reply);
    }
  };
}
