// API do Calendário Editorial SiS — Netlify Functions + Netlify Blobs
import { getStore } from "@netlify/blobs";
import crypto from "node:crypto";
import SEED from "./seed.mjs";

const CHUNK = 4 * 1024 * 1024;            // 4 MB por parte (limite da função: 6 MB por requisição)
const MAX_FILE = 500 * 1024 * 1024;       // 500 MB por arquivo
const TOKEN_DAYS = 30;
const STATUSES = ["Rascunho", "Aguardando aprovação", "Ajustes solicitados", "Aprovado", "Publicado"];
const DEFAULT_CATEGORIES = [
  { id: "posts", name: "Posts", color: "#2D5FFF", author: "SiS", preview: "linkedin" },
  { id: "blog", name: "Artigos de Blog", color: "#162F81", author: "SiS", preview: "artigo" },
  { id: "porta-voz", name: "Porta-voz", color: "#6286FF", author: "Porta-voz", preview: "linkedin" },
];
const PREVIEWS = ["linkedin", "artigo"];
const FORMATS = ["Estático", "Carrossel", "Vídeo", "Documento (PDF)", "Texto"];
const CONTENT_FIELDS = ["category", "product", "module", "title", "objective", "copy", "creative", "format"];
const EDIT_FIELDS = ["date", ...CONTENT_FIELDS, "notes"];
const ALLOWED_TYPES = /^(image\/(jpeg|png|webp|gif)|video\/(mp4|quicktime|webm)|application\/pdf)$/;

const posts = () => getStore({ name: "calendario-posts", consistency: "strong" });
const media = () => getStore({ name: "calendario-midia", consistency: "strong" });

// ---------- util
class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
const now = () => new Date().toISOString();
const uid = () => crypto.randomUUID();
const str = (v, max = 20000) => (v == null ? "" : String(v)).slice(0, max);
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || "");

// ---------- auth
const env = (k) => (typeof Netlify !== "undefined" && Netlify.env ? Netlify.env.get(k) : undefined) ?? process.env[k];
const secret = () => env("AUTH_SECRET") || `${env("EDITOR_PASSWORD")}|${env("APPROVER_PASSWORD")}|sis-calendario`;
const hmac = (b) => crypto.createHmac("sha256", secret()).update(b).digest("base64url");
const safeEq = (a, b) => { const A = Buffer.from(String(a)), B = Buffer.from(String(b)); return A.length === B.length && crypto.timingSafeEqual(A, B); };
function sign(p) { const b = Buffer.from(JSON.stringify(p)).toString("base64url"); return `${b}.${hmac(b)}`; }
function verify(tok) {
  if (!tok || !tok.includes(".")) return null;
  const [b, s] = tok.split(".");
  if (!safeEq(s, hmac(b))) return null;
  try { const p = JSON.parse(Buffer.from(b, "base64url").toString()); return p.exp > Date.now() ? p : null; } catch { return null; }
}
async function login(req) {
  const ed = env("EDITOR_PASSWORD"), ap = env("APPROVER_PASSWORD");
  if (!ed || !ap) throw new HttpError(500, "O site ainda não foi configurado: defina EDITOR_PASSWORD e APPROVER_PASSWORD nas variáveis de ambiente da Netlify.");
  const body = await req.json().catch(() => ({}));
  const pw = str(body.password, 200);
  let role = null;
  if (pw && safeEq(pw, ap)) role = "approver";
  else if (pw && safeEq(pw, ed)) role = "editor";
  if (!role) { await new Promise((r) => setTimeout(r, 600)); throw new HttpError(401, "Senha incorreta."); }
  const name = str(body.name, 60).trim() || (role === "approver" ? "Liderança" : "Conteúdo");
  const user = { role, name, exp: Date.now() + TOKEN_DAYS * 864e5 };
  return json({ token: sign(user), user: { role, name } });
}
const need = (user, role) => { if (user.role !== role) throw new HttpError(403, role === "editor" ? "Apenas a equipe de conteúdo pode fazer isso." : "Apenas a liderança pode aprovar posts."); };

