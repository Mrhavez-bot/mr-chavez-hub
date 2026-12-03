// Pure calculation engine — no Supabase, no DOM. Same functions are used by
// the Grades tab, Dashboard, Reports, and Excel/PDF export, so there is a
// single source of truth for every number the app shows.
import { SKILLS, TASK_PCT, EXAM_OVERALL } from "./constants.js";

function round1(n) {
  return Math.round(n * 10) / 10;
}

// attendance: array of {student_id, group_name, period, date, status}
export function attendanceStats(attendance, studentId, group, period) {
  const recs = attendance.filter(
    (a) => a.student_id === studentId && a.group_name === group && a.period === period
  );
  if (!recs.length) return null;
  let p = 0, l = 0, ab = 0;
  recs.forEach((r) => {
    if (r.status === "present") p++;
    else if (r.status === "late") l++;
    else if (r.status === "absent") ab++;
  });
  const total = recs.length;
  return {
    present: p, late: l, absent: ab, total,
    presentPct: round1((p / total) * 100),
    latePct: round1((l / total) * 100),
    absentPct: round1((ab / total) * 100),
    // grading value: present = full credit, late = half credit, absent = none
    score: round1(((p + l * 0.5) / total) * 100)
  };
}
export function attendancePct(attendance, studentId, group, period) {
  const s = attendanceStats(attendance, studentId, group, period);
  return s ? s.score : null;
}

// tasks: [{id, group_name, period}], taskResults: [{task_id, student_id, status}]
export function taskPct(tasks, taskResults, studentId, group, period) {
  const groupTasks = tasks.filter((t) => t.group_name === group && t.period === period);
  if (!groupTasks.length) return null;
  const taskIds = groupTasks.map((t) => t.id);
  const results = taskResults.filter((r) => r.student_id === studentId && taskIds.includes(r.task_id));
  if (!results.length) return null;
  const sum = results.reduce((a, r) => a + (TASK_PCT[r.status] ?? 0), 0);
  return round1(sum / results.length);
}

// scores: [{student_id, group_name, period, skill, value}]
export function scoresDetail(scores, studentId, group, period) {
  const recs = scores.filter((s) => s.student_id === studentId && s.group_name === group && s.period === period);
  const map = {};
  recs.forEach((r) => (map[r.skill] = r.value));
  return map;
}
// Exam setup for a group + period: {mode: "skills"|"overall", skills: [...]}.
// No saved setup = all skills (the original behaviour).
export function examSetup(examConfig, group, period) {
  const c = (examConfig || []).find((x) => x.group_name === group && x.period === period);
  if (!c) return { mode: "skills", skills: SKILLS };
  const skills = SKILLS.filter((sk) => (c.skills || []).includes(sk));
  return { mode: c.mode === "overall" ? "overall" : "skills", skills: skills.length ? skills : SKILLS };
}
// Columns captured for this exam
export function examColumns(setup) {
  return setup.mode === "overall" ? [EXAM_OVERALL] : setup.skills;
}
export function scoresPct(scores, studentId, group, period, examConfig) {
  const map = scoresDetail(scores, studentId, group, period);
  const vals = examColumns(examSetup(examConfig, group, period)).map((sk) => map[sk]).filter((v) => v != null);
  if (!vals.length) return null;
  return round1(vals.reduce((a, b) => a + b, 0) / vals.length);
}

// projects: [{id, group_name, period}], criteria: [{id, project_id, name}]
// projectResults: [{project_id, student_id, criterion_id, value}]
export function projectForGroupPeriod(projects, group, period) {
  const list = projects.filter((p) => p.group_name === group && p.period === period);
  return list.length ? list[list.length - 1] : null;
}
// Each criterion is worth its own max_points (default 5). In team projects
// the grade comes from the team the student belongs to.
// team = { teamMembers: [{project_id, team_id, student_id}], teamResults: [{team_id, criterion_id, value}] }
export function projectPct(projects, criteria, projectResults, studentId, group, period, team = {}) {
  const proj = projectForGroupPeriod(projects, group, period);
  if (!proj) return { exists: false, value: null, project: null };
  const projCriteria = criteria.filter((c) => c.project_id === proj.id);
  const base = { exists: true, project: proj, criteria: projCriteria };
  if (!projCriteria.length) return { ...base, value: null };
  let results;
  let teamId = null;
  if (proj.mode === "team") {
    const m = (team.teamMembers || []).find((x) => x.project_id === proj.id && x.student_id === studentId);
    if (!m) return { ...base, value: null, noTeam: true };
    teamId = m.team_id;
    results = (team.teamResults || []).filter((r) => r.team_id === teamId);
  } else {
    results = projectResults.filter((r) => r.project_id === proj.id && r.student_id === studentId);
  }
  if (!results.length) return { ...base, value: null, teamId };
  const map = {};
  results.forEach((r) => (map[r.criterion_id] = Number(r.value)));
  const graded = projCriteria.filter((c) => map[c.id] != null);
  if (!graded.length) return { ...base, value: null, teamId };
  const total = graded.reduce((a, c) => a + map[c.id], 0);
  const max = graded.reduce((a, c) => a + Number(c.max_points ?? 5), 0);
  return { ...base, value: round1((total / max) * 100), partial: graded.length < projCriteria.length, teamId };
}

