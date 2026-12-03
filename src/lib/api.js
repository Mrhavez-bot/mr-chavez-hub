// All Supabase reads/writes live here, grouped by entity. Teacher-only
// mutations rely on RLS policies (see supabase/schema.sql) to reject
// anything a student account attempts — the UI hides the controls too,
// but the database is the real enforcement point.
import { supabase } from "./supabaseClient";
import { fetchAll } from "./fetchAll";

// Reads a whole table in pages of 1,000 rows (Supabase's per-request cap).
const all = (table, orders) => fetchAll(supabase, table, orders);

async function unwrap(promise) {
  const { data, error } = await promise;
  if (error) throw error;
  return data;
}

// Builds a PostgREST `or=(and(col.eq."val",...),...)` filter string for
// batch-deleting several composite-key rows in a single request instead of
// one DELETE per row. Every value is quoted so values containing spaces
// (e.g. "Period 1") parse safely.
function orEqFilter(rows, columns) {
  return rows
    .map((r) => `and(${columns.map((c) => `${c}.eq."${String(r[c]).replace(/"/g, '\\"')}"`).join(",")})`)
    .join(",");
}

/* ---------- App config (singleton row) ---------- */
export const configApi = {
  get: () => unwrap(supabase.from("app_config").select("*").single()),
  update: (fields) => unwrap(supabase.from("app_config").update(fields).eq("id", true).select().single())
};

/* ---------- Students ---------- */
export const studentsApi = {
  list: () => unwrap(supabase.from("students").select("*").order("name")),
  // Public, unauthenticated-readable view (name + group only, no coins, no
  // claim_code) so the student signup picker works before login exists.
  rosterPublic: (group_name) =>
    unwrap(supabase.from("roster_public").select("*").eq("group_name", group_name).eq("claimed", false).order("name")),
  create: (name, group_name) =>
    unwrap(
      supabase
        .from("students")
        .insert({ name, group_name, claim_code: Math.random().toString(36).slice(2, 8).toUpperCase() })
        .select()
        .single()
    ),
  rename: (id, name) => unwrap(supabase.from("students").update({ name }).eq("id", id).select().single()),
  move: (id, group_name) => unwrap(supabase.from("students").update({ group_name }).eq("id", id).select().single()),
  remove: (id) => unwrap(supabase.from("students").delete().eq("id", id)),
  markWelcomeSeen: () => unwrap(supabase.rpc("mark_welcome_seen")),
  adjustCoins: async (id, delta, reason) => {
    // Read-modify-write guarded by the DB check constraint coins >= 0.
    const student = await unwrap(supabase.from("students").select("coins, group_name").eq("id", id).single());
    const newBalance = Math.max(0, student.coins + delta);
    const applied = newBalance - student.coins;
    await unwrap(supabase.from("students").update({ coins: newBalance }).eq("id", id));
    if (applied !== 0) {
      await unwrap(
        supabase.from("transactions").insert({
          student_id: id,
          group_name: student.group_name,
          amount: applied,
          type: applied > 0 ? "add" : "subtract",
          reason: reason || "Manual adjustment"
        })
      );
    }
    return newBalance;
  },
  applyToGroup: async (group_name, amount, type, reason) => {
    const list = await unwrap(supabase.from("students").select("id, coins").eq("group_name", group_name));
    for (const s of list) {
      const delta = type === "add" ? amount : -amount;
      const newBalance = Math.max(0, s.coins + delta);
      const applied = newBalance - s.coins;
      await unwrap(supabase.from("students").update({ coins: newBalance }).eq("id", s.id));
      if (applied !== 0) {
        await unwrap(
          supabase.from("transactions").insert({
            student_id: s.id,
            group_name,
            amount: applied,
            type,
            reason: reason || "Group transaction"
          })
        );
      }
    }
    return list.length;
  }
};