// ---------- posts
async function ensureSeed(st) {
  if (await st.get("meta/seeded")) return;
  await Promise.all(SEED.map((p) => st.setJSON(`post/${p.id}`, { ...p, createdAt: now(), updatedAt: now() }, { onlyIfNew: true })));
  await st.set("meta/seeded", now());
}
// ---------- categorias
async function getCategories() {
  const st = posts();
  const c = await st.get("meta/categories", { type: "json" });
  if (Array.isArray(c) && c.length) return c;
  await st.setJSON("meta/categories", DEFAULT_CATEGORIES, { onlyIfNew: true });
  return (await st.get("meta/categories", { type: "json" })) || DEFAULT_CATEGORIES;
}
const slug = (t) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 30) || "categoria";
async function saveCategories(user, body) {
  need(user, "editor");
  const list = Array.isArray(body.categories) ? body.categories : null;
  if (!list || !list.length) throw new HttpError(400, "Mantenha pelo menos uma categoria.");
  if (list.length > 30) throw new HttpError(400, "Use no máximo 30 categorias.");
  const old = await getCategories();
  const seen = new Set(), ids = new Set();
  const out = list.map((c) => {
    const name = str(c.name, 40).trim();
    if (!name) throw new HttpError(400, "Toda categoria precisa de um nome.");
    if (seen.has(name.toLowerCase())) throw new HttpError(400, `Já existe uma categoria chamada “${name}”.`);
    seen.add(name.toLowerCase());
    let id = old.some((o) => o.id === c.id) ? c.id : slug(name);
    while (ids.has(id) || (!old.some((o) => o.id === c.id) && old.some((o) => o.id === id))) id = `${slug(name)}-${crypto.randomBytes(2).toString("hex")}`;
    ids.add(id);
    return {
      id, name,
      color: /^#[0-9a-fA-F]{6}$/.test(c.color || "") ? c.color : "#2D5FFF",
      author: str(c.author, 60).trim() || "SiS",
      preview: PREVIEWS.includes(c.preview) ? c.preview : "linkedin",
    };
  });
  const removed = old.filter((o) => !ids.has(o.id));
  if (removed.length) {
    const all = await listPosts();
    for (const r of removed) {
      const n = all.filter((p) => p.category === r.id).length;
      if (n) throw new HttpError(400, `A categoria “${r.name}” tem ${n} post(s). Mova esses posts para outra categoria antes de excluí-la.`);
    }
  }
  await posts().setJSON("meta/categories", out);
  return out;
}
const normalize = (p) => (p.category ? p : { ...p, category: p.kind === "Artigo" ? "blog" : "posts" });