// Default weights match the original spec exactly. Language Portfolio
// defaults to 0% so adding it never changes existing grades on its own —
// it only counts once the teacher gives it a nonzero weight in Settings.
const DEFAULT_WEIGHTS_NO_PROJECT = { att: 0.3, tsk: 0.3, scr: 0.4, lp: 0, proj: 0 };
const DEFAULT_WEIGHTS_PROJECT = { att: 0.2, tsk: 0.2, scr: 0.3, lp: 0, proj: 0.3 };

export function gradeWeights(config, hasProject) {
  if (hasProject) {
    if (config && config.weight_attendance_project != null) {
      return {
        att: config.weight_attendance_project / 100,
        tsk: config.weight_tasks_project / 100,
        scr: config.weight_scores_project / 100,
        lp: (config.weight_language_portfolio_project ?? 0) / 100,
        proj: config.weight_project_project / 100
      };
    }
    return DEFAULT_WEIGHTS_PROJECT;
  }
  if (config && config.weight_attendance_no_project != null) {
    return {
      att: config.weight_attendance_no_project / 100,
      tsk: config.weight_tasks_no_project / 100,
      scr: config.weight_scores_no_project / 100,
      lp: (config.weight_language_portfolio_no_project ?? 0) / 100,
      proj: 0
    };
  }
  return DEFAULT_WEIGHTS_NO_PROJECT;
}

// Percent (0-100) of an extra criterion for one student. The teacher enters
// points out of the criterion's max_points (default 100).
export function extraPct(extraResults, criterion, studentId) {
  const r = (extraResults || []).find((x) => x.criterion_id === criterion.id && x.student_id === studentId);
  if (!r) return null;
  return round1((Number(r.value) / Number(criterion.max_points ?? 100)) * 100);
}

// The general weights from Settings, as whole percentages (used to prefill the
// per-period editor).
export function generalWeightSets(config) {
  const pct = (w) => ({ att: Math.round(w.att * 100), tsk: Math.round(w.tsk * 100), scr: Math.round(w.scr * 100), lp: Math.round(w.lp * 100), proj: Math.round(w.proj * 100) });
  return { no_project: pct(gradeWeights(config, false)), with_project: pct(gradeWeights(config, true)) };
}

// Which weights apply to a group in a period. A period with its own weights
// (data.periodWeights) overrides the general ones from Settings. Extra criteria
// that belong to another group are left out and their weight is shared out
// proportionally, so the rest still adds up to 100%.
export function resolveWeights(data, group, period, hasProject) {
  const row = (data.periodWeights || []).find((r) => r.period === period);
  const set = row ? (hasProject ? row.with_project : row.no_project) : null;
  if (!set || !Object.keys(set).length) {
    return { ...gradeWeights(data.config, hasProject), extras: {}, extraList: [], custom: false };
  }
  const f = (k) => Number(set[k] ?? 0) / 100;
  const inPeriod = (data.extraCriteria || []).filter((c) => c.period === period);
  const extraList = inPeriod.filter((c) => c.group_name == null || c.group_name === group);
  const hiddenSum = inPeriod.filter((c) => c.group_name != null && c.group_name !== group).reduce((a, c) => a + f("x_" + c.id), 0);
  const k = hiddenSum > 0 && hiddenSum < 1 ? 1 / (1 - hiddenSum) : 1;
  const w = { att: f("att") * k, tsk: f("tsk") * k, scr: f("scr") * k, lp: f("lp") * k, proj: hasProject ? f("proj") * k : 0, extras: {}, extraList, custom: true };
  extraList.forEach((c) => { w.extras[c.id] = f("x_" + c.id) * k; });
  return w;
}

