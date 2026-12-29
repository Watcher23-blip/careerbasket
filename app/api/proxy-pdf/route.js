// app/api/proxy-pdf/route.js
import { NextResponse } from "next/server";
import { getServerSession } from "@/lib/auth";
import connectDB from "@/lib/db";
import Kyc from "@/models/Kyc";
import Resume from "@/models/Resume";
import ResumeInstance from "@/models/ResumeInstance";

function isAllowedCloudinaryUrl(rawUrl, cloudName) {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:") return null;
    if (parsed.hostname !== "res.cloudinary.com") return null;
    if (parsed.port !== "") return null;
    if (parsed.username || parsed.password) return null;
    if (!parsed.pathname.startsWith(`/${cloudName}/`)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export async function GET(request) {
  const session = await getServerSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const fileUrl = searchParams.get("url")?.trim();
  if (!fileUrl) {
    return NextResponse.json({ error: "Missing url parameter" }, { status: 400 });
  }

  const cloudName = process.env.CLOUDINARY_CLOUD_NAME?.trim();
  if (!cloudName) {
    console.error("[proxy-pdf] CLOUDINARY_CLOUD_NAME is not configured.");
    return NextResponse.json({ error: "Storage host not configured" }, { status: 500 });
  }

  const parsedUrl = isAllowedCloudinaryUrl(fileUrl, cloudName);
  if (!parsedUrl) {
    return NextResponse.json({ error: "Forbidden resource host" }, { status: 403 });
  }

  try {
    await connectDB();
    const candidateUrls = Array.from(new Set([fileUrl, parsedUrl.toString()]));

    let authorized = false;

    if (session.role === "admin") {
      const [kycDoc, resumeDoc] = await Promise.all([
        Kyc.exists({
          $or: [
            { "documents.idProof.fileUrl": { $in: candidateUrls } },
            { "documents.addressProof.fileUrl": { $in: candidateUrls } },
          ],
        }),
        Resume.exists({ fileUrl: { $in: candidateUrls } }),
      ]);
      authorized = Boolean(kycDoc || resumeDoc);
    } else {
      const [ownKycDoc, matchingResume] = await Promise.all([
        Kyc.exists({
          userId: session.userId,
          $or: [
            { "documents.idProof.fileUrl": { $in: candidateUrls } },
            { "documents.addressProof.fileUrl": { $in: candidateUrls } },
          ],
        }),
        Resume.findOne({ fileUrl: { $in: candidateUrls } }).select("_id").lean(),
      ]);

      if (ownKycDoc) {
        authorized = true;
      } else if (matchingResume) {
        const hasInstance = await ResumeInstance.exists({
          userId: session.userId,
          resumeId: matchingResume._id,
        });
        authorized = Boolean(hasInstance);
      }
    }

    if (!authorized) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const response = await fetch(parsedUrl.toString(), { redirect: "error" });
    if (!response.ok) {
      return NextResponse.json({ error: "Upstream asset unavailable" }, { status: 502 });
    }

    const arrayBuffer = await response.arrayBuffer();
    const contentType = response.headers.get("content-type") || "application/pdf";

    return new NextResponse(Buffer.from(arrayBuffer), {
      status: 200,
      headers: {
        "Content-Type": contentType.startsWith("image/") ? contentType : "application/pdf",
        "Content-Disposition": "inline",
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, max-age=300",
      },
    });
  } catch (error) {
    console.error("PDF Proxy Stream Fault:", error.message);
    return NextResponse.json({ error: "Failed to fetch document" }, { status: 500 });
  }
}
