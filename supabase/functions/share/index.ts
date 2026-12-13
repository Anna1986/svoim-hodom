// P0 containment: public sharing is disabled until the v2 contract is deployed.
// Deliberately no database, Auth, Storage, environment, request-body or logging access.
const HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex, nofollow",
  "Content-Type": "application/json; charset=utf-8",
};

Deno.serve((req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: HEADERS });
  return new Response(JSON.stringify({
    error: "not_found",
    message: "Срок действия ссылки завершён. Попросите владельца путешествия создать новую ссылку",
  }), { status: 410, headers: HEADERS });
});