/* ---------- Rewards & purchases ---------- */
export const rewardsApi = {
  list: () => unwrap(supabase.from("rewards").select("*").order("cost")),
  create: (name, cost) => unwrap(supabase.from("rewards").insert({ name, cost, active: true }).select().single()),
  update: (id, fields) => unwrap(supabase.from("rewards").update(fields).eq("id", id).select().single()),
  remove: (id) => unwrap(supabase.from("rewards").delete().eq("id", id)),
  // Teacher redeeming on a student's behalf — direct write is fine, RLS allows teacher.
  redeemAsTeacher: async (studentId, reward) => {
    const student = await unwrap(supabase.from("students").select("coins, group_name").eq("id", studentId).single());
    if (student.coins < reward.cost) throw new Error("Insufficient balance");
    await unwrap(supabase.from("students").update({ coins: student.coins - reward.cost }).eq("id", studentId));
    await unwrap(
      supabase.from("reward_purchases").insert({
        student_id: studentId, reward_id: reward.id, reward_name: reward.name,
        cost: reward.cost, group_name: student.group_name
      })
    );
    await unwrap(
      supabase.from("transactions").insert({
        student_id: studentId, group_name: student.group_name, amount: -reward.cost,
        type: "redeem", reason: "Redeemed: " + reward.name
      })
    );
  },
  // Student redeeming for themselves — goes through a security-definer RPC
  // so a student can never write coins/purchases directly (see schema.sql).
  redeemAsStudent: (rewardId) => unwrap(supabase.rpc("redeem_reward", { p_reward_id: rewardId })),
  // Coins -> grade points (rate and default period live in app_config).
  convertAsStudent: (points, period) => unwrap(supabase.rpc("redeem_grade_points", { p_points: points, p_period: period || null })),
  convertAsTeacher: async (studentId, points, period, rate) => {
    const student = await unwrap(supabase.from("students").select("coins, group_name").eq("id", studentId).single());
    const cost = points * rate;
    if (student.coins < cost) throw new Error("Insufficient balance");
    await unwrap(supabase.from("students").update({ coins: student.coins - cost }).eq("id", studentId));
    await unwrap(supabase.from("reward_purchases").insert({
      student_id: studentId, reward_id: null, reward_name: "Grade points (+" + points + ")",
      cost, group_name: student.group_name, grade_points: points, period
    }));
    await unwrap(supabase.from("transactions").insert({
      student_id: studentId, group_name: student.group_name, amount: -cost,
      type: "redeem", reason: "Converted to grade points: +" + points + " (" + period + ")"
    }));
  },
  updatePurchase: (id, fields) => unwrap(supabase.from("reward_purchases").update(fields).eq("id", id)),
  purchases: () => all("reward_purchases", [["purchased_at", false], ["id", true]])
};

export const transactionsApi = {
  list: () => all("transactions", [["created_at", false], ["id", true]])
};

/* ---------- Attendance ---------- */
export const attendanceApi = {
  list: () => all("attendance"),
  upsert: (student_id, group_name, period, date, status) =>
    unwrap(
      supabase
        .from("attendance")
        .upsert({ student_id, group_name, period, date, status }, { onConflict: "student_id,period,date" })
        .select()
        .single()
    ),
  markAllPresent: async (group_name, period, date, studentIds) => {
    const rows = studentIds.map((student_id) => ({ student_id, group_name, period, date, status: "present" }));
    return unwrap(supabase.from("attendance").upsert(rows, { onConflict: "student_id,period,date" }));
  },
  // Bulk save for the "fill everything, then click Guardar" workflow.
  // rows: [{student_id, group_name, period, date, status}]
  bulkUpsert: (rows) => {
    if (!rows.length) return Promise.resolve();
    return unwrap(supabase.from("attendance").upsert(rows, { onConflict: "student_id,period,date" }));
  }
};