async function listPosts() {
  const st = posts();
  await ensureSeed(st);
  const { blobs } = await st.list({ prefix: "post/" });
  const all = await Promise.all(blobs.map((b) => st.get(b.key, { type: "json" })));
  return all.filter(Boolean).map(normalize).sort((a, b) => (a.date + a.id).localeCompare(b.date + b.id));
}
async function getPost(id) {
  const p = await posts().get(`post/${id}`, { type: "json" });
  if (!p) throw new HttpError(404, "Post não encontrado.");
  return normalize(p);
}
// leitura + escrita com controle de concorrência (etag)
async function mutate(id, fn) {
  const st = posts();
  for (let i = 0; i < 5; i++) {
    const r = await st.getWithMetadata(`post/${id}`, { type: "json" });
    if (!r || !r.data) throw new HttpError(404, "Post não encontrado.");
    const next = await fn(normalize(structuredClone(r.data)));
    next.version = (r.data.version || 0) + 1;
    next.updatedAt = now();
    const res = await st.setJSON(`post/${id}`, next, { onlyIfMatch: r.etag });
    if (res === undefined || res.modified !== false) return next;
  }
  throw new HttpError(409, "O post foi alterado ao mesmo tempo por outra pessoa. Tente de novo.");
}
const hist = (p, user, text) => { p.history = p.history || []; p.history.push({ at: now(), by: user.name, role: user.role, text }); };
const reopenIfApproved = (p, user, why) => {
  if (p.status === "Aprovado" || p.status === "Publicado") {
    p.status = "Aguardando aprovação";
    hist(p, user, `${why}: o post voltou para aprovação.`);
  }
};
function clean(body, base = {}) {
  const p = { ...base };
  for (const k of EDIT_FIELDS) if (k in body) p[k] = str(body[k]);
  if (p.date !== undefined && !isDate(p.date)) throw new HttpError(400, "Data inválida.");
  if (p.format && !FORMATS.includes(p.format)) p.format = "Carrossel";
  return p;
}
async function checkCategory(id) {
  const cats = await getCategories();
  if (!cats.some((c) => c.id === id)) throw new HttpError(400, "Escolha uma categoria válida.");
}
async function createPost(user, body) {
  need(user, "editor");
  const p = clean(body, { category: "posts", product: "", module: "", title: "", objective: "", copy: "", creative: "", format: "Carrossel", notes: "" });
  if (!p.date) throw new HttpError(400, "Informe a data.");
  await checkCategory(p.category);
  p.id = uid(); p.status = body.status === "Rascunho" ? "Rascunho" : "Aguardando aprovação";
  p.media = []; p.comments = []; p.history = []; p.version = 1; p.createdAt = now(); p.updatedAt = now();
  hist(p, user, p.status === "Rascunho" ? "Post criado como rascunho." : "Post criado e enviado para aprovação.");
  await posts().setJSON(`post/${p.id}`, p);
  return p;
}
async function updatePost(user, id, body) {
  need(user, "editor");
  if ("category" in body) await checkCategory(str(body.category));
  return mutate(id, (p) => {
    if (body.version && body.version !== p.version) throw new HttpError(409, "Este post foi alterado por outra pessoa enquanto você editava. Recarregue para ver a versão atual.");
    const before = JSON.stringify(CONTENT_FIELDS.map((k) => p[k]));
    const n = clean(body, p);
    if (Array.isArray(body.mediaOrder)) {
      const byId = Object.fromEntries((p.media || []).map((m) => [m.id, m]));
      const ordered = body.mediaOrder.map((i) => byId[i]).filter(Boolean);
      if (ordered.length === (p.media || []).length && ordered.some((m, i) => m.id !== p.media[i].id)) { n.media = ordered; reopenIfApproved(n, user, "Ordem das mídias alterada"); }
    }
    if (n.date !== p.date) hist(n, user, `Data alterada: ${p.date.split("-").reverse().join("/")} → ${n.date.split("-").reverse().join("/")}.`);
    if (JSON.stringify(CONTENT_FIELDS.map((k) => n[k])) !== before) { hist(n, user, "Conteúdo editado."); reopenIfApproved(n, user, "Conteúdo alterado depois da aprovação"); }
    return n;
  });
}
async function setStatus(user, id, body) {
  const to = str(body.status, 40), comment = str(body.comment, 4000).trim();
  if (!STATUSES.includes(to)) throw new HttpError(400, "Status inválido.");
  return mutate(id, (p) => {
    if (user.role === "approver") {
      if (!["Aprovado", "Ajustes solicitados", "Aguardando aprovação"].includes(to)) throw new HttpError(403, "A liderança pode aprovar ou pedir ajustes.");
      if (to === "Ajustes solicitados" && !comment) throw new HttpError(400, "Descreva os ajustes que você quer.");
    } else {
      if (!["Rascunho", "Aguardando aprovação", "Publicado"].includes(to)) throw new HttpError(403, "Apenas a liderança pode aprovar ou pedir ajustes.");
      if (to === "Publicado" && p.status !== "Aprovado") throw new HttpError(400, "Só posts aprovados podem ser marcados como publicados.");
    }
    const from = p.status; p.status = to;
    hist(p, user, `Status: ${from} → ${to}.`);
    if (comment) { p.comments = p.comments || []; p.comments.push({ id: uid(), at: now(), by: user.name, role: user.role, text: comment, status: to }); }
    return p;
  });
}
async function addComment(user, id, body) {
  const text = str(body.text, 4000).trim();
  if (!text) throw new HttpError(400, "Escreva um comentário.");
  return mutate(id, (p) => { p.comments = p.comments || []; p.comments.push({ id: uid(), at: now(), by: user.name, role: user.role, text }); return p; });
}
async function deletePost(user, id) {
  need(user, "editor");
  const p = await getPost(id);
  await Promise.all((p.media || []).map((m) => removeMediaBlobs(m.id)));
  await posts().delete(`post/${id}`);
  return { ok: true };
}

