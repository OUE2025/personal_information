import { POST as handlePost } from "@/app/api/mask-text/route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const POST = handlePost;