/* ---------- Tasks ---------- */
export const tasksApi = {
  // Ordered by the teacher's position, then by creation (capture) order.
  // Falls back to creation order if migration_009 has not been run yet.
  list: async () => {
    try { return await all("tasks", [["position", true], ["created_at", true], ["id", true]]); }
    catch (e) { return all("tasks", [["created_at", true], ["id", true]]); }
  },
  create: async (title, group_name, period, position) => {
    try {
      return await unwrap(supabase.from("tasks").insert({ title, group_name, period, position }).select().single());
    } catch (e) {
      return unwrap(supabase.from("tasks").insert({ title, group_name, period }).select().single());
    }
  },
  // updates = [{id, position}] — only the tasks whose position changed
  setOrder: (updates) => Promise.all(updates.map((u) => unwrap(supabase.from("tasks").update({ position: u.position }).eq("id", u.id)))),
  remove: (id) => unwrap(supabase.from("tasks").delete().eq("id", id)),
  results: () => all("task_results"),
  setResult: (task_id, student_id, status) =>
    status
      ? unwrap(
          supabase
            .from("task_results")
            .upsert({ task_id, student_id, status }, { onConflict: "task_id,student_id" })
            .select()
            .single()
        )
      : unwrap(supabase.from("task_results").delete().eq("task_id", task_id).eq("student_id", student_id)),
  // Bulk save: rows = [{task_id, student_id, status}] — pass only the cells
  // the teacher actually touched, not the whole grid (the UI layer filters
  // this). Upserts go in one request; clears go in a second single request
  // instead of one DELETE per cell, which is what made "Guardar" slow.
  bulkSetResults: async (rows) => {
    const toUpsert = rows.filter((r) => r.status);
    const toDelete = rows.filter((r) => !r.status);
    const calls = [];
    if (toUpsert.length) {
      calls.push(unwrap(supabase.from("task_results").upsert(toUpsert, { onConflict: "task_id,student_id" })));
    }
    if (toDelete.length) {
      calls.push(unwrap(supabase.from("task_results").delete().or(orEqFilter(toDelete, ["task_id", "student_id"]))));
    }
    await Promise.all(calls);
  }
};

/* ---------- Scores ---------- */
export const scoresApi = {
  list: () => all("scores"),
  setScore: (student_id, group_name, period, skill, value) =>
    value === null || value === ""
      ? unwrap(supabase.from("scores").delete().eq("student_id", student_id).eq("period", period).eq("skill", skill))
      : unwrap(
          supabase
            .from("scores")
            .upsert(
              { student_id, group_name, period, skill, value: Math.max(0, Math.min(100, Number(value))) },
              { onConflict: "student_id,period,skill" }
            )
            .select()
            .single()
        ),
  // Bulk save: rows = [{student_id, group_name, period, skill, value}] — pass
  // only the cells actually touched. Upserts and clears each go out as ONE
  // request total, not one request per cell.
  bulkSetScores: async (rows) => {
    const toUpsert = rows
      .filter((r) => r.value !== null && r.value !== "")
      .map((r) => ({ ...r, value: Math.max(0, Math.min(100, Number(r.value))) }));
    const toDelete = rows.filter((r) => r.value === null || r.value === "");
    const calls = [];
    if (toUpsert.length) {
      calls.push(unwrap(supabase.from("scores").upsert(toUpsert, { onConflict: "student_id,period,skill" })));
    }
    if (toDelete.length) {
      calls.push(unwrap(supabase.from("scores").delete().or(orEqFilter(toDelete, ["student_id", "period", "skill"]))));
    }
    await Promise.all(calls);
  }
};