// ---------- mídia (upload em partes de 4 MB; leitura por trechos para vídeo)
async function initMedia(user, body) {
  need(user, "editor");
  const type = str(body.type, 100), size = Number(body.size), name = str(body.name, 200) || "arquivo";
  if (!ALLOWED_TYPES.test(type)) throw new HttpError(400, "Formato não suportado. Use JPG, PNG, WEBP, GIF, MP4, MOV, WEBM ou PDF.");
  if (!(size > 0) || size > MAX_FILE) throw new HttpError(400, "Arquivo acima de 500 MB.");
  await getPost(str(body.postId, 100));
  const id = uid();
  const meta = { id, postId: str(body.postId, 100), name, type, size, chunkSize: CHUNK, chunks: Math.ceil(size / CHUNK), complete: false, createdAt: now(), by: user.name };
  await media().setJSON(`m/${id}/meta`, meta);
  return { id, chunkSize: CHUNK, chunks: meta.chunks };
}
async function putChunk(user, id, idx, req) {
  need(user, "editor");
  const meta = await media().get(`m/${id}/meta`, { type: "json" });
  if (!meta) throw new HttpError(404, "Upload não encontrado.");
  const i = Number(idx);
  if (!Number.isInteger(i) || i < 0 || i >= meta.chunks) throw new HttpError(400, "Parte inválida.");
  const buf = await req.arrayBuffer();
  const expected = i === meta.chunks - 1 ? meta.size - i * CHUNK : CHUNK;
  if (buf.byteLength !== expected) throw new HttpError(400, "Tamanho da parte não confere. Tente enviar de novo.");
  await media().set(`m/${id}/c/${i}`, buf);
  return { ok: true };
}
async function completeMedia(user, id) {
  need(user, "editor");
  const ms = media();
  const meta = await ms.get(`m/${id}/meta`, { type: "json" });
  if (!meta) throw new HttpError(404, "Upload não encontrado.");
  const { blobs } = await ms.list({ prefix: `m/${id}/c/` });
  if (blobs.length !== meta.chunks) throw new HttpError(400, "O envio não terminou. Tente de novo.");
  meta.complete = true;
  await ms.setJSON(`m/${id}/meta`, meta);
  return mutate(meta.postId, (p) => {
    p.media = p.media || [];
    if (!p.media.some((m) => m.id === id)) p.media.push({ id, name: meta.name, type: meta.type, size: meta.size });
    hist(p, user, `Mídia adicionada: ${meta.name}.`);
    reopenIfApproved(p, user, "Mídia alterada depois da aprovação");
    return p;
  });
}
async function removeMediaBlobs(id) {
  const ms = media();
  const { blobs } = await ms.list({ prefix: `m/${id}/` });
  await Promise.all(blobs.map((b) => ms.delete(b.key)));
}
async function deleteMedia(user, id) {
  need(user, "editor");
  const meta = await media().get(`m/${id}/meta`, { type: "json" });
  if (!meta) throw new HttpError(404, "Mídia não encontrada.");
  const p = await mutate(meta.postId, (p) => {
    const m = (p.media || []).find((x) => x.id === id);
    p.media = (p.media || []).filter((x) => x.id !== id);
    if (m) { hist(p, user, `Mídia removida: ${m.name}.`); reopenIfApproved(p, user, "Mídia alterada depois da aprovação"); }
    return p;
  });
  await removeMediaBlobs(id);
  return p;
}
async function serveMedia(req, id) {
  const ms = media();
  const meta = await ms.get(`m/${id}/meta`, { type: "json" });
  if (!meta || !meta.complete) return new Response("Mídia não encontrada.", { status: 404 });
  const total = meta.size, CS = meta.chunkSize;
  const headers = {
    "Content-Type": meta.type, "Accept-Ranges": "bytes", "Cache-Control": "private, max-age=86400",
    "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(meta.name)}`,
  };
  const range = req.headers.get("range");
  const m = range && /^bytes=(\d*)-(\d*)$/.exec(range.trim());
  if (m && (m[1] !== "" || m[2] !== "")) {
    let start, end;
    if (m[1] === "") { start = Math.max(0, total - Number(m[2])); end = total - 1; }
    else { start = Number(m[1]); end = m[2] ? Math.min(Number(m[2]), total - 1) : total - 1; }
    if (start >= total || start > end) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${total}` } });
    const ci = Math.floor(start / CS);
    end = Math.min(end, Math.min((ci + 1) * CS, total) - 1);   // no máximo uma parte por resposta
    const buf = await ms.get(`m/${id}/c/${ci}`, { type: "arrayBuffer" });
    const slice = buf.slice(start - ci * CS, end - ci * CS + 1);
    return new Response(slice, { status: 206, headers: { ...headers, "Content-Range": `bytes ${start}-${end}/${total}`, "Content-Length": String(slice.byteLength) } });
  }
  if (meta.chunks === 1) {
    const buf = await ms.get(`m/${id}/c/0`, { type: "arrayBuffer" });
    return new Response(buf, { status: 200, headers: { ...headers, "Content-Length": String(total) } });
  }
  const stream = new ReadableStream({
    async start(ctrl) {
      for (let i = 0; i < meta.chunks; i++) ctrl.enqueue(new Uint8Array(await ms.get(`m/${id}/c/${i}`, { type: "arrayBuffer" })));
      ctrl.close();
    },
  });
  return new Response(stream, { status: 200, headers: { ...headers, "Content-Length": String(total) } });
}

// ---------- roteamento
export default async (req) => {
  const url = new URL(req.url);
  const parts = url.pathname.replace(/^\/api\/?/, "").split("/").filter(Boolean).map(decodeURIComponent);
  const M = req.method;
  try {
    if (parts[0] === "health") return json({ ok: true, configured: !!(env("EDITOR_PASSWORD") && env("APPROVER_PASSWORD")) });
    if (parts[0] === "login" && M === "POST") return await login(req);

    const tok = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "") || url.searchParams.get("t");
    const user = verify(tok);
    if (!user) return json({ error: "Sua sessão expirou. Entre novamente." }, 401);

    if (parts[0] === "posts") {
      const id = parts[1];
      if (!id && M === "GET") { const [ps, categories] = await Promise.all([listPosts(), getCategories()]); return json({ posts: ps, categories, user: { role: user.role, name: user.name } }); }
      if (!id && M === "POST") return json({ post: await createPost(user, await req.json()) });
      if (id && !parts[2] && M === "GET") return json({ post: await getPost(id) });
      if (id && !parts[2] && M === "PUT") return json({ post: await updatePost(user, id, await req.json()) });
      if (id && !parts[2] && M === "DELETE") return json(await deletePost(user, id));
      if (id && parts[2] === "status" && M === "POST") return json({ post: await setStatus(user, id, await req.json()) });
      if (id && parts[2] === "comments" && M === "POST") return json({ post: await addComment(user, id, await req.json()) });
    }
    if (parts[0] === "categories") {
      if (M === "GET") return json({ categories: await getCategories() });
      if (M === "PUT") return json({ categories: await saveCategories(user, await req.json()) });
    }
    if (parts[0] === "media") {
      const id = parts[1];
      if (!id && M === "POST") return json(await initMedia(user, await req.json()));
      if (id && parts[2] === "complete" && M === "POST") return json({ post: await completeMedia(user, id) });
      if (id && parts[2] !== undefined && M === "PUT") return json(await putChunk(user, id, parts[2], req));
      if (id && !parts[2] && M === "GET") return await serveMedia(req, id);
      if (id && !parts[2] && M === "DELETE") return json({ post: await deleteMedia(user, id) });
    }
    return json({ error: "Rota não encontrada." }, 404);
  } catch (e) {
    if (!(e instanceof HttpError)) console.error(e);
    return json({ error: e instanceof HttpError ? e.message : "Erro inesperado no servidor. Tente de novo." }, e.status || 500);
  }
};

export const config = { path: "/api/*" };
