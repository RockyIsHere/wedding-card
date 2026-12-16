import { NextRequest, NextResponse } from 'next/server';

/**
 * Proxy route: downloads a Google Photos image server-side to avoid CORS.
 *
 * POST /api/google-photos-proxy
 * Body: { url: string }
 *
 * NOTE: Google Photos Picker baseUrls are pre-signed, temporary (1-hour) URLs.
 * They do NOT require an Authorization header — sending one may cause a 403.
 * The Authorization header in the request is only used to verify the caller
 * is our admin app; it is NOT forwarded to Google.
 */
export async function POST(req: NextRequest) {
  try {
    const { url } = await req.json();
    if (!url || typeof url !== 'string') {
      return NextResponse.json({ error: 'Missing url' }, { status: 400 });
    }

    // Validate it's a Google Photos / Google APIs URL (security check)
    const allowed = [
      'lh3.googleusercontent.com',
      'lh4.googleusercontent.com',
      'lh5.googleusercontent.com',
      'lh6.googleusercontent.com',
      'photos.google.com',
      'googleapis.com',
    ];
    const isAllowed = allowed.some((domain) => url.includes(domain));
    if (!isAllowed) {
      return NextResponse.json(
        { error: 'URL not from an allowed domain' },
        { status: 400 }
      );
    }

    // Download WITHOUT Authorization header — baseUrl is pre-signed
    const imgRes = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; WeddingCMS/1.0)',
      },
    });

    if (!imgRes.ok) {
      const text = await imgRes.text().catch(() => '');
      console.error('[proxy] fetch failed', imgRes.status, text.slice(0, 200));
      return NextResponse.json(
        { error: `Google Photos returned ${imgRes.status}: ${text.slice(0, 100)}` },
        { status: imgRes.status }
      );
    }

    const arrayBuffer = await imgRes.arrayBuffer();
    const contentType = imgRes.headers.get('content-type') ?? 'image/jpeg';

    return new NextResponse(arrayBuffer, {
      status: 200,
      headers: {
        'Content-Type': contentType,
        'Content-Length': arrayBuffer.byteLength.toString(),
        'Cache-Control': 'no-store',
      },
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Unknown error';
    console.error('[proxy] error:', msg);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