/* ---------- Projects ---------- */
const clamp0 = (v) => Math.max(0, Number(v));
export const projectsApi = {
  list: () => unwrap(supabase.from("projects").select("*")),
  create: (name, group_name, period, mode = "individual") =>
    unwrap(supabase.from("projects").insert({ name, group_name, period, mode }).select().single()),
  update: (id, fields) => unwrap(supabase.from("projects").update(fields).eq("id", id).select().single()),
  remove: (id) => unwrap(supabase.from("projects").delete().eq("id", id)),

  criteria: () => unwrap(supabase.from("project_criteria").select("*")),
  addCriterion: (project_id, name, max_points = 5, description = null) =>
    unwrap(supabase.from("project_criteria").insert({ project_id, name, max_points, description }).select().single()),
  addCriteria: (rows) => unwrap(supabase.from("project_criteria").insert(rows).select()),
  updateCriterion: (id, fields) => unwrap(supabase.from("project_criteria").update(fields).eq("id", id).select().single()),
  removeCriterion: (id) => unwrap(supabase.from("project_criteria").delete().eq("id", id)),

  results: () => all("project_results"),
  // Bulk save: rows = [{project_id, student_id, criterion_id, value}] (only touched cells).
  bulkSetResults: async (rows) => {
    const toUpsert = rows.filter((r) => r.value !== null && r.value !== "").map((r) => ({ ...r, value: clamp0(r.value) }));
    const toDelete = rows.filter((r) => r.value === null || r.value === "");
    const calls = [];
    if (toUpsert.length) calls.push(unwrap(supabase.from("project_results").upsert(toUpsert, { onConflict: "student_id,criterion_id" })));
    if (toDelete.length) calls.push(unwrap(supabase.from("project_results").delete().or(orEqFilter(toDelete, ["student_id", "criterion_id"]))));
    await Promise.all(calls);
  },

  // ---- teams
  teams: () => unwrap(supabase.from("project_teams").select("*").order("created_at")),
  teamMembers: () => all("project_team_members"),
  teamResults: () => all("project_team_results"),
  createTeams: (project_id, names) => unwrap(supabase.from("project_teams").insert(names.map((name) => ({ project_id, name }))).select()),
  renameTeam: (id, name) => unwrap(supabase.from("project_teams").update({ name }).eq("id", id)),
  removeTeam: (id) => unwrap(supabase.from("project_teams").delete().eq("id", id)),
  // rows = [{project_id, team_id, student_id}] — moving a student replaces their previous team
  assignMembers: (rows) => unwrap(supabase.from("project_team_members").upsert(rows, { onConflict: "project_id,student_id" })),
  unassignMember: (project_id, student_id) =>
    unwrap(supabase.from("project_team_members").delete().eq("project_id", project_id).eq("student_id", student_id)),
  // rows = [{project_id, team_id, criterion_id, value}] (only touched cells)
  bulkSetTeamResults: async (rows) => {
    const toUpsert = rows.filter((r) => r.value !== null && r.value !== "").map((r) => ({ ...r, value: clamp0(r.value) }));
    const toDelete = rows.filter((r) => r.value === null || r.value === "");
    const calls = [];
    if (toUpsert.length) calls.push(unwrap(supabase.from("project_team_results").upsert(toUpsert, { onConflict: "team_id,criterion_id" })));
    if (toDelete.length) calls.push(unwrap(supabase.from("project_team_results").delete().or(orEqFilter(toDelete, ["team_id", "criterion_id"]))));
    await Promise.all(calls);
  }
};

/* ---------- Period weights & extra criteria ---------- */
export const periodWeightsApi = {
  list: () => unwrap(supabase.from("period_weights").select("*")),
  save: (period, no_project, with_project) =>
    unwrap(supabase.from("period_weights").upsert({ period, no_project, with_project, updated_at: new Date().toISOString() }, { onConflict: "period" })),
  remove: (period) => unwrap(supabase.from("period_weights").delete().eq("period", period))
};

export const examConfigApi = {
  // Returns [] if migration_010 has not been run yet, so the app keeps working.
  list: async () => { try { return await unwrap(supabase.from("exam_config").select("*")); } catch (e) { return []; } },
  save: (group_name, period, mode, skills) =>
    unwrap(supabase.from("exam_config").upsert({ group_name, period, mode, skills }, { onConflict: "group_name,period" }))
};

