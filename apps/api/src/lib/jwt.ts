import jwt from "jsonwebtoken";

const ACCESS_SECRET = process.env.JWT_ACCESS_SECRET ?? "dev-only-change-me";
const ACCESS_TTL = "15m";
const REFRESH_TTL = "30d";

export interface AccessTokenPayload {
  userId: string;
  isSuperAdmin: boolean;
}

export function signAccessToken(payload: AccessTokenPayload): string {
  return jwt.sign(payload, ACCESS_SECRET, { expiresIn: ACCESS_TTL });
}

export function verifyAccessToken(token: string): AccessTokenPayload {
  return jwt.verify(token, ACCESS_SECRET) as AccessTokenPayload;
}

export function signRefreshToken(userId: string, tokenVersion: number): string {
  return jwt.sign({ userId, tokenVersion }, ACCESS_SECRET, { expiresIn: REFRESH_TTL });
}
