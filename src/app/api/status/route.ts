import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json(
    {
      dlpConfigured: Boolean(process.env.DLP_KMS_WRAPPED_KEY_B64 && process.env.DLP_KMS_KEY_NAME && process.env.GOOGLE_CLOUD_PROJECT),
      dlpReidentifyConfigured: Boolean(process.env.DLP_KMS_WRAPPED_KEY_B64 && process.env.DLP_KMS_KEY_NAME && process.env.GOOGLE_CLOUD_PROJECT),
      vertexConfigured: Boolean(process.env.VERTEX_AI_API_KEY && process.env.GOOGLE_CLOUD_PROJECT),
    },
    { headers: { "Cache-Control": "no-store, private" } },
  );
}
