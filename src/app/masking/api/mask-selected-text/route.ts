import { POST as handlePost } from "@/app/api/mask-selected-text/route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const POST = handlePost;