// Language Portfolio: one directly-entered percentage per student/period —
// simpler than Scores (no sub-skills) or Project (no rubric criteria).
export function languagePortfolioPct(languagePortfolio, studentId, group, period) {
  const rec = (languagePortfolio || []).find(
    (r) => r.student_id === studentId && r.group_name === group && r.period === period
  );
  return rec ? rec.value : null;
}

// The core Grades engine — dynamically decides which formula applies, and
// uses the teacher's configured weights (or the spec defaults if unset).
// A component with 0% weight is excluded entirely: it neither contributes
// to the score nor blocks the grade from being computed if it has no data.
// Grade points bought with coins, for one student and period.
export function bonusPoints(purchases, studentId, period) {
  return (purchases || [])
    .filter((p) => p.student_id === studentId && p.period === period && p.grade_points > 0)
    .reduce((a, p) => a + Number(p.grade_points), 0);
}

export function computeGrade(data, studentId, group, period) {
  const { attendance, tasks, taskResults, scores, projects, criteria, projectResults, projectTeamMembers, projectTeamResults, languagePortfolio, config } = data;
  const att = attendancePct(attendance, studentId, group, period);
  const tsk = taskPct(tasks, taskResults, studentId, group, period);
  const scr = scoresPct(scores, studentId, group, period, data.examConfig);
  const lp = languagePortfolioPct(languagePortfolio, studentId, group, period);
  const proj = projectPct(projects, criteria, projectResults, studentId, group, period, { teamMembers: projectTeamMembers, teamResults: projectTeamResults });
  const hasProject = proj.exists;
  const weights = resolveWeights(data, group, period, hasProject);
  const extras = weights.extraList.map((c) => ({ id: c.id, name: c.name, value: extraPct(data.extraResults, c, studentId), weight: weights.extras[c.id] || 0 }));
  const components = [
    ["att", att, weights.att],
    ["tsk", tsk, weights.tsk],
    ["scr", scr, weights.scr],
    ["lp", lp, weights.lp]
  ];
  if (hasProject) components.push(["proj", proj.value, weights.proj]);
  extras.forEach((x) => components.push([x.name, x.value, x.weight]));
  const parts = components.filter((c) => c[2] > 0);
  const missing = parts.filter((p) => p[1] == null).map((p) => p[0]);
  let final = null;
  if (!missing.length) {
    final = round1(parts.reduce((a, p) => a + p[1] * p[2], 0));
  }
  const base = final;
  const bonus = bonusPoints(data.purchases, studentId, period);
  if (final != null && bonus > 0) final = Math.min(100, round1(final + bonus));
  let medal = null;
  if (final != null) {
    medal = final >= 90 ? "gold" : final >= 75 ? "silver" : final >= 60 ? "bronze" : "sad";
  }
  return {
    attendance: att, tasks: tsk, scores: scr, languagePortfolio: lp, project: proj.value,
    extras, hasProject, weights, base, bonus, final, medal, missing
  };
}

// "Attendance 20% · Tasks 20% · Exam 30% · Participation 10% · Project 20%"
const pctTxt = (n) => Math.round(n * 1000) / 10 + "%";
export function weightsText(gr) {
  const w = gr.weights;
  const parts = [`Attendance ${pctTxt(w.att)}`, `Tasks ${pctTxt(w.tsk)}`, `Exam ${pctTxt(w.scr)}`];
  if (w.lp > 0) parts.push(`Language Portfolio ${pctTxt(w.lp)}`);
  (gr.extras || []).filter((x) => x.weight > 0).forEach((x) => parts.push(`${x.name} ${pctTxt(x.weight)}`));
  if (gr.hasProject) parts.push(`Project ${pctTxt(w.proj)}`);
  return parts.join(" · ");
}

export function medalIcon(m) {
  return m === "gold" ? "🥇" : m === "silver" ? "🥈" : m === "bronze" ? "🥉" : m === "sad" ? "😢" : "—";
}
export function medalLabel(m) {
  return m === "gold" ? "Gold" : m === "silver" ? "Silver" : m === "bronze" ? "Bronze" : m === "sad" ? "Sad Face" : "N/A";
}
export function medalPillClass(m) {
  return m === "gold" ? "pillGold" : m === "silver" ? "pillSilver" : m === "bronze" ? "pillBronze" : m === "sad" ? "pillSad" : "pillNA";
}
export function fmtPct(v) {
  return v == null ? "—" : v + "%";
}
