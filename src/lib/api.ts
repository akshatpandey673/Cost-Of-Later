import { NextResponse, type NextRequest } from "next/server";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { AppError, badRequest, zodMessage } from "@/lib/errors";
import { ensureDefaultUser, type CurrentUser } from "@/lib/auth";

export interface ErrorBody {
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}

export function json<T>(data: T, init?: number | ResponseInit): NextResponse {
  if (typeof init === "number") return NextResponse.json(data, { status: init });
  return NextResponse.json(data, init);
}

export function errorResponse(error: unknown): NextResponse {
  if (error instanceof z.ZodError) {
    return NextResponse.json(
      {
        error: {
          code: "VALIDATION_ERROR",
          message: zodMessage(error),
          details: error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message, code: issue.code }))
        }
      } satisfies ErrorBody,
      { status: 400 }
    );
  }
  if (error instanceof AppError) {
    return NextResponse.json(
      {
        error: {
          code: error.code,
          message: error.message,
          ...(error.details !== undefined ? { details: error.details } : {})
        }
      } satisfies ErrorBody,
      { status: error.status }
    );
  }
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === "P2025") {
      return NextResponse.json({ error: { code: "NOT_FOUND", message: "Resource not found" } } satisfies ErrorBody, { status: 404 });
    }
    if (error.code === "P2002") {
      return NextResponse.json(
        { error: { code: "CONFLICT", message: "A record with these values already exists." } } satisfies ErrorBody,
        { status: 409 }
      );
    }
    if (error.code === "P2003") {
      return NextResponse.json(
        { error: { code: "CONFLICT", message: "This change conflicts with a related record." } } satisfies ErrorBody,
        { status: 409 }
      );
    }
  }
  console.error("[api] Unhandled error:", error);
  return NextResponse.json(
    { error: { code: "INTERNAL_ERROR", message: "Something went wrong on the server. Check the server logs for details." } } satisfies ErrorBody,
    { status: 500 }
  );
}

export async function readJson(request: Request): Promise<unknown> {
  const text = await request.text();
  if (!text.trim()) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw badRequest("Request body must be valid JSON.");
  }
}

export function parseBody<S extends z.ZodTypeAny>(schema: S, data: unknown): z.output<S> {
  return schema.parse(data);
}

export async function getCurrentUser(): Promise<CurrentUser> {
  return ensureDefaultUser();
}

export interface RouteContext<T> {
  params: Promise<T>;
}

type Handler<T> = (request: NextRequest, context: RouteContext<T>) => Promise<Response>;

export function route<T = Record<string, string>>(handler: Handler<T>): (request: NextRequest, context: RouteContext<T>) => Promise<NextResponse> {
  return async (request, context) => {
    try {
      const response = await handler(request, context);
      return response as NextResponse;
    } catch (error) {
      return errorResponse(error);
    }
  };
}

export function queryInt(searchParams: URLSearchParams, key: string): number | undefined {
  const raw = searchParams.get(key);
  if (raw === null || raw.trim() === "") return undefined;
  const value = Number(raw);
  if (!Number.isFinite(value)) return undefined;
  return Math.trunc(value);
}

export function queryBool(searchParams: URLSearchParams, key: string): boolean | undefined {
  const raw = searchParams.get(key);
  if (raw === null) return undefined;
  if (raw === "true" || raw === "1") return true;
  if (raw === "false" || raw === "0") return false;
  return undefined;
}
