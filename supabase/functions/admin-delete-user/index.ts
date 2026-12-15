// Supabase Edge Function: admin-delete-user
// Удаляет аккаунты. Вызывать может только пользователь с profiles.role = 'admin'.
// Body: { user_ids: string[] }  →  { deleted: number, failed: [{id, error}] }
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });

  const url = Deno.env.get("SUPABASE_URL")!;
  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

  // 1. кто вызывает
  const token = (req.headers.get("Authorization") || "").replace("Bearer ", "");
  const { data: { user }, error: ue } = await admin.auth.getUser(token);
  if (ue || !user) return json({ error: "Не авторизован" }, 401);
  const { data: me } = await admin.from("profiles").select("role").eq("id", user.id).single();
  if (!me || me.role !== "admin") return json({ error: "Только администратор может удалять аккаунты" }, 403);

  // 2. что удалять
  const body = await req.json().catch(() => ({}));
  const ids: string[] = [...new Set<string>(Array.isArray(body.user_ids) ? body.user_ids : [])]
    .filter((x) => typeof x === "string" && x !== user.id); // себя удалить нельзя
  if (!ids.length) return json({ error: "Нет аккаунтов для удаления" }, 400);

  let deleted = 0;
  const failed: { id: string; error: string }[] = [];
  for (const id of ids) {
    // связи без оценок/уроков: снимаем, чтобы не мешали (ошибки игнорируем)
    await admin.from("classes").update({ homeroom_teacher_id: null }).eq("homeroom_teacher_id", id);
    await admin.from("teacher_assignments").delete().eq("teacher_id", id);
    await admin.from("parent_students").delete().or(`parent_id.eq.${id},student_id.eq.${id}`);
    await admin.from("student_groups").delete().eq("student_id", id);
    await admin.from("students").delete().eq("profile_id", id);

    const { error } = await admin.auth.admin.deleteUser(id);
    if (error) failed.push({ id, error: error.message });
    else {
      await admin.from("profiles").delete().eq("id", id); // если нет ON DELETE CASCADE
      deleted++;
    }
  }
  return json({ deleted, failed });
});