export const extraApi = {
  criteria: () => unwrap(supabase.from("extra_criteria").select("*").order("created_at")),
  createCriterion: (period, name, max_points, group_name) =>
    unwrap(supabase.from("extra_criteria").insert({ period, name, max_points, group_name: group_name || null }).select().single()),
  updateCriterion: (id, fields) => unwrap(supabase.from("extra_criteria").update(fields).eq("id", id)),
  removeCriterion: (id) => unwrap(supabase.from("extra_criteria").delete().eq("id", id)),
  results: () => all("extra_results"),
  // rows = [{criterion_id, student_id, value}] (only touched cells; value null clears)
  bulkSetResults: async (rows) => {
    const toUpsert = rows.filter((r) => r.value !== null && r.value !== "").map((r) => ({ ...r, value: Math.max(0, Number(r.value)) }));
    const toDelete = rows.filter((r) => r.value === null || r.value === "");
    const calls = [];
    if (toUpsert.length) calls.push(unwrap(supabase.from("extra_results").upsert(toUpsert, { onConflict: "criterion_id,student_id" })));
    if (toDelete.length) calls.push(unwrap(supabase.from("extra_results").delete().or(orEqFilter(toDelete, ["criterion_id", "student_id"]))));
    await Promise.all(calls);
  }
};

/* ---------- Announcements ---------- */
export const announcementsApi = {
  list: () => unwrap(supabase.from("announcements").select("*").order("created_at", { ascending: false })),
  create: (title, body, groups) =>
    unwrap(supabase.from("announcements").insert({ title, body, groups }).select().single()),
  remove: (id) => unwrap(supabase.from("announcements").delete().eq("id", id))
};

/* ---------- Surveys ---------- */
export const surveysApi = {
  list: () => unwrap(supabase.from("surveys").select("*").order("created_at", { ascending: false })),
  create: (question, options, groups) =>
    unwrap(supabase.from("surveys").insert({ question, options, groups, active: true }).select().single()),
  update: (id, fields) => unwrap(supabase.from("surveys").update(fields).eq("id", id).select().single()),
  remove: (id) => unwrap(supabase.from("surveys").delete().eq("id", id)),
  votes: () => all("survey_votes"),
  // Student voting goes through this RPC — see schema for the server-side checks.
  castVote: (surveyId, optionIndex) => unwrap(supabase.rpc("cast_vote", { p_survey_id: surveyId, p_option_index: optionIndex }))
};

/* ---------- Language Portfolio ---------- */
export const languagePortfolioApi = {
  list: () => all("language_portfolio"),
  setValue: (student_id, group_name, period, value) =>
    value === null || value === ""
      ? unwrap(supabase.from("language_portfolio").delete().eq("student_id", student_id).eq("period", period))
      : unwrap(
          supabase
            .from("language_portfolio")
            .upsert(
              { student_id, group_name, period, value: Math.max(0, Math.min(100, Number(value))) },
              { onConflict: "student_id,period" }
            )
            .select()
            .single()
        )
};

/* ---------- Auth / profile ---------- */
export const authApi = {
  signUp: (email, password) => unwrap(supabase.auth.signUp({ email, password })),
  signIn: (email, password) => unwrap(supabase.auth.signInWithPassword({ email, password })),
  signOut: () => supabase.auth.signOut(),
  getProfile: (userId) =>
    supabase.from("profiles").select("*").eq("id", userId).maybeSingle().then(({ data }) => data),
  // Security-definer RPCs — see schema.sql for the checks each performs.
  claimTeacher: () => unwrap(supabase.rpc("claim_teacher_account")),
  claimStudent: (studentId, code) => unwrap(supabase.rpc("claim_student_account", { p_student_id: studentId, p_code: code }))
};
