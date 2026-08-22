import { PrismaClient } from "@prisma/client";

// Single shared instance across the process — standard practice with
// Prisma to avoid exhausting DB connections under hot-reload / serverless.
export const prisma = new PrismaClient({
  log: process.env.NODE_ENV === "development" ? ["warn", "error"] : ["error"],
});
